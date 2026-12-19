import { after, afterEach, before, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { appError, clearDb, connectTestDb, createFixture, disconnectTestDb, placeOrder } from './helpers/db.js';
import { Payment, TableSession } from '../src/models/index.js';
import { REFUND_STUCK_AFTER_MS } from '../src/models/Payment.js';
import { recalculateSession } from '../src/services/session.service.js';
import { getSummaryReport } from '../src/services/report.service.js';
import { iyzicoClient } from '../src/config/iyzico.js';
import { AppError } from '../src/utils/AppError.js';
import {
  completeIyzicoCallback,
  initializeOnlinePayment,
  flagStuckRefunds,
  listPaymentsNeedingAttention,
  recordManualPayment,
  refundPayment,
} from '../src/services/payment.service.js';

const BUYER = { name: 'Ayşe', surname: 'Yılmaz', email: 'ayse@example.com', phone: '05321234567' };

before(connectTestDb);
after(disconnectTestDb);
beforeEach(clearDb);
afterEach(() => mock.restoreAll());

/** Sahte modda tam akışla alınmış başarılı online ödeme. */
async function paidOnline(fx) {
  const init = await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER });
  const { payment } = await completeIyzicoCallback({ token: init.token });
  return payment;
}

/**
 * İki kırılımlı (paymentTransactionId) başarılı online ödemeyi doğrudan kurar.
 * Varsayılan: 100 TL, bahşişsiz (60 + 40). Bahşişte kırılımlar amount + tip'e göre verilir.
 */
async function paidOnlineTwoTx(fx, session, { tipAmount = 0, prices = ['60.00', '40.00'] } = {}) {
  return Payment.create({
    restaurant: fx.restaurant._id,
    table: fx.table._id,
    session: session._id,
    amount: 10000,
    tipAmount,
    method: 'online_card',
    status: 'success',
    paidAt: new Date(),
    iyzico: {
      conversationId: `pay_test_${session._id}`,
      paymentTransactionIds: ['tx_a', 'tx_b'],
      rawResponse: {
        itemTransactions: [
          { paymentTransactionId: 'tx_a', price: prices[0], paidPrice: prices[0] },
          { paymentTransactionId: 'tx_b', price: prices[1], paidPrice: prices[1] },
        ],
      },
    },
  }).then(async (p) => {
    await TableSession.updateOne({ _id: session._id }, { $addToSet: { payments: p._id } });
    return p;
  });
}

