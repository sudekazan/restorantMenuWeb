import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearDb, connectTestDb, createFixture, disconnectTestDb } from './helpers/db.js';
import app from '../src/app.js';
import { Category, Order, Product, Restaurant, Table, TableSession, User } from '../src/models/index.js';
import { signToken } from '../src/utils/jwt.js';

let server;
let baseUrl;

before(async () => {
  await connectTestDb();
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await disconnectTestDb();
});
beforeEach(clearDb);

let userSeq = 0;
async function staffFor(restaurant, role = 'waiter') {
  userSeq += 1;
  const user = await User.create({
    restaurant: restaurant._id,
    name: `Garson ${userSeq}`,
    email: `staff-order-${role}-${userSeq}@example.com`,
    password: 'test-sifre-123',
    role,
  });
  return { user, token: signToken(user) };
}

async function call(method, path, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
}

const orderBody = (fx, extra = {}) => ({
  tableId: fx.table._id.toString(),
  items: [{ product: fx.product._id.toString(), quantity: 2 }],
  ...extra,
});

describe('Personel siparişi: yetki', () => {
  for (const role of ['admin', 'manager', 'waiter', 'cashier']) {
    test(`${role} masaya sipariş girebilir`, async () => {
      const fx = await createFixture();
      const { token } = await staffFor(fx.restaurant, role);
      const res = await call('POST', '/staff/orders', { token, body: orderBody(fx) });
      assert.equal(res.status, 201, JSON.stringify(res.body));
    });
  }

  test('mutfak sipariş giremez ve sipariş menüsünü alamaz', async () => {
    const fx = await createFixture();
    const { token } = await staffFor(fx.restaurant, 'kitchen');

    const res = await call('POST', '/staff/orders', { token, body: orderBody(fx) });
    assert.equal(res.status, 403);
    assert.equal(await Order.countDocuments(), 0);

    const menu = await call('GET', '/staff/menu', { token });
    assert.equal(menu.status, 403);
  });

  test('başka restoranın masasına sipariş girilemez', async () => {
    const fx = await createFixture();
    const other = await createFixture();
    const { token } = await staffFor(fx.restaurant, 'waiter');

    const res = await call('POST', '/staff/orders', { token, body: orderBody(fx, { tableId: other.table._id.toString() }) });
    assert.equal(res.status, 404);
    assert.equal(await Order.countDocuments(), 0);
  });
});

describe('Personel siparişi: fiyat sunucuda hesaplanır', () => {
  test('istemcinin gönderdiği fiyat yok sayılır; seçenek farkı ve servis ücreti sunucuda eklenir', async () => {
    const fx = await createFixture({ price: 10000, settings: { serviceChargePercent: 10 } });
    await Product.updateOne(
      { _id: fx.product._id },
      { optionGroups: [{ name: 'Boyut', type: 'single', isRequired: true, choices: [{ name: 'Büyük', priceDelta: 2500 }] }] }
    );
    const product = await Product.findById(fx.product._id);
    const group = product.optionGroups[0];
    const { user, token } = await staffFor(fx.restaurant, 'waiter');

    const res = await call('POST', '/staff/orders', {
      token,
      body: {
        tableId: fx.table._id.toString(),
        items: [
          {
            product: fx.product._id.toString(),
            quantity: 2,
            selectedOptions: [{ groupId: group._id.toString(), choiceIds: [group.choices[0]._id.toString()] }],
            note: 'Şekersiz',
            unitPrice: 1,
            lineTotal: 2,
          },
        ],
        subtotal: 2,
        totalAmount: 2,
      },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));

    const order = await Order.findById(res.body.data.order._id);
    assert.equal(order.items[0].unitPrice, 12500);
    assert.equal(order.items[0].lineTotal, 25000);
    assert.equal(order.items[0].note, 'Şekersiz');
    assert.equal(order.subtotal, 25000);
    assert.equal(order.serviceCharge, 2500);
    assert.equal(order.totalAmount, 27500);
    assert.equal(order.source, 'waiter');
    assert.equal(order.createdBy.toString(), user._id.toString());
  });

  test('zorunlu seçenek eksikse 400 OPTION_REQUIRED döner', async () => {
    const fx = await createFixture();
    await Product.updateOne(
      { _id: fx.product._id },
      { optionGroups: [{ name: 'Boyut', type: 'single', isRequired: true, choices: [{ name: 'Küçük' }] }] }
    );
    const { token } = await staffFor(fx.restaurant, 'waiter');

    const res = await call('POST', '/staff/orders', { token, body: orderBody(fx) });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'OPTION_REQUIRED');
  });
});

