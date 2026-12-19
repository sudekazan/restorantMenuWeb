import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearDb, connectTestDb, createFixture, disconnectTestDb, placeOrder } from './helpers/db.js';
import app from '../src/app.js';
import { Payment, TableSession, User } from '../src/models/index.js';
import { signToken } from '../src/utils/jwt.js';
import { listPaymentsNeedingAttention } from '../src/services/payment.service.js';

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
async function userFor(restaurant, role = 'admin') {
  userSeq += 1;
  const user = await User.create({
    restaurant: restaurant._id,
    name: `Test ${role}`,
    email: `attention-${role}-${userSeq}@example.com`,
    password: 'test-sifre-123',
    role,
  });
  return { user, token: signToken(user) };
}

async function post(path, { token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body ?? {}),
  });
  return { status: res.status, body: await res.json() };
}

const resolvePath = (id) => `/admin/payments/${id}/attention/resolve`;
const NOTE = 'iyzico panelinden kontrol edildi, iade tamam.';

/** Yarım kalan iade (refund_failed) durumunda bir online ödemeyi doğrudan kurar. */
async function failedRefundPayment(fx, overrides = {}) {
  await placeOrder(fx);
  const session = await TableSession.findOne({ table: fx.table._id });
  return Payment.create({
    restaurant: fx.restaurant._id,
    table: fx.table._id,
    session: session._id,
    amount: 10000,
    tipAmount: 500,
    method: 'online_card',
    status: 'refund_failed',
    paidAt: new Date(),
    refundedAmount: 6000,
    refundedTipAmount: 300,
    refundStartedAt: new Date(),
    refunds: [
      { paymentTransactionId: 'tx_a', amount: 6300, priceAmount: 6300, status: 'success', at: new Date() },
      { paymentTransactionId: 'tx_b', amount: 4200, priceAmount: 4200, status: 'failed', errorCode: 'X', at: new Date() },
    ],
    iyzico: { conversationId: `pay_att_${session._id}`, paymentId: 'iyz_1', paymentTransactionIds: ['tx_a', 'tx_b'] },
    ...overrides,
  });
}

const MONEY_FIELDS = ['status', 'amount', 'tipAmount', 'refundedAmount', 'refundedTipAmount', 'refundStuck', 'overpaid', 'overpaidAmount'];
const money = (p) => Object.fromEntries(MONEY_FIELDS.map((k) => [k, p[k]]));

describe('Kontrol gerektiren ödemeyi çözüldü olarak işaretleme', () => {
  test('not zorunlu; boş ya da kısa not reddedilir', async () => {
    const fx = await createFixture();
    const payment = await failedRefundPayment(fx);
    const { token } = await userFor(fx.restaurant);

    for (const body of [{}, { note: '' }, { note: '   abc  ' }, { note: 'x'.repeat(501) }]) {
      const res = await post(resolvePath(payment._id), { token, body });
      assert.equal(res.status, 422, JSON.stringify(body));
      assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    }
    const fresh = await Payment.findById(payment._id).lean();
    assert.equal(fresh.attentionResolved?.at, undefined);
  });

  test('işaretlenen ödeme listeden çıkar; para alanları değişmez; kim, ne zaman ve not kaydedilir', async () => {
    const fx = await createFixture();
    const payment = await failedRefundPayment(fx);
    const { user, token } = await userFor(fx.restaurant, 'manager');
    const before = money(payment.toObject());

    assert.equal((await listPaymentsNeedingAttention(fx.restaurant._id)).length, 1);

    const t0 = Date.now();
    const res = await post(resolvePath(payment._id), { token, body: { note: `  ${NOTE}  ` } });
    assert.equal(res.status, 200);

    const fresh = await Payment.findById(payment._id).lean();
    assert.deepEqual(money(fresh), before);
    assert.equal(fresh.refunds.length, 2);
    assert.equal(String(fresh.attentionResolved.by), String(user._id));
    assert.equal(fresh.attentionResolved.note, NOTE);
    assert.equal(fresh.attentionResolved.status, 'refund_failed');
    assert.ok(fresh.attentionResolved.at.getTime() >= t0 - 1000);

    assert.equal((await listPaymentsNeedingAttention(fx.restaurant._id)).length, 0);
  });

  test('takılı iade ve fazla ödeme de işaretlenebilir', async () => {
    const fx = await createFixture();
    const stuck = await failedRefundPayment(fx, { status: 'refunding', refundStuck: true, refundStuckAt: new Date(), refunds: [], refundedAmount: 0, refundedTipAmount: 0 });
    const fx2 = await createFixture();
    const over = await failedRefundPayment(fx2, { status: 'success', overpaid: true, overpaidAmount: 10500, refunds: [], refundedAmount: 0, refundedTipAmount: 0 });
    const { token } = await userFor(fx.restaurant);
    const { token: token2 } = await userFor(fx2.restaurant);

    assert.equal((await post(resolvePath(stuck._id), { token, body: { note: NOTE } })).status, 200);
    assert.equal((await post(resolvePath(over._id), { token: token2, body: { note: NOTE } })).status, 200);
    const s = await Payment.findById(stuck._id).lean();
    assert.equal(s.status, 'refunding');
    assert.equal(s.refundStuck, true);
    assert.equal((await listPaymentsNeedingAttention(fx.restaurant._id)).length, 0);
    assert.equal((await listPaymentsNeedingAttention(fx2.restaurant._id)).length, 0);
  });

  test('ikinci kez işaretleme 409; uyarı gerektirmeyen ödeme 409', async () => {
    const fx = await createFixture();
    const payment = await failedRefundPayment(fx);
    const { token } = await userFor(fx.restaurant);

    assert.equal((await post(resolvePath(payment._id), { token, body: { note: NOTE } })).status, 200);
    const again = await post(resolvePath(payment._id), { token, body: { note: NOTE } });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'ATTENTION_ALREADY_RESOLVED');

    const fx2 = await createFixture();
    const normal = await failedRefundPayment(fx2, { status: 'success', refunds: [], refundedAmount: 0, refundedTipAmount: 0 });
    const { token: token2 } = await userFor(fx2.restaurant);
    const res = await post(resolvePath(normal._id), { token: token2, body: { note: NOTE } });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'ATTENTION_NOT_NEEDED');
  });

  test('başka restoranın ödemesi 404', async () => {
    const fxA = await createFixture();
    const fxB = await createFixture();
    const paymentB = await failedRefundPayment(fxB);
    const { token } = await userFor(fxA.restaurant);

    const res = await post(resolvePath(paymentB._id), { token, body: { note: NOTE } });
    assert.equal(res.status, 404);
    const fresh = await Payment.findById(paymentB._id).lean();
    assert.equal(fresh.attentionResolved?.at, undefined);
    assert.equal((await listPaymentsNeedingAttention(fxB.restaurant._id)).length, 1);
  });

  test('waiter, kitchen ve cashier rolleri 403 alır', async () => {
    const fx = await createFixture();
    const payment = await failedRefundPayment(fx);
    for (const role of ['waiter', 'kitchen', 'cashier']) {
      const { token } = await userFor(fx.restaurant, role);
      const res = await post(resolvePath(payment._id), { token, body: { note: NOTE } });
      assert.equal(res.status, 403, role);
    }
    assert.equal((await listPaymentsNeedingAttention(fx.restaurant._id)).length, 1);
  });
});