describe('İade akışı', () => {
  test('sahte (mock) online iade başarılı biter, sonuç refunds[]\'a yazılır, oturum borcu geri gelir', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);
    const paid = await paidOnline(fx);

    const { payment, session } = await refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id });
    assert.equal(payment.status, 'refunded');
    assert.ok(payment.refundedAt);
    assert.equal(payment.refunds.length, 1);
    assert.equal(payment.refunds[0].status, 'success');
    assert.equal(payment.refunds[0].amount, 10000);
    assert.equal(payment.refunds[0].paymentTransactionId, paid.iyzico.paymentTransactionIds[0]);
    assert.equal(session.paidAmount, 0);
    assert.equal(session.status, 'open');

    // İade edilmiş ödeme tekrar iade edilemez
    await assert.rejects(
      refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id }),
      appError('INVALID_PAYMENT_STATE', 409)
    );
  });

  test('iade sırasında ödeme önce refunding olur', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);
    const paid = await paidOnline(fx);

    let statusDuringCall;
    const original = iyzicoClient.refundPaymentTransaction;
    mock.method(iyzicoClient, 'refundPaymentTransaction', async (args) => {
      statusDuringCall = (await Payment.findById(paid._id).lean()).status;
      return original(args);
    });

    await refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id });
    assert.equal(statusDuringCall, 'refunding');
    assert.equal(iyzicoClient.refundPaymentTransaction.mock.callCount(), 1);
  });

  test('aynı ödemeye eşzamanlı ikinci iade REFUND_IN_PROGRESS ile reddedilir', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);
    const paid = await paidOnline(fx);

    // İyzico çağrısını bekleterek ilk iadeyi "sürüyor" durumunda tut
    let release;
    const gate = new Promise((r) => { release = r; });
    let entered;
    const enteredP = new Promise((r) => { entered = r; });
    const original = iyzicoClient.refundPaymentTransaction;
    mock.method(iyzicoClient, 'refundPaymentTransaction', async (args) => {
      entered();
      await gate;
      return original(args);
    });

    const first = refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id });
    await enteredP;
    await assert.rejects(
      refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id }),
      appError('REFUND_IN_PROGRESS', 409)
    );
    release();
    const { payment } = await first;
    assert.equal(payment.status, 'refunded');
    assert.equal(iyzicoClient.refundPaymentTransaction.mock.callCount(), 1);
  });

  test('paralel iki iadeden yalnız biri İyzico\'ya gider', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);
    const paid = await paidOnline(fx);
    mock.method(iyzicoClient, 'refundPaymentTransaction');

    const results = await Promise.allSettled([
      refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id }),
      refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id }),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const rej = results.find((r) => r.status === 'rejected');
    assert.ok(['REFUND_IN_PROGRESS', 'INVALID_PAYMENT_STATE'].includes(rej.reason.code));
    assert.equal(iyzicoClient.refundPaymentTransaction.mock.callCount(), 1);
  });

  test('hiçbir kırılım iade edilemezse ödeme success\'e döner, hata kaydedilir, tekrar denenebilir', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);
    const paid = await paidOnline(fx);

    mock.method(iyzicoClient, 'refundPaymentTransaction', async () => {
      throw AppError.badRequest('Banka reddetti', 'IYZICO_REFUND_FAILED');
    });
    await assert.rejects(
      refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id }),
      appError('IYZICO_REFUND_FAILED')
    );
    let p = await Payment.findById(paid._id);
    assert.equal(p.status, 'success');
    assert.equal(p.refunds.length, 1);
    assert.equal(p.refunds[0].status, 'failed');
    assert.equal(p.refunds[0].errorCode, 'IYZICO_REFUND_FAILED');
    assert.equal((await TableSession.findById(paid.session)).paidAmount, 10000);

    mock.restoreAll();
    const { payment } = await refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id });
    assert.equal(payment.status, 'refunded');
    assert.equal(payment.refunds.length, 1);
    assert.equal(payment.refunds[0].status, 'success');
  });

  test('kısmi hatada refund_failed olur; tekrar denemede yalnız kalan kırılım iade edilir', async () => {
    const fx = await createFixture({ price: 10000 });
    const { session } = await placeOrder(fx);
    const paid = await paidOnlineTwoTx(fx, session);

    const calls = [];
    mock.method(iyzicoClient, 'refundPaymentTransaction', async ({ paymentTransactionId, priceTl }) => {
      calls.push({ paymentTransactionId, priceTl });
      if (paymentTransactionId === 'tx_b') throw AppError.badRequest('Zaman aşımı', 'IYZICO_UNAVAILABLE');
      return { status: 'success' };
    });

    await assert.rejects(
      refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id }),
      appError('REFUND_PARTIAL', 502)
    );
    assert.deepEqual(calls, [
      { paymentTransactionId: 'tx_a', priceTl: '60.00' },
      { paymentTransactionId: 'tx_b', priceTl: '40.00' },
    ]);
    let p = await Payment.findById(paid._id);
    assert.equal(p.status, 'refund_failed');
    const byTx = Object.fromEntries(p.refunds.map((r) => [r.paymentTransactionId, r]));
    assert.equal(byTx.tx_a.status, 'success');
    assert.equal(byTx.tx_a.amount, 6000);
    assert.equal(byTx.tx_b.status, 'failed');
    assert.equal(byTx.tx_b.errorCode, 'IYZICO_UNAVAILABLE');

    // Tekrar deneme: tx_a yeniden iade edilmemeli
    calls.length = 0;
    mock.restoreAll();
    mock.method(iyzicoClient, 'refundPaymentTransaction', async ({ paymentTransactionId, priceTl }) => {
      calls.push({ paymentTransactionId, priceTl });
      return { status: 'success' };
    });
    const { payment } = await refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id });
    assert.deepEqual(calls, [{ paymentTransactionId: 'tx_b', priceTl: '40.00' }]);
    assert.equal(payment.status, 'refunded');
    assert.equal(payment.refunds.length, 2);
    assert.ok(payment.refunds.every((r) => r.status === 'success'));
  });

  test('refund_failed ödemede yine hata olursa refund_failed kalır', async () => {
    const fx = await createFixture({ price: 10000 });
    const { session } = await placeOrder(fx);
    const paid = await paidOnlineTwoTx(fx, session);

    mock.method(iyzicoClient, 'refundPaymentTransaction', async ({ paymentTransactionId }) => {
      if (paymentTransactionId === 'tx_b') throw AppError.badRequest('Hata', 'IYZICO_REFUND_FAILED');
      return { status: 'success' };
    });
    await assert.rejects(refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id }), appError('REFUND_PARTIAL'));
    await assert.rejects(refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id }), appError('REFUND_PARTIAL'));
    const p = await Payment.findById(paid._id);
    assert.equal(p.status, 'refund_failed');
    assert.equal(iyzicoClient.refundPaymentTransaction.mock.callCount(), 3); // a, b, sonra yalnız b
  });

  test('kırılımlar tutarla eşleşmezse hiç iade yapılmaz (REFUND_TX_MISMATCH), durum geri alınır', async () => {
    const fx = await createFixture({ price: 10000 });
    const { session } = await placeOrder(fx);
    const paid = await paidOnlineTwoTx(fx, session);
    await Payment.updateOne({ _id: paid._id }, { $set: { 'iyzico.rawResponse.itemTransactions.1.price': '39.00' } });
    mock.method(iyzicoClient, 'refundPaymentTransaction');

    await assert.rejects(
      refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id }),
      appError('REFUND_TX_MISMATCH', 400)
    );
    assert.equal(iyzicoClient.refundPaymentTransaction.mock.callCount(), 0);
    assert.equal((await Payment.findById(paid._id)).status, 'success');
  });

  test('nakit ödeme iadesi İyzico\'ya gitmeden refunded olur', async () => {
    const fx = await createFixture({ price: 10000 });
    const { session } = await placeOrder(fx);
    const { payment: cash } = await recordManualPayment({
      restaurantId: fx.restaurant._id, sessionId: session._id, method: 'cash', amount: 4000,
    });
    mock.method(iyzicoClient, 'refundPaymentTransaction');

    const { payment, session: s } = await refundPayment({ paymentId: cash._id, restaurantId: fx.restaurant._id });
    assert.equal(payment.status, 'refunded');
    assert.equal(iyzicoClient.refundPaymentTransaction.mock.callCount(), 0);
    assert.equal(s.paidAmount, 0);
  });

  test('başka restoranın ödemesi iade edilemez', async () => {
    const fx = await createFixture({ price: 10000 });
    const other = await createFixture();
    await placeOrder(fx);
    const paid = await paidOnline(fx);

    await assert.rejects(
      refundPayment({ paymentId: paid._id, restaurantId: other.restaurant._id }),
      appError('NOT_FOUND', 404)
    );
    assert.equal((await Payment.findById(paid._id)).status, 'success');
  });
});

