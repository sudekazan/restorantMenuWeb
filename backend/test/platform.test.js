import './helpers/env.js';
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearDb, connectTestDb, createFixture, disconnectTestDb } from './helpers/db.js';
import app from '../src/app.js';
import { Restaurant, User } from '../src/models/index.js';
import { signToken } from '../src/utils/jwt.js';
import { createSuperAdmin } from '../scripts/create-super-admin.js';

let server;
let baseUrl;

/** JSON isteği atar; { status, body } döner. */
async function api(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function superAdminToken() {
  await createSuperAdmin({ email: 'platform@test.com', password: 'Platform123!', name: 'Platform' });
  return signToken(await User.findOne({ role: 'super_admin' }));
}

async function createStaff(restaurant, role, email = `${role}@test.com`) {
  return User.create({ restaurant: restaurant._id, name: `Test ${role}`, email, password: 'Personel123!', role });
}

before(async () => {
  await connectTestDb();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await disconnectTestDb();
});
beforeEach(clearDb);

describe('Herkese açık kayıt', () => {
  test('POST /auth/register artık yok (404)', async () => {
    const res = await api('/auth/register', {
      method: 'POST',
      body: { restaurantName: 'Yeni Kafe', name: 'Ali Veli', email: 'ali@test.com', password: 'Sifre1234!' },
    });
    assert.equal(res.status, 404);
    assert.equal(await Restaurant.countDocuments(), 0);
  });
});

describe('Platform uçlarına erişim', () => {
  test('giriş yapmamış istek 401, super_admin dışı roller 403', async () => {
    const { restaurant } = await createFixture();
    assert.equal((await api('/platform/restaurants')).status, 401);

    for (const role of ['admin', 'manager', 'waiter', 'kitchen', 'cashier']) {
      const token = signToken(await createStaff(restaurant, role));
      const list = await api('/platform/restaurants', { token });
      assert.equal(list.status, 403, `${role} listeleyememeli`);
      const create = await api('/platform/restaurants', { method: 'POST', token, body: { name: 'Sızma Kafe' } });
      assert.equal(create.status, 403, `${role} restoran açamamalı`);
    }
    assert.equal(await Restaurant.countDocuments(), 1);
  });

  test('super_admin tenant uçlarına (requireTenant) giremez', async () => {
    const token = await superAdminToken();
    const res = await api('/admin/users', { token });
    assert.equal(res.status, 403);
  });
});

describe('Restoran açma ve admin ekleme', () => {
  test('super_admin restoran açar, listeler, admin ekler; admin giriş yapabilir', async () => {
    const token = await superAdminToken();

    const created = await api('/platform/restaurants', {
      method: 'POST',
      token,
      body: { name: 'Çınar Kafe', email: 'iletisim@cinar.com', phone: '05550000000' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.data.slug, 'cinar-kafe');
    assert.equal(created.body.data.isActive, true);
    const id = created.body.data._id;

    const second = await api('/platform/restaurants', { method: 'POST', token, body: { name: 'Çınar Kafe' } });
    assert.equal(second.status, 201);
    assert.equal(second.body.data.slug, 'cinar-kafe-2', 'slug benzersiz olmalı');

    const added = await api(`/platform/restaurants/${id}/admins`, {
      method: 'POST',
      token,
      body: { name: 'Ayşe Yönetici', email: 'Ayse@Cinar.com', password: 'Yonetici123!' },
    });
    assert.equal(added.status, 201);
    assert.equal(added.body.data.user.role, 'admin');
    assert.equal(added.body.data.user.email, 'ayse@cinar.com');
    assert.equal(added.body.data.user.password, undefined);

    const list = await api('/platform/restaurants', { token });
    assert.equal(list.status, 200);
    assert.equal(list.body.data.length, 2);
    const row = list.body.data.find((r) => r._id === id);
    assert.equal(row.adminCount, 1);
    assert.equal(row.firstAdminEmail, 'ayse@cinar.com');
    assert.equal(row.tableCount, 0);

    const login = await api('/auth/login', { method: 'POST', body: { email: 'ayse@cinar.com', password: 'Yonetici123!' } });
    assert.equal(login.status, 200);
    assert.equal(login.body.data.restaurant._id, id);
    const me = await api('/admin/users', { token: login.body.data.token });
    assert.equal(me.status, 200);
  });

  test('admin eklemede e-posta tekil, şifre kuralı ve geçersiz restoran denetlenir', async () => {
    const token = await superAdminToken();
    const { restaurant } = await createFixture();
    await createStaff(restaurant, 'waiter', 'dolu@test.com');
    const path = `/platform/restaurants/${restaurant._id}/admins`;

    const dup = await api(path, { method: 'POST', token, body: { name: 'Ali Veli', email: 'dolu@test.com', password: 'Sifre1234!' } });
    assert.equal(dup.status, 409);

    const weak = await api(path, { method: 'POST', token, body: { name: 'Ali Veli', email: 'yeni@test.com', password: 'kisa' } });
    assert.equal(weak.status, 422);
    assert.ok(weak.body.error.details.some((d) => d.path === 'password'));

    const missing = await api('/platform/restaurants/0123456789abcdef01234567/admins', {
      method: 'POST',
      token,
      body: { name: 'Ali Veli', email: 'yeni@test.com', password: 'Sifre1234!' },
    });
    assert.equal(missing.status, 404);
    assert.equal(await User.countDocuments({ email: 'yeni@test.com' }), 0);
  });
});

describe('Askıya alma', () => {
  test('askıdaki restoranın personeli giriş yapamaz, eski token ve QR menüsü kapanır; yeniden açınca çalışır', async () => {
    const token = await superAdminToken();
    const { restaurant, table } = await createFixture();
    await createStaff(restaurant, 'waiter', 'garson@test.com');
    const credentials = { email: 'garson@test.com', password: 'Personel123!' };

    const firstLogin = await api('/auth/login', { method: 'POST', body: credentials });
    assert.equal(firstLogin.status, 200);
    const oldToken = firstLogin.body.data.token;
    assert.equal((await api(`/public/t/${table.qrToken}`)).status, 200);

    const suspended = await api(`/platform/restaurants/${restaurant._id}`, {
      method: 'PATCH',
      token,
      body: { isActive: false, reason: 'Ödeme gecikti' },
    });
    assert.equal(suspended.status, 200);
    assert.equal(suspended.body.data.isActive, false);
    assert.equal(suspended.body.data.suspendedReason, 'Ödeme gecikti');
    const stored = await Restaurant.findById(restaurant._id);
    assert.ok(stored.suspendedAt);
    assert.equal(stored.suspendedBy.toString(), (await User.findOne({ role: 'super_admin' }))._id.toString());

    const blockedLogin = await api('/auth/login', { method: 'POST', body: credentials });
    assert.equal(blockedLogin.status, 403);
    assert.equal(blockedLogin.body.error.code, 'RESTAURANT_INACTIVE');

    for (const path of ['/auth/me', '/staff/orders']) {
      const res = await api(path, { token: oldToken });
      assert.equal(res.status, 403, `${path} eski token'la kapanmalı`);
      assert.equal(res.body.error.code, 'RESTAURANT_INACTIVE');
    }

    const qr = await api(`/public/t/${table.qrToken}`);
    assert.equal(qr.status, 404);
    assert.equal(qr.body.error.code, 'RESTAURANT_INACTIVE');

    const reopened = await api(`/platform/restaurants/${restaurant._id}`, { method: 'PATCH', token, body: { isActive: true } });
    assert.equal(reopened.status, 200);
    assert.equal(reopened.body.data.isActive, true);
    const cleared = await Restaurant.findById(restaurant._id);
    assert.equal(cleared.suspendedAt, undefined);
    assert.equal(cleared.suspendedReason, undefined);

    assert.equal((await api('/auth/login', { method: 'POST', body: credentials })).status, 200);
    assert.equal((await api('/auth/me', { token: oldToken })).status, 200);
    assert.equal((await api(`/public/t/${table.qrToken}`)).status, 200);
  });

  test('isActive eksikse 422, bilinmeyen restoran 404', async () => {
    const token = await superAdminToken();
    const { restaurant } = await createFixture();
    assert.equal((await api(`/platform/restaurants/${restaurant._id}`, { method: 'PATCH', token, body: {} })).status, 422);
    const missing = await api('/platform/restaurants/0123456789abcdef01234567', { method: 'PATCH', token, body: { isActive: false } });
    assert.equal(missing.status, 404);
  });
});

describe('create-super-admin betiği', () => {
  test('ilk çalıştırmada oluşturur, ikincide yeni kullanıcı açmaz', async () => {
    const first = await createSuperAdmin({ email: 'kurucu@test.com', password: 'Kurucu123!' });
    assert.equal(first.status, 'created');

    const second = await createSuperAdmin({ email: 'baska@test.com', password: 'Baska1234!' });
    assert.equal(second.status, 'exists');
    assert.equal(second.email, 'kurucu@test.com');

    assert.equal(await User.countDocuments({ role: 'super_admin' }), 1);
    assert.equal(await User.countDocuments({ email: 'baska@test.com' }), 0);
    const user = await User.findOne({ role: 'super_admin' }).select('+password');
    assert.notEqual(user.password, 'Kurucu123!', 'şifre özetlenmiş saklanmalı');
    assert.equal(user.restaurant, undefined);
  });

  test('eksik ya da kısa şifrede hata verir, kullanıcı oluşturmaz', async () => {
    await assert.rejects(createSuperAdmin({ email: 'kurucu@test.com', password: 'kisa' }), { code: 'INVALID_INPUT' });
    await assert.rejects(createSuperAdmin({ email: undefined, password: 'Kurucu123!' }), { code: 'INVALID_INPUT' });
    assert.equal(await User.countDocuments(), 0);
  });
});
