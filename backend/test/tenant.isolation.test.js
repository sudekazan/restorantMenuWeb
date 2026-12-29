/**
 * Restoranlar arası veri ayrımı: A restoranının yöneticisi, B restoranının kayıt kimliklerini bilse bile
 * /admin ve /staff uçlarının hiçbirinden B'nin verisini okuyamaz ya da değiştiremez.
 *
 * En sondaki test uç listesini router'lardan okur: yeni bir uç eklenip buraya yazılmazsa başarısız olur.
 */
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearDb, connectTestDb, createFixture, disconnectTestDb, placeOrder } from './helpers/db.js';
import app from '../src/app.js';
import {
  Category, Order, Payment, Product, Restaurant, Table, TableSession, User, WaiterCall,
} from '../src/models/index.js';
import adminRoutes from '../src/routes/admin.routes.js';
import staffRoutes from '../src/routes/staff.routes.js';
import { recordManualPayment } from '../src/services/payment.service.js';
import { createWaiterCall } from '../src/services/waiterCall.service.js';
import { setStorageForTests } from '../src/storage/index.js';
import { signToken } from '../src/utils/jwt.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)]);
const TENANT_MODELS = [Category, Order, Payment, Product, Table, TableSession, User, WaiterCall];

let server;
let baseUrl;
let a; // istek atan restoran
let b; // verisi korunması gereken restoran
let storageCalls;

before(async () => {
  await connectTestDb();
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});
after(async () => {
  setStorageForTests(null);
  await new Promise((resolve) => server.close(resolve));
  await disconnectTestDb();
});
beforeEach(async () => {
  await clearDb();
  storageCalls = [];
  setStorageForTests({
    save: async ({ name }) => {
      storageCalls.push(['save', name]);
      return { id: name, url: `/uploads/${name}` };
    },
    remove: async (id) => {
      storageCalls.push(['remove', id]);
    },
  });
  a = await createTenant('a', 10000);
  b = await createTenant('b', 77700);
});

/** Her uçta denenecek kaydı olan bir restoran: açık hesap, ödeme, çağrı, boş masa, boş kategori, personel. */
async function createTenant(key, price) {
  const fx = await createFixture({ price });
  const rid = fx.restaurant._id;
  await Product.updateOne({ _id: fx.product._id }, { imageUrl: `/uploads/${key}.png`, imagePublicId: `${key}.png` });

  // insertMany kayıt kancasını çalıştırmaz: bu testlerde giriş yapılmadığı için yavaş şifre hash'i atlanır
  const [admin, waiter] = await User.insertMany([
    { restaurant: rid, name: `Yönetici ${key}`, email: `yonetici-${key}@example.com`, password: 'hashlenmemis', role: 'admin' },
    { restaurant: rid, name: `Garson ${key}`, email: `garson-${key}@example.com`, password: 'hashlenmemis', role: 'waiter' },
  ]);
  const emptyCategory = await Category.create({ restaurant: rid, name: 'Tatlılar', slug: 'tatlilar' });
  const freeTable = await Table.create({ restaurant: rid, number: 2 });

  const { order, session } = await placeOrder(fx);
  const { payment } = await recordManualPayment({
    restaurantId: rid, sessionId: session._id, method: 'cash', amount: 1000, userId: admin._id,
  });
  const attention = await Payment.create({
    restaurant: rid, table: fx.table._id, session: session._id,
    amount: 500, method: 'cash', status: 'success', paidAt: new Date(), overpaid: true, overpaidAmount: 500,
  });
  const { call: waiterCall } = await createWaiterCall({ table: fx.table, type: 'call_waiter' });

  return { ...fx, token: signToken(admin), waiter, emptyCategory, freeTable, order, session, payment, attention, waiterCall };
}