/** tx_b'yi başarısız yapan İyzico iadesi: tx_a iade edilir, ödeme refund_failed kalır. */
function failSecondTx() {
  mock.method(iyzicoClient, 'refundPaymentTransaction', async ({ paymentTransactionId }) => {
    if (paymentTransactionId === 'tx_b') throw AppError.badRequest('Zaman aşımı', 'IYZICO_UNAVAILABLE');
    return { status: 'success' };
  });
}

describe('Yarım kalan iadenin ödenen toplama sayılması', () => {
  test('refund_failed ödemede iade edilen kırılım düşülür, kalan ödenen toplama sayılır', async () => {
    const fx = await createFixture({ price: 10000 });
    const { session } = await placeOrder(fx);
    const paid = await paidOnlineTwoTx(fx, session);
    await recalculateSession(session._id);
    failSecondTx();

    await assert.rejects(refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id }), appError('REFUND_PARTIAL'));
    const p = await Payment.findById(paid._id);
    assert.equal(p.status, 'refund_failed');
    assert.equal(p.refundedAmount, 6000);
    assert.equal(p.refunds.find((r) => r.paymentTransactionId === 'tx_a').priceAmount, 6000);

    const s = await TableSession.findById(session._id);
    assert.equal(s.paidAmount, 4000);
    assert.equal(s.status, 'open');

    // Kalan kırılım da iade edilince hepsi düşülür
    mock.restoreAll();
    const { payment, session: after } = await refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id });
    assert.equal(payment.status, 'refunded');
    assert.equal(payment.refundedAmount, 10000);
    assert.equal(after.paidAmount, 0);
  });

  test('bahşişli ödemede iade edilen tutar borç ve bahşiş arasında orantılı bölünür; rapor net ciroyu gösterir', async () => {
    const fx = await createFixture({ price: 10000 });
    const { session } = await placeOrder(fx);
    // 100 TL + 10 TL bahşiş = 110 TL; kırılımlar 66 + 44
    const paid = await paidOnlineTwoTx(fx, session, { tipAmount: 1000, prices: ['66.00', '44.00'] });
    failSecondTx();

    await assert.rejects(refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id }), appError('REFUND_PARTIAL'));
    const p = await Payment.findById(paid._id);
    assert.equal(p.refundedAmount, 6000);
    assert.equal(p.refundedTipAmount, 600);
    assert.equal((await TableSession.findById(session._id)).paidAmount, 4000);

    const report = await getSummaryReport(fx.restaurant._id);
    assert.equal(report.revenue.online, 4000);
    assert.equal(report.revenue.total, 4000);
    assert.equal(report.revenue.tips, 400);
  });

  test('iade sürerken (refunding) ödeme ödenen toplamda kalır', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);
    const paid = await paidOnline(fx);

    let paidDuringRefund;
    const original = iyzicoClient.refundPaymentTransaction;
    mock.method(iyzicoClient, 'refundPaymentTransaction', async (args) => {
      paidDuringRefund = (await recalculateSession(paid.session)).paidAmount;
      return original(args);
    });
    const { session } = await refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id });
    assert.equal(paidDuringRefund, 10000);
    assert.equal(session.paidAmount, 0);
  });
});

