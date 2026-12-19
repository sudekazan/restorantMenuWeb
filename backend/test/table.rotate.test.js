import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import { clearDb, connectTestDb, createFixture, disconnectTestDb, placeOrder } from './helpers/db.js';
import app from '../src/app.js';
import { Table, TableSession, User } from '../src/models/index.js';
import { signToken } from '../src/utils/jwt.js';
import { closeSession } from '../src/services/session.service.js';
import { buildTableMenuUrl } from '../src/services/qr.service.js';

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
async function tokenFor(restaurant, role = 'admin') {
  userSeq += 1;
  const user = await User.create({
    restaurant: restaurant._id,
    name: `Test ${role}`,
    email: `rotate-${role}-${userSeq}@example.com`,
    password: 'test-sifre-123',
    role,
  });
  return signToken(user);
}

async function call(method, path, { token } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const type = res.headers.get('content-type') || '';
  const body = type.includes('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, body };
}

describe('Masa QR yenileme', () => {
  test('açık oturumu olan masada 409 TABLE_IN_USE döner, token değişmez', async () => {
    const fx = await createFixture();
    await placeOrder(fx);
    const token = await tokenFor(fx.restaurant);

    const res = await call('POST', `/admin/tables/${fx.table._id}/rotate-qr`, { token });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'TABLE_IN_USE');
    assert.match(res.body.error.message, /açık hesap/);

    const fresh = await Table.findById(fx.table._id);
    assert.equal(fresh.qrToken, fx.table.qrToken);
  });

  test('boş masada yeni token üretilir; eski token 404, yeni token çalışır; PNG yeni token\'la üretilir', async () => {
    const fx = await createFixture();
    const token = await tokenFor(fx.restaurant);
    const oldToken = fx.table.qrToken;

    const res = await call('POST', `/admin/tables/${fx.table._id}/rotate-qr`, { token });
    assert.equal(res.status, 200);
    const newToken = res.body.data.qrToken;
    assert.match(newToken, /^[a-f\d]{32}$/);
    assert.notEqual(newToken, oldToken);
    assert.ok(res.body.data.menuUrl.endsWith(`/${newToken}`));

    const stored = await Table.findById(fx.table._id);
    assert.equal(stored.qrToken, newToken);

    const oldRes = await call('GET', `/public/t/${oldToken}`);
    assert.equal(oldRes.status, 404);
    assert.equal(oldRes.body.error.code, 'TABLE_NOT_FOUND');

    const newRes = await call('GET', `/public/t/${newToken}`);
    assert.equal(newRes.status, 200);
    assert.equal(String(newRes.body.data.table.number), String(fx.table.number));

    // PNG: yeni token'ın bağlantısını içerir (aynı ayarlarla üretilen QR ile birebir aynı)
    const png = await call('GET', `/admin/tables/${fx.table._id}/qr/png`, { token });
    assert.equal(png.status, 200);
    const expected = await QRCode.toBuffer(buildTableMenuUrl(stored), { errorCorrectionLevel: 'M', margin: 1, width: 600 });
    const oldPng = await QRCode.toBuffer(buildTableMenuUrl({ qrToken: oldToken }), { errorCorrectionLevel: 'M', margin: 1, width: 600 });
    assert.ok(png.body.equals(expected));
    assert.ok(!png.body.equals(oldPng));

    const pdf = await call('GET', `/admin/tables/${fx.table._id}/qr/pdf`, { token });
    assert.equal(pdf.status, 200);
    assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');
  });

  test('oturum kapandıktan sonra QR yenilenebilir', async () => {
    const fx = await createFixture();
    await placeOrder(fx);
    const session = await TableSession.findOne({ table: fx.table._id });
    const admin = await User.create({
      restaurant: fx.restaurant._id,
      name: 'Kasa',
      email: 'rotate-close@example.com',
      password: 'test-sifre-123',
      role: 'admin',
    });
    await closeSession({ sessionId: session._id, restaurantId: fx.restaurant._id, force: true, reason: 'Test kapatma', userId: admin._id, role: 'admin' });

    const res = await call('POST', `/admin/tables/${fx.table._id}/rotate-qr`, { token: signToken(admin) });
    assert.equal(res.status, 200);
    assert.notEqual(res.body.data.qrToken, fx.table.qrToken);
  });

  test('başka restoranın masası 404 döner ve değişmez', async () => {
    const fxA = await createFixture();
    const fxB = await createFixture();
    const tokenA = await tokenFor(fxA.restaurant);

    const res = await call('POST', `/admin/tables/${fxB.table._id}/rotate-qr`, { token: tokenA });
    assert.equal(res.status, 404);
    const fresh = await Table.findById(fxB.table._id);
    assert.equal(fresh.qrToken, fxB.table.qrToken);
  });
});