async function call(method, path, { token, body, image } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  let payload;
  if (image) {
    payload = new FormData();
    payload.append('image', new Blob([PNG], { type: 'image/png' }), 'foto.png');
  } else if (body) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body: payload });
  const text = await res.text();
  const isJson = (res.headers.get('content-type') || '').includes('json');
  return { status: res.status, text, body: isJson ? JSON.parse(text) : null };
}

/** Restoranın veritabanındaki bütün kayıtları, gizli alanlar dahil ham hâliyle. */
async function snapshot({ restaurant }) {
  const docs = await Promise.all([
    Restaurant.collection.find({ _id: restaurant._id }).toArray(),
    ...TENANT_MODELS.map((m) => m.collection.find({ restaurant: restaurant._id }).sort({ _id: 1 }).toArray()),
  ]);
  return JSON.stringify(docs);
}

async function allIds({ restaurant }) {
  const ids = await Promise.all(TENANT_MODELS.map((m) => m.find({ restaurant: restaurant._id }).distinct('_id')));
  return [restaurant._id, ...ids.flat()].map(String);
}

const split = (route) => route.split(' ');

/* 1) Adresinde kayıt kimliği olan uçlar */
const BY_ID = [
  { route: 'GET /admin/categories/:id', target: 'category' },
  { route: 'PATCH /admin/categories/:id', target: 'category', body: { name: 'Değişti' } },
  { route: 'DELETE /admin/categories/:id', target: 'emptyCategory' },
  { route: 'GET /admin/products/:id', target: 'product' },
  { route: 'PATCH /admin/products/:id', target: 'product', body: { price: 1 } },
  { route: 'DELETE /admin/products/:id', target: 'product' },
  { route: 'POST /admin/products/:id/image', target: 'product', image: true },
  { route: 'DELETE /admin/products/:id/image', target: 'product' },
  { route: 'GET /admin/tables/:id', target: 'table' },
  { route: 'PATCH /admin/tables/:id', target: 'table', body: { name: 'Değişti' } },
  { route: 'DELETE /admin/tables/:id', target: 'freeTable' },
  { route: 'POST /admin/tables/:id/rotate-qr', target: 'freeTable' },
  { route: 'GET /admin/tables/:id/qr/png', target: 'table' },
  { route: 'GET /admin/tables/:id/qr/pdf', target: 'table' },
  { route: 'PATCH /admin/users/:id', target: 'waiter', body: { password: 'ele-gecirildi-1' } },
  { route: 'DELETE /admin/users/:id', target: 'waiter' },
  { route: 'POST /admin/payments/:id/attention/resolve', target: 'attention', body: { note: 'Elle kontrol edildi' } },
  { route: 'GET /staff/orders/:id', target: 'order' },
  { route: 'PATCH /staff/orders/:id/status', target: 'order', body: { status: 'preparing' } },
  { route: 'GET /staff/tables/:id/session', target: 'table' },
  { route: 'POST /staff/sessions/:id/close', target: 'session', body: { force: true, reason: 'Müşteri ayrıldı' } },
  { route: 'POST /staff/sessions/:id/payments', target: 'session', body: { method: 'cash' } },
  { route: 'POST /staff/payments/:id/refund', target: 'payment' },
  { route: 'PATCH /staff/waiter-calls/:id', target: 'waiterCall', body: { status: 'resolved' } },
  { route: 'PATCH /staff/products/:id/availability', target: 'product', body: { isAvailable: false } },
];

describe('Restoran ayrımı: başka restoranın kayıt kimliği 404 döner', () => {
  for (const { route, target, body, image } of BY_ID) {
    test(route, async () => {
      const [method, pattern] = split(route);
      const path = pattern.replace(':id', String(b[target]._id));
      const beforeCall = await snapshot(b);

      const res = await call(method, path, { token: a.token, body, image });
      assert.equal(res.status, 404, res.text);
      assert.equal(res.body?.data, undefined);
      assert.equal(await snapshot(b), beforeCall, "B'nin kayıtları değişmemeli");
      assert.deepEqual(storageCalls, [], 'görsel deposuna dokunulmamalı');

      // Kontrol: aynı istek kaydın sahibinde çalışır; yani 404'ün tek nedeni restoran farkı
      const own = await call(method, path, { token: b.token, body, image });
      assert.ok(own.status >= 200 && own.status < 300, `sahibi de yapamadı: ${own.status} ${own.text}`);
    });
  }
});

