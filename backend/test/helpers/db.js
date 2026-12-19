import './env.js';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { Counter, Order, Payment, Product, Restaurant, Table, TableSession, User, WaiterCall, Category } from '../../src/models/index.js';
import { createOrder } from '../../src/services/order.service.js';

const MODELS = [Restaurant, User, Category, Product, Table, TableSession, Order, Payment, WaiterCall, Counter];

/** Veritabanı adı "_test" ile bitmiyorsa durur: gerçek veriyi silmemek için. */
function assertTestDatabase(uri) {
  const dbName = new URL(uri).pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`Test veritabanı adı "_test" ile bitmeli (şu an: "${dbName || '(boş)'}"). MONGODB_TEST_URI'yi kontrol edin.`);
  }
}

export async function connectTestDb() {
  const uri = process.env.MONGODB_TEST_URI;
  assertTestDatabase(uri);
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  if (!mongoose.connection.name.endsWith('_test')) {
    throw new Error(`Bağlanılan veritabanı "_test" ile bitmiyor: ${mongoose.connection.name}`);
  }
  // Kısmi tekil indeksler (ör. one_pending_online_per_session) testlerin dayandığı kilitlerdir
  await Promise.all(MODELS.map((m) => m.syncIndexes()));
}

/** Koleksiyonları boşaltır, indeksleri korur. */
export async function clearDb() {
  if (!mongoose.connection.name.endsWith('_test')) throw new Error('Yalnızca test veritabanı temizlenebilir.');
  await Promise.all(MODELS.map((m) => m.deleteMany({})));
}

export async function disconnectTestDb() {
  await mongoose.disconnect();
}

/** Restoran + masa + ürün kurar. Fiyatlar kuruş. */
export async function createFixture({ price = 10000, settings = {} } = {}) {
  const suffix = crypto.randomBytes(4).toString('hex');
  const restaurant = await Restaurant.create({
    name: `Test Kafe ${suffix}`,
    slug: `test-kafe-${suffix}`,
    settings: { allowOnlinePayment: true, ...settings },
  });
  const table = await Table.create({ restaurant: restaurant._id, number: 1 });
  const category = await Category.create({ restaurant: restaurant._id, name: 'İçecekler', slug: 'icecekler' });
  const product = await Product.create({
    restaurant: restaurant._id,
    category: category._id,
    name: 'Türk Kahvesi',
    price,
  });
  return { restaurant, table, category, product };
}

/** Masaya sipariş verir (oturumu da açar). */
export async function placeOrder({ restaurant, table, product }, quantity = 1) {
  return createOrder({
    restaurant,
    table,
    items: [{ product: product._id.toString(), quantity }],
  });
}

/** Belirli bir hatayı (code / statusCode) bekleyen assert.rejects eşleyicisi. */
export function appError(code, statusCode) {
  return (err) => {
    if (err?.code !== code) throw new Error(`Beklenen hata kodu ${code}, gelen: ${err?.code} (${err?.message})`);
    if (statusCode && err.statusCode !== statusCode) {
      throw new Error(`Beklenen durum ${statusCode}, gelen: ${err.statusCode}`);
    }
    return true;
  };
}