describe('Personel siparişi: uygun olmayan ürün', () => {
  test('stokta olmayan ürün 400 PRODUCT_UNAVAILABLE döner, masada oturum açılmaz', async () => {
    const fx = await createFixture();
    await Product.updateOne({ _id: fx.product._id }, { isAvailable: false });
    const { token } = await staffFor(fx.restaurant, 'waiter');

    const res = await call('POST', '/staff/orders', { token, body: orderBody(fx) });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'PRODUCT_UNAVAILABLE');
    assert.match(res.body.error.message, /servis dışı/);
    assert.equal(await TableSession.countDocuments(), 0);
    assert.equal((await Table.findById(fx.table._id)).status, 'available');
  });

  test('servis dışı seçenek 400 INVALID_OPTION döner', async () => {
    const fx = await createFixture();
    await Product.updateOne(
      { _id: fx.product._id },
      { optionGroups: [{ name: 'Süt', type: 'single', choices: [{ name: 'Badem sütü', priceDelta: 500, isAvailable: false }] }] }
    );
    const group = (await Product.findById(fx.product._id)).optionGroups[0];
    const { token } = await staffFor(fx.restaurant, 'waiter');

    const res = await call('POST', '/staff/orders', {
      token,
      body: {
        tableId: fx.table._id.toString(),
        items: [
          {
            product: fx.product._id.toString(),
            quantity: 1,
            selectedOptions: [{ groupId: group._id.toString(), choiceIds: [group.choices[0]._id.toString()] }],
          },
        ],
      },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_OPTION');
  });

  test('silinmiş ürün ve pasif kategorideki ürün 400 PRODUCT_NOT_FOUND döner', async () => {
    const fx = await createFixture();
    const { token } = await staffFor(fx.restaurant, 'waiter');

    await Category.updateOne({ _id: fx.category._id }, { isActive: false });
    let res = await call('POST', '/staff/orders', { token, body: orderBody(fx) });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'PRODUCT_NOT_FOUND');

    await Category.updateOne({ _id: fx.category._id }, { isActive: true });
    await Product.updateOne({ _id: fx.product._id }, { isActive: false });
    res = await call('POST', '/staff/orders', { token, body: orderBody(fx) });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'PRODUCT_NOT_FOUND');
    assert.equal(await Order.countDocuments(), 0);
  });
});

describe('Personel siparişi: masa oturumu', () => {
  test('boş masada oturum açar, masayı dolu yapar; ikinci sipariş aynı hesaba eklenir', async () => {
    const fx = await createFixture({ price: 5000 });
    const { token } = await staffFor(fx.restaurant, 'waiter');

    const first = await call('POST', '/staff/orders', { token, body: orderBody(fx) });
    assert.equal(first.status, 201);
    const table = await Table.findById(fx.table._id);
    assert.equal(table.status, 'occupied');
    assert.equal(table.currentSession.toString(), first.body.data.session._id);

    const second = await call('POST', '/staff/orders', { token, body: orderBody(fx) });
    assert.equal(second.status, 201);
    assert.equal(second.body.data.session._id, first.body.data.session._id);
    assert.equal(await TableSession.countDocuments(), 1);

    const session = await TableSession.findById(first.body.data.session._id);
    assert.equal(session.totalAmount, 20000);
    assert.equal(session.orders.length, 2);
  });

  test('masa hesabında ve Kanban listesinde giren kişinin adı görünür; müşteri hesabında görünmez', async () => {
    const fx = await createFixture();
    const { user, token } = await staffFor(fx.restaurant, 'cashier');
    await call('POST', '/staff/orders', { token, body: orderBody(fx) });

    const tableSession = await call('GET', `/staff/tables/${fx.table._id}/session`, { token });
    assert.equal(tableSession.body.data.orders[0].createdBy.name, user.name);

    const list = await call('GET', '/staff/orders', { token });
    assert.equal(list.body.data[0].createdBy.name, user.name);

    const table = await Table.findById(fx.table._id).select('+qrToken');
    const pub = await call('GET', `/public/t/${table.qrToken}/session`);
    assert.equal(pub.status, 200);
    assert.equal(pub.body.data.orders[0].createdBy, undefined);
  });

  test('askıya alınmış restoranda sipariş girilemez', async () => {
    const fx = await createFixture();
    const { token } = await staffFor(fx.restaurant, 'waiter');
    await Restaurant.updateOne({ _id: fx.restaurant._id }, { isActive: false });

    const res = await call('POST', '/staff/orders', { token, body: orderBody(fx) });
    assert.equal(res.status, 403);
    assert.equal(await Order.countDocuments(), 0);
  });
});

describe('Personel sipariş menüsü', () => {
  test('müşteri menüsüyle aynı listeyi döner: pasif ürün ve boş kategori yok, stokta olmayan işaretli', async () => {
    const fx = await createFixture();
    const empty = await Category.create({ restaurant: fx.restaurant._id, name: 'Tatlılar', slug: 'tatlilar' });
    await Product.create({ restaurant: fx.restaurant._id, category: fx.category._id, name: 'Çay', price: 2000, isAvailable: false });
    await Product.create({ restaurant: fx.restaurant._id, category: fx.category._id, name: 'Eski ürün', price: 1, isActive: false });
    const { token } = await staffFor(fx.restaurant, 'waiter');

    const res = await call('GET', '/staff/menu', { token });
    assert.equal(res.status, 200);
    const { categories } = res.body.data;
    assert.equal(categories.length, 1);
    assert.ok(!categories.some((c) => c._id === empty._id.toString()));
    const names = categories[0].products.map((p) => p.name).sort();
    assert.deepEqual(names, ['Türk Kahvesi', 'Çay'].sort());
    assert.equal(categories[0].products.find((p) => p.name === 'Çay').isAvailable, false);
  });
});
