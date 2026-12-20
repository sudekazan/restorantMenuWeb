import './helpers/env.js';
import { after, before, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { clearDb, connectTestDb, createFixture, disconnectTestDb } from './helpers/db.js';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { Restaurant, User } from '../src/models/index.js';
import { mailService } from '../src/services/mail.service.js';

const OLD_PASSWORD = 'Personel123!';
const NEW_PASSWORD = 'YeniSifre123!';
const GENERIC_MESSAGE = 'Bu e-postaya kayıtlı bir hesap varsa şifre sıfırlama bağlantısı gönderdik.';

let server;
let baseUrl;
let sent; // yakalanan e-postalar
let ipCounter = 0;

/** JSON isteği atar; her istek ayrı IP'den gelir ki giriş hız sınırı testleri etkilemesin. */
async function api(path, { method = 'GET', token, body } = {}) {
  ipCounter += 1;
  const headers = { 'X-Forwarded-For': `10.9.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}` };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const forgot = (email) => api('/auth/forgot-password', { method: 'POST', body: { email } });
const reset = (token, password = NEW_PASSWORD) => api('/auth/reset-password', { method: 'POST', body: { token, password } });
const login = (email, password) => api('/auth/login', { method: 'POST', body: { email, password } });

/** Yakalanan son e-postadaki bağlantıdan token'ı çıkarır. */
function tokenFromMail(mail) {
  const match = mail.text.match(/\/reset-password\?token=([a-f\d]{64})/);
  assert.ok(match, 'e-postada sıfırlama bağlantısı olmalı');
  return match[1];
}

async function createUser(overrides = {}) {
  const { restaurant } = await createFixture();
  const user = await User.create({
    restaurant: restaurant._id,
    name: 'Gül Garson',
    email: 'garson@test.com',
    password: OLD_PASSWORD,
    role: 'waiter',
    ...overrides,
  });
  return { restaurant, user };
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
beforeEach(async () => {
  await clearDb();
  sent = [];
  mock.restoreAll();
  mock.method(mailService, 'send', async (mail) => {
    sent.push(mail);
  });
});

describe('Şifremi unuttum', () => {
  test('kayıtlı e-postaya bağlantı gider; veritabanında yalnız özet ve 30 dakikalık süre durur', async () => {
    const { user } = await createUser();
    const res = await forgot('GARSON@test.com');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.message, GENERIC_MESSAGE);

    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'garson@test.com');
    const token = tokenFromMail(sent[0]);
    assert.ok(sent[0].text.startsWith('Merhaba Gül Garson'));
    assert.ok(sent[0].text.includes(`${env.clientUrls[0]}/reset-password?token=`));

    const saved = await User.findById(user._id).select('+passwordResetTokenHash +passwordResetExpiresAt');
    assert.equal(saved.passwordResetTokenHash, crypto.createHash('sha256').update(token).digest('hex'));
    assert.notEqual(saved.passwordResetTokenHash, token);
    const ttl = saved.passwordResetExpiresAt.getTime() - Date.now();
    assert.ok(ttl > 29 * 60 * 1000 && ttl <= 30 * 60 * 1000, `süre 30 dakika olmalı (${ttl} ms)`);

    // Kullanıcı JSON'unda token alanları görünmez
    const me = await login('garson@test.com', OLD_PASSWORD);
    assert.equal(me.body.data.user.passwordResetTokenHash, undefined);
  });

  test('bilinmeyen, pasif ya da restoranı askıda hesap aynı yanıtı alır ve e-posta gitmez', async () => {
    const unknown = await forgot('yok@test.com');
    assert.equal(unknown.status, 200);
    assert.equal(unknown.body.data.message, GENERIC_MESSAGE);

    await createUser({ email: 'pasif@test.com', isActive: false });
    const inactive = await forgot('pasif@test.com');
    assert.deepEqual(inactive.body, unknown.body);

    const { restaurant } = await createUser({ email: 'askida@test.com' });
    await Restaurant.updateOne({ _id: restaurant._id }, { isActive: false });
    const suspended = await forgot('askida@test.com');
    assert.deepEqual(suspended.body, unknown.body);

    assert.equal(sent.length, 0);
  });

  test('geçersiz e-posta biçimi doğrulama hatası verir', async () => {
    const res = await forgot('e-posta-degil');
    assert.equal(res.status, 422);
    assert.equal(sent.length, 0);
  });
});

describe('Şifre sıfırlama', () => {
  /** Şifre değişiminden önce alınmış token (iat geçmişte; aynı saniyede alınan token geçerli sayılır). */
  function oldJwtFor(user) {
    const iat = Math.floor(Date.now() / 1000) - 10;
    return jwt.sign({ sub: user._id.toString(), rid: user.restaurant?.toString() ?? null, role: user.role, iat }, env.jwtSecret);
  }

  test('doğru token şifreyi değiştirir; token tek kullanımlık, eski şifre ve eski oturum geçmez', async () => {
    const { user } = await createUser();
    const oldJwt = oldJwtFor(user);
    assert.equal((await api('/auth/me', { token: oldJwt })).status, 200);

    await forgot('garson@test.com');
    const token = tokenFromMail(sent[0]);

    const res = await reset(token);
    assert.equal(res.status, 200);

    const saved = await User.findById(user._id).select('+passwordResetTokenHash +passwordResetExpiresAt');
    assert.equal(saved.passwordResetTokenHash, undefined);
    assert.equal(saved.passwordResetExpiresAt, undefined);
    assert.ok(saved.passwordChangedAt);

    assert.equal((await login('garson@test.com', OLD_PASSWORD)).status, 401);
    assert.equal((await login('garson@test.com', NEW_PASSWORD)).status, 200);

    const me = await api('/auth/me', { token: oldJwt });
    assert.equal(me.status, 401);
    assert.equal(me.body.error.code, 'TOKEN_REVOKED');

    // İkinci kullanım reddedilir
    const again = await reset(token, 'BaskaSifre123!');
    assert.equal(again.status, 400);
    assert.equal(again.body.error.code, 'INVALID_RESET_TOKEN');
    assert.equal((await login('garson@test.com', NEW_PASSWORD)).status, 200);
  });

  test('yeni istek eskisini geçersiz kılar', async () => {
    await createUser();
    await forgot('garson@test.com');
    await forgot('garson@test.com');
    const [first, second] = sent.map(tokenFromMail);
    assert.equal((await reset(first)).status, 400);
    assert.equal((await reset(second)).status, 200);
  });

  test('süresi dolmuş token reddedilir', async () => {
    const { user } = await createUser();
    await forgot('garson@test.com');
    const token = tokenFromMail(sent[0]);
    await User.updateOne({ _id: user._id }, { passwordResetExpiresAt: new Date(Date.now() - 1000) });

    const res = await reset(token);
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_RESET_TOKEN');
    assert.match(res.body.error.message, /süresi dolmuş/);
    assert.equal((await login('garson@test.com', OLD_PASSWORD)).status, 200);
  });

  test('uydurma token ve kısa şifre reddedilir', async () => {
    await createUser();
    const fake = crypto.randomBytes(32).toString('hex');
    assert.equal((await reset(fake)).body.error.code, 'INVALID_RESET_TOKEN');
    assert.equal((await reset('kisa')).status, 422);

    await forgot('garson@test.com');
    const short = await reset(tokenFromMail(sent[0]), '1234567');
    assert.equal(short.status, 422);
    assert.equal(short.body.error.code, 'VALIDATION_ERROR');
  });

  test('şifre başka yoldan değişince bekleyen bağlantı geçersizleşir', async () => {
    const { user } = await createUser();
    await forgot('garson@test.com');
    const token = tokenFromMail(sent[0]);

    const fresh = await User.findById(user._id).select('+password');
    fresh.password = 'ElleDegisti123!';
    await fresh.save();

    assert.equal((await reset(token)).status, 400);
  });
});
