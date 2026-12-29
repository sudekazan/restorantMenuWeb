/**
 * Yük testi verisi: npm run load-seed
 * LOAD_MONGODB_URI'deki veritabanını SİLER ve 10 restoran, restoran başına 50 masa, 40 ürün ve
 * 100 güne yayılmış 10.000 eski siparişle yeniden kurar. Adı "_yuk_test" ile bitmeyen veritabanında çalışmaz.
 */
import mongoose from 'mongoose';
import {
  Category, Order, Payment, Product, Restaurant, Table, TableSession, User, WaiterCall, Counter,
} from '../src/models/index.js';

const URI = process.env.LOAD_MONGODB_URI || 'mongodb://127.0.0.1:27017/qr_restaurant_yuk_test';
const RESTAURANTS = 10;
const TABLES = 50;
const PRODUCTS = 40;
const PAST_ORDERS = 10_000;
const DAYS = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const LOAD_PASSWORD = 'yuk-testi-123';

const oid = () => new mongoose.Types.ObjectId();

async function seedRestaurant(index) {
  const restaurant = await Restaurant.create({ name: `Yük Kafe ${index}`, slug: `yuk-kafe-${index}` });
  const rid = restaurant._id;
  await User.create([
    { restaurant: rid, name: 'Yük Yönetici', email: `yonetici${index}@yuk.test`, password: LOAD_PASSWORD, role: 'admin' },
    { restaurant: rid, name: 'Yük Mutfak', email: `mutfak${index}@yuk.test`, password: LOAD_PASSWORD, role: 'kitchen' },
  ]);
  const categories = await Category.insertMany(
    Array.from({ length: 5 }, (_, i) => ({ restaurant: rid, name: `Kategori ${i + 1}`, slug: `kategori-${i + 1}`, sortOrder: i }))
  );
  const products = await Product.insertMany(
    Array.from({ length: PRODUCTS }, (_, i) => ({
      restaurant: rid, category: categories[i % 5]._id, name: `Ürün ${i + 1}`, description: 'Yük testi ürünü', price: 5000 + i * 250,
    }))
  );
  const tables = await Table.insertMany(Array.from({ length: TABLES }, (_, i) => ({ restaurant: rid, number: i + 1 })));

  const orders = [];
  const sessions = [];
  const payments = [];
  for (let i = 0; i < PAST_ORDERS; i += 1) {
    // En yenisi dün: bugünkü Kanban listesi yalnız test sırasında verilen siparişlerden oluşur
    const at = new Date(Date.now() - DAY_MS - ((i % DAYS) * DAY_MS) - (i % 600) * 60_000);
    const table = tables[i % TABLES]._id;
    const session = oid();
    const order = oid();
    const items = [0, 1].map((k) => {
      const p = products[(i + k * 7) % PRODUCTS];
      return { _id: oid(), product: p._id, name: p.name, unitPrice: p.price, quantity: 1 + k, selectedOptions: [], lineTotal: p.price * (1 + k) };
    });
    const total = items.reduce((sum, item) => sum + item.lineTotal, 0);
    const stamps = { createdAt: at, updatedAt: at };
    orders.push({
      _id: order, restaurant: rid, table, session, orderNumber: (i % 100) + 1, items, subtotal: total, serviceCharge: 0, discount: 0,
      totalAmount: total, status: 'delivered', deliveredAt: at, paymentStatus: 'paid', source: 'qr', kanbanPosition: at.getTime(),
      statusHistory: ['new', 'preparing', 'ready', 'delivered'].map((status) => ({ status, changedAt: at })), ...stamps,
    });
    const payment = oid();
    sessions.push({
      _id: session, restaurant: rid, table, sessionKey: session.toString().repeat(2), status: 'closed', guestCount: 1,
      orders: [order], payments: [payment], totalAmount: total, paidAmount: total, openedAt: at, closedAt: at, ...stamps,
    });
    payments.push({
      _id: payment, restaurant: rid, table, session, orders: [order], amount: total, tipAmount: 0, currency: 'TRY',
      method: 'cash', status: 'success', paidAt: at, refundedAmount: 0, ...stamps,
    });
  }
  // Doğrudan koleksiyona: 100.000 sipariş için model doğrulaması gereksiz yavaş
  await Order.collection.insertMany(orders);
  await TableSession.collection.insertMany(sessions);
  await Payment.collection.insertMany(payments);
}

async function main() {
  const dbName = new URL(URI).pathname.slice(1);
  if (!dbName.endsWith('_yuk_test')) {
    throw new Error(`Veritabanı adı "_yuk_test" ile bitmeli (şu an: "${dbName}"). Bu betik veritabanını siler.`);
  }
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
  const models = [Restaurant, User, Category, Product, Table, TableSession, Order, Payment, WaiterCall, Counter];
  for (let i = 1; i <= RESTAURANTS; i += 1) await seedRestaurant(i);
  await Promise.all(models.map((m) => m.syncIndexes()));
  console.log(`[yük] ${dbName}: ${RESTAURANTS} restoran, ${await Order.countDocuments()} eski sipariş hazır.`);
}

main()
  .catch((err) => {
    console.error('[yük] Hata:', err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