/* 2) Liste ve özet uçları: `own`, yanıtta bulunması gereken kendi kaydı */
const LISTS = [
  { route: 'GET /admin/restaurant', own: 'restaurant' },
  { route: 'GET /admin/categories', own: 'category' },
  { route: 'GET /admin/products', own: 'product' },
  { route: 'GET /admin/tables', own: 'table' },
  { route: 'GET /admin/users', own: 'waiter' },
  { route: 'GET /admin/reports/summary', own: 'product' },
  { route: 'GET /admin/payments/attention', own: 'attention' },
  { route: 'GET /staff/orders', own: 'order' },
  { route: 'GET /staff/menu', own: 'product' },
  { route: 'GET /staff/tables', own: 'session' },
  { route: 'GET /staff/waiter-calls', own: 'waiterCall' },
  { route: 'GET /staff/products', own: 'product' },
];

describe('Restoran ayrımı: listeler yalnız kendi kayıtlarını verir', () => {
  for (const { route, own } of LISTS) {
    test(route, async () => {
      const [method, path] = split(route);
      const res = await call(method, path, { token: a.token });
      assert.equal(res.status, 200, res.text);
      assert.ok(res.text.includes(String(a[own]._id)), 'kendi kaydı listede olmalı');
      const leaked = (await allIds(b)).filter((id) => res.text.includes(id));
      assert.deepEqual(leaked, [], "B'nin kaydı listede olmamalı");
    });
  }

  test('rapor tutarlarına başka restoranın siparişi ve ödemesi karışmaz', async () => {
    const { body } = await call('GET', '/admin/reports/summary', { token: a.token });
    assert.equal(body.data.orders.count, 1);
    assert.equal(body.data.orders.grossAmount, 10000);
    assert.equal(body.data.revenue.total, 1500); // 1000 nakit + 500 fazla ödeme
  });

  test('ürün listesi başka restoranın kategorisiyle süzülünce boş döner', async () => {
    for (const path of ['/admin/products', '/staff/products']) {
      const { status, body } = await call('GET', `${path}?category=${b.category._id}`, { token: a.token });
      assert.equal(status, 200);
      assert.deepEqual(body.data, []);
    }
  });
});

/* 3) Kimliği gövdeden ya da sorgudan alan ve yeni kayıt açan uçlar */
const WRITES = [
  {
    route: 'POST /staff/orders',
    status: 404,
    body: () => ({ tableId: String(b.table._id), items: [{ product: String(a.product._id), quantity: 1 }] }),
  },
  { route: 'GET /admin/tables/qr/pdf', status: 404, query: () => `?ids=${b.table._id}` },
  // Sıralama yabancı kimlikleri sessizce atlar: 200 döner ama B'de hiçbir şey değişmez
  {
    route: 'PATCH /admin/categories/reorder',
    status: 200,
    body: () => ({ ids: [String(b.emptyCategory._id), String(b.category._id)] }),
  },
  // Gövdeye başka restoranın kimliği yazılsa da kayıt istek atanın restoranında açılır / değişir
  { route: 'POST /admin/categories', status: 201, body: () => ({ name: 'Çorbalar', restaurant: String(b.restaurant._id) }) },
  {
    route: 'POST /admin/products',
    status: 201,
    body: () => ({ name: 'Çay', price: 3000, category: String(a.category._id), restaurant: String(b.restaurant._id) }),
  },
  { route: 'POST /admin/tables', status: 201, body: () => ({ number: 50, restaurant: String(b.restaurant._id) }) },
  { route: 'POST /admin/tables/bulk', status: 201, body: () => ({ from: 60, to: 61, restaurant: String(b.restaurant._id) }) },
  {
    route: 'POST /admin/users',
    status: 201,
    body: () => ({
      name: 'Yeni Garson', email: 'yeni@example.com', password: 'test-sifre-123', role: 'waiter', restaurant: String(b.restaurant._id),
    }),
  },
  { route: 'PATCH /admin/restaurant', status: 200, body: () => ({ name: 'Yeni Ad', _id: String(b.restaurant._id) }) },
  {
    route: 'PATCH /admin/restaurant/iyzico',
    status: 200,
    body: () => ({ apiKey: 'sahte-anahtar', secretKey: 'sahte-gizli', restaurant: String(b.restaurant._id) }),
  },
];

