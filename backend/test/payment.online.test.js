import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { appError, clearDb, connectTestDb, createFixture, disconnectTestDb, placeOrder } from './helpers/db.js';
import { Payment, Table, TableSession } from '../src/models/index.js';
import { completeIyzicoCallback, initializeOnlinePayment } from '../src/services/payment.service.js';

const BUYER = { name: 'Ayşe', surname: 'Yılmaz', email: 'ayse@example.com', phone: '05321234567' };

before(connectTestDb);
after(disconnectTestDb);
beforeEach(clearDb);

describe('Tek bekleyen online ödeme', () => {
  test('aynı oturumda ikinci online ödeme 409 ONLINE_PAYMENT_IN_PROGRESS alır', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx, 2);

    const first = await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER, amount: 5000 });
    assert.equal(first.mode, 'mock');
    assert.equal(first.amount, 5000);

    await assert.rejects(
      initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER, amount: 5000 }),
      appError('ONLINE_PAYMENT_IN_PROGRESS', 409)
    );
    assert.equal(await Payment.countDocuments({ status: 'pending' }), 1);

    const session = await TableSession.findOne({ table: fx.table._id });
    assert.equal(session.status, 'payment_pending');
    assert.equal((await Table.findById(fx.table._id)).status, 'awaiting_payment');
  });

  test('eşzamanlı iki başlatmada yalnız biri geçer (kısmi tekil indeks)', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);

    const results = await Promise.allSettled([
      initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER }),
      initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER }),
      initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER }),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.equal(ok.length, 1);
    for (const r of rejected) assert.equal(r.reason.code, 'ONLINE_PAYMENT_IN_PROGRESS');
    assert.equal(await Payment.countDocuments({ status: 'pending', method: 'online_card' }), 1);
  });

  test('30 dk geçen bekleyen ödeme expired olur, yenisi başlatılabilir', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);

    const first = await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER });
    // 30 dakika geçmiş gibi
    await Payment.updateOne({ _id: first.paymentId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });

    const second = await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER });
    assert.notEqual(String(second.paymentId), String(first.paymentId));

    const old = await Payment.findById(first.paymentId);
    assert.equal(old.status, 'expired');
    assert.equal(old.iyzico.errorCode, 'EXPIRED');
    assert.equal(await Payment.countDocuments({ status: 'pending' }), 1);

    // Yeni ödeme oturumu yine "ödeme bekliyor" durumunda tutar
    const session = await TableSession.findOne({ table: fx.table._id });
    assert.equal(session.status, 'payment_pending');
  });

  test('başarılı callback ödemeyi success yapar ve oturumu öder; ikinci callback idempotent', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);

    const init = await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER, tipAmount: 500 });
    const res = await completeIyzicoCallback({ token: init.token });
    assert.equal(res.status, 'success');
    assert.equal(res.payment.status, 'success');
    assert.equal(res.payment.iyzico.paymentTransactionIds.length, 1);

    const session = await TableSession.findOne({ table: fx.table._id });
    assert.equal(session.paidAmount, 10000); // bahşiş borca sayılmaz
    assert.equal(session.status, 'paid');

    const again = await completeIyzicoCallback({ token: init.token });
    assert.equal(again.status, 'success');
    assert.equal(await Payment.countDocuments({ status: 'success' }), 1);
  });

  test('başarısız callback kilidi bırakır, oturum/masa durumu geri alınır', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);

    const init = await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER });
    const res = await completeIyzicoCallback({ token: init.token, mockStatus: 'failure' });
    assert.equal(res.status, 'failed');

    const session = await TableSession.findOne({ table: fx.table._id });
    assert.equal(session.status, 'open');
    assert.equal((await Table.findById(fx.table._id)).status, 'occupied');

    // Yeni ödeme başlatılabilir
    await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER });
  });
});
