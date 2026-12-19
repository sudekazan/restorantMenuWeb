/**
 * Test verisi doğrudan test veritabanına yazılır (backend modelleriyle).
 * Her test kendi restoranını kurar; testler birbirinin verisine dokunmaz.
 */
import crypto from 'crypto';
import { createRequire } from 'module';
import {
  Category,
  Counter,
  Order,
  Payment,
  Product,
  Restaurant,
  Table,
  TableSession,
  User,
  WaiterCall,
} from '../../backend/src/models/index.js';
import { JWT_SECRET, MONGODB_URI, TEST_PASSWORD, assertTestDatabase } from './config.js';

const backendRequire = createRequire(new URL('../../backend/package.json', import.meta.url));
const jwt = backendRequire('jsonwebtoken');

// Modellerin bağlı olduğu mongoose örneği (backend/node_modules içindeki)
const mongoose = Restaurant.base;

export const MODELS = [Restaurant, User, Category, Product, Table, TableSession, Order, Payment, WaiterCall, Counter];
export { Restaurant, User, Table, TableSession, Order, Payment, WaiterCall, Product };

export async function connectDb() {
  assertTestDatabase();
  if (mongoose.connection.readyState === 1) return;
  mongoose.set('strictQuery', true);
  await mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  if (!mongoose.connection.name.endsWith('_test')) {
    throw new Error(`Bağlanılan veritabanı "_test" ile bitmiyor: ${mongoose.connection.name}`);
  }
}

export async function disconnectDb() {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
}

/** Tüm koleksiyonları boşaltır, indeksleri korur (ödeme kilitleri kısmi tekil indekslere dayanır). */
export async function resetDb() {
  await connectDb();
  await Promise.all(MODELS.map((m) => m.syncIndexes()));
  await Promise.all(MODELS.map((m) => m.deleteMany({})));
}

const uid = () => crypto.randomBytes(3).toString('hex');

const ROLE_NAMES = {
  admin: 'Ayşe Yönetici',
  manager: 'Mert Müdür',
  waiter: 'Gül Garson',
  kitchen: 'Kemal Mutfak',
  cashier: 'Kader Kasa',
};

/**
 * Restoran, personel, masalar ve menü kurar. Fiyatlar kuruş.
 * Dönen `users` rol adına göre (ör. users.kitchen).
 */
export async function createRestaurant({
  name,
  tableCount = 2,
  roles = ['admin', 'waiter', 'kitchen', 'cashier'],
  settings = {},
} = {}) {
  await connectDb();
  const id = uid();
  const restaurant = await Restaurant.create({
    name: name || `Deneme Kafe ${id}`,
    slug: `deneme-kafe-${id}`,
    settings: { allowOnlinePayment: true, allowCashPayment: true, autoAcceptOrders: true, ...settings },
  });

  const tables = [];
  for (let n = 1; n <= tableCount; n += 1) {
    tables.push(await Table.create({ restaurant: restaurant._id, number: n, area: 'Salon' }));
  }

  const drinks = await Category.create({ restaurant: restaurant._id, name: 'İçecekler', slug: 'icecekler', sortOrder: 1 });
  const mains = await Category.create({ restaurant: restaurant._id, name: 'Ana Yemekler', slug: 'ana-yemekler', sortOrder: 2 });

  const coffee = await Product.create({
    restaurant: restaurant._id,
    category: drinks._id,
    name: 'Türk Kahvesi',
    price: 6000,
    sortOrder: 1,
  });
  const burger = await Product.create({
    restaurant: restaurant._id,
    category: mains._id,
    name: 'Izgara Köfte Burger',
    price: 25000,
    sortOrder: 1,
    optionGroups: [
      {
        name: 'Pişirme',
        type: 'single',
        isRequired: true,
        choices: [{ name: 'Az pişmiş' }, { name: 'İyi pişmiş' }],
      },
      {
        name: 'Ekstralar',
        type: 'multiple',
        isRequired: false,
        maxSelect: 2,
        choices: [{ name: 'Cheddar', priceDelta: 2000 }, { name: 'Karamelize soğan', priceDelta: 1500 }],
      },
    ],
  });

  const users = {};
  for (const role of roles) {
    users[role] = await User.create({
      restaurant: restaurant._id,
      name: ROLE_NAMES[role] || role,
      email: `${role}-${id}@e2e.test`,
      password: TEST_PASSWORD,
      role,
    });
  }

  return { restaurant, tables, products: { coffee, burger }, users };
}

/** Restoransız platform yöneticisi (super_admin). */
export async function createSuperAdmin() {
  await connectDb();
  return User.create({
    name: 'Platform Yöneticisi',
    email: `super-${uid()}@e2e.test`,
    password: TEST_PASSWORD,
    role: 'super_admin',
  });
}

/** Giriş ekranını atlamak için backend'in imzaladığı biçimde JWT üretir. */
export function tokenFor(user) {
  return jwt.sign(
    { sub: user._id.toString(), rid: user.restaurant?.toString() ?? null, role: user.role },
    JWT_SECRET,
    { expiresIn: '2h' }
  );
}