describe('Restoran ayrımı: gövde ve sorgudaki kimlikler', () => {
  for (const { route, status, body, query } of WRITES) {
    test(route, async () => {
      const [method, path] = split(route);
      const [aBefore, bBefore] = [await snapshot(a), await snapshot(b)];

      const res = await call(method, `${path}${query?.() ?? ''}`, { token: a.token, body: body?.() });
      assert.equal(res.status, status, res.text);
      assert.equal(await snapshot(b), bBefore, "B'nin kayıtları değişmemeli");

      const isReorder = path.endsWith('/reorder');
      if (status < 300 && !isReorder) assert.notEqual(await snapshot(a), aBefore, "değişiklik A'da görünmeli");
      else assert.equal(await snapshot(a), aBefore, "A'da da bir şey değişmemeli");
    });
  }

  test('başka restoranın dolu kategorisi silinirken "içinde ürün var" bilgisi sızmaz', async () => {
    const res = await call('DELETE', `/admin/categories/${b.category._id}`, { token: a.token });
    assert.equal(res.status, 404, res.text); // 409 CATEGORY_NOT_EMPTY olmamalı
  });

  test('toplu masa açarken başka restoranın masa numaraları dolu sayılmaz', async () => {
    await Table.create({ restaurant: b.restaurant._id, number: 70 });
    const res = await call('POST', '/admin/tables/bulk', { token: a.token, body: { from: 70, to: 70 } });
    assert.equal(res.status, 201, res.text);
    assert.deepEqual(res.body.data.skippedNumbers, []);
    assert.equal(res.body.data.created.length, 1);
  });

  test('ürün başka restoranın kategorisine konamaz', async () => {
    const category = String(b.category._id);
    const created = await call('POST', '/admin/products', { token: a.token, body: { name: 'Çay', price: 3000, category } });
    assert.equal(created.status, 400);
    assert.equal(created.body.error.code, 'CATEGORY_NOT_FOUND');

    const moved = await call('PATCH', `/admin/products/${a.product._id}`, { token: a.token, body: { category } });
    assert.equal(moved.status, 400);
    assert.equal(moved.body.error.code, 'CATEGORY_NOT_FOUND');
  });

  test('siparişe başka restoranın ürünü eklenemez', async () => {
    const res = await call('POST', '/staff/orders', {
      token: a.token,
      body: { tableId: String(a.table._id), items: [{ product: String(b.product._id), quantity: 1 }] },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'PRODUCT_NOT_FOUND');
  });
});

test('Restoran ayrımı: /admin ve /staff altındaki her uç bu dosyada deneniyor', () => {
  const routesOf = (prefix, router) =>
    router.stack
      .filter((layer) => layer.route)
      .flatMap(({ route }) => Object.keys(route.methods).map((m) => `${m.toUpperCase()} ${prefix}${route.path}`));

  const actual = [...routesOf('/admin', adminRoutes), ...routesOf('/staff', staffRoutes)].sort();
  const covered = [...BY_ID, ...LISTS, ...WRITES].map((c) => c.route).sort();
  assert.deepEqual(covered, actual, 'Yeni uç eklendiyse bu dosyadaki listelerden birine de ekleyin.');
});
