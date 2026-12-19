import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { appError, clearDb, connectTestDb, createFixture, disconnectTestDb, placeOrder } from './helpers/db.js';
import { Payment, Table, TableSession } from '../src/models/index.js';
import {
  cancelOnlinePayment,
  completeIyzicoCallback,
  initializeOnlinePayment,
} from '../src/services/payment.service.js';

const BUYER = { name: 'Ayşe', surname: 'Yılmaz', email: 'ayse@example.com', phone: '05321234567' };

before(connectTestDb);
after(disconnectTestDb);
beforeEach(clearDb);

describe('Müşterinin bekleyen online ödemeyi iptali', () => {
  test('iptal anahtarıyla iptal edilir, kilit kalkar, oturum ve masa durumu geri alınır', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);
    const init = await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER });
    assert.match(init.cancelKey, /^[a-f\d]{48}$/);
    assert.ok(init.expiresAt);

    // Anahtar düz metin olarak saklanmaz
    const stored = await Payment.findById(init.paymentId).select('+cancelKeyHash').lean();
    assert.ok(stored.cancelKeyHash);
    assert.notEqual(stored.cancelKeyHash, init.cancelKey);

    const res = await cancelOnlinePayment({
      qrToken: fx.table.qrToken,
      paymentId: init.paymentId,
      cancelKey: init.cancelKey,
    });
    assert.equal(res.status, 'cancelled');

    const p = await Payment.findById(init.paymentId);
    assert.equal(p.status, 'cancelled');
    assert.ok(p.cancelledAt);
    assert.equal(p.iyzico.errorCode, 'CANCELLED_BY_CUSTOMER');
    assert.equal((await TableSession.findOne({ table: fx.table._id })).status, 'open');
    assert.equal((await Table.findById(fx.table._id)).status, 'occupied');

    // 30 dk beklemeden yeni ödeme başlatılabilir
    const second = await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER });
    assert.notEqual(String(second.paymentId), String(init.paymentId));
  });

  test('yanlış anahtarla iptal 403 CANCEL_FORBIDDEN alır, ödeme bekler', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);
    const init = await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER });

    await assert.rejects(
      cancelOnlinePayment({ qrToken: fx.table.qrToken, paymentId: init.paymentId, cancelKey: 'a'.repeat(48) }),
      appError('CANCEL_FORBIDDEN', 403)
    );
    assert.equal((await Payment.findById(init.paymentId)).status, 'pending');
  });

  test('başka masanın QR koduyla iptal edilemez', async () => {
    const fx = await createFixture({ price: 10000 });
    const other = await createFixture();
    await placeOrder(fx);
    const init = await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER });

    await assert.rejects(
      cancelOnlinePayment({ qrToken: other.table.qrToken, paymentId: init.paymentId, cancelKey: init.cancelKey }),
      appError('PAYMENT_NOT_FOUND', 404)
    );
    assert.equal((await Payment.findById(init.paymentId)).status, 'pending');
  });

  test('sonuçlanmış ödeme iptal edilmez, durumu döner', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);
    const init = await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER });
    await completeIyzicoCallback({ token: init.token });

    const res = await cancelOnlinePayment({
      qrToken: fx.table.qrToken,
      paymentId: init.paymentId,
      cancelKey: init.cancelKey,
    });
    assert.equal(res.status, 'success');
    assert.equal((await Payment.findById(init.paymentId)).status, 'success');
    assert.equal((await TableSession.findOne({ table: fx.table._id })).paidAmount, 10000);
  });

  test('iptalden sonra başarılı dönüş gelirse ödeme yine işlenir (para kaybolmaz)', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);
    const init = await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER });
    await cancelOnlinePayment({ qrToken: fx.table.qrToken, paymentId: init.paymentId, cancelKey: init.cancelKey });

    const res = await completeIyzicoCallback({ token: init.token });
    assert.equal(res.status, 'success');
    assert.equal((await TableSession.findOne({ table: fx.table._id })).paidAmount, 10000);
  });
});