describe('Takılı iade tespiti', () => {
  /** refunding durumunda, belirtilen süre önce başlamış bir ödeme kurar. */
  async function refundingSince(fx, msAgo) {
    await placeOrder(fx);
    const paid = await paidOnline(fx);
    await Payment.updateOne(
      { _id: paid._id },
      { $set: { status: 'refunding', refundStartedAt: new Date(Date.now() - msAgo) } }
    );
    return paid;
  }

  test('süresi geçen refunding ödemesi işaretlenir, bir kez loglanır ve yöneticinin listesinde görünür', async () => {
    const fx = await createFixture({ price: 10000 });
    const paid = await refundingSince(fx, REFUND_STUCK_AFTER_MS + 60_000);

    assert.equal(await flagStuckRefunds(), 1);
    const p = await Payment.findById(paid._id);
    assert.equal(p.status, 'refunding'); // otomatik yeniden deneme / durum değişikliği yok
    assert.equal(p.refundStuck, true);
    assert.ok(p.refundStuckAt);

    assert.equal(await flagStuckRefunds(), 0); // ikinci taramada tekrar işaretlenmez

    const list = await listPaymentsNeedingAttention(fx.restaurant._id);
    assert.equal(list.length, 1);
    assert.equal(String(list[0]._id), String(paid._id));
    assert.equal(list[0].table.number, 1);

    // Başka restoranın listesinde görünmez
    const other = await createFixture();
    assert.equal((await listPaymentsNeedingAttention(other.restaurant._id)).length, 0);
  });

  test('yeni başlamış iade takılı sayılmaz', async () => {
    const fx = await createFixture({ price: 10000 });
    const paid = await refundingSince(fx, 60_000);
    assert.equal(await flagStuckRefunds(), 0);
    assert.equal((await Payment.findById(paid._id)).refundStuck, false);
  });

  test('biten iade başlangıç zamanını temizler; yarım kalan ve fazla ödemeler de listede görünür', async () => {
    const fx = await createFixture({ price: 10000 });
    const { session } = await placeOrder(fx);
    const paid = await paidOnlineTwoTx(fx, session);
    failSecondTx();
    await assert.rejects(refundPayment({ paymentId: paid._id, restaurantId: fx.restaurant._id }), appError('REFUND_PARTIAL'));
    const p = await Payment.findById(paid._id);
    assert.equal(p.refundStartedAt, undefined);

    await Payment.create({
      restaurant: fx.restaurant._id, table: fx.table._id, session: session._id,
      amount: 500, method: 'online_card', status: 'success', overpaid: true, overpaidAmount: 500, paidAt: new Date(),
    });
    const list = await listPaymentsNeedingAttention(fx.restaurant._id);
    assert.deepEqual(list.map((x) => x.status).sort(), ['refund_failed', 'success']);
  });
});
