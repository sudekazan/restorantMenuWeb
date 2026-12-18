import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { appError, clearDb, connectTestDb, createFixture, disconnectTestDb, placeOrder } from './helpers/db.js';
import { Payment, TableSession } from '../src/models/index.js';
import { recordManualPayment } from '../src/services/payment.service.js';

before(connectTestDb);
after(disconnectTestDb);
beforeEach(clearDb);

describe('Nakit / POS kaydı', () => {
  test('kalanı aşan tutar AMOUNT_EXCEEDS ile reddedilir', async () => {
    const fx = await createFixture({ price: 10000 });
    const { session } = await placeOrder(fx);

    await assert.rejects(
      recordManualPayment({ restaurantId: fx.restaurant._id, sessionId: session._id, method: 'cash', amount: 10001 }),
      appError('AMOUNT_EXCEEDS', 400)
    );
    assert.equal(await Payment.countDocuments(), 0);
  });

  test('kısmi ödemeden sonra yalnız kalan kadar alınabilir, tamamı ödenince NOTHING_TO_PAY', async () => {
    const fx = await createFixture({ price: 10000 });
    const { session } = await placeOrder(fx);
    const base = { restaurantId: fx.restaurant._id, sessionId: session._id };

    const r1 = await recordManualPayment({ ...base, method: 'cash', amount: 3000 });
    assert.equal(r1.session.remainingAmount, 7000);
    await assert.rejects(recordManualPayment({ ...base, method: 'pos_card', amount: 7001 }), appError('AMOUNT_EXCEEDS'));

    const r2 = await recordManualPayment({ ...base, method: 'pos_card' }); // tutar yok -> kalanın tamamı
    assert.equal(r2.payment.amount, 7000);
    assert.equal(r2.session.status, 'paid');

    await assert.rejects(recordManualPayment({ ...base, method: 'cash', amount: 1 }), appError('NOTHING_TO_PAY', 409));
  });

  test('paralel nakit istekleri yalnız kalan kadarını kaydeder', async () => {
    const fx = await createFixture({ price: 10000 });
    const { session } = await placeOrder(fx);
    const base = { restaurantId: fx.restaurant._id, sessionId: session._id, method: 'cash' };

    // 10.000 kuruşluk hesaba 10 x 2.500 kuruş aynı anda: yalnız 4'ü geçmeli
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => recordManualPayment({ ...base, amount: 2500 })));
    const ok = results.filter((r) => r.status === 'fulfilled');
    for (const r of results.filter((x) => x.status === 'rejected')) {
      assert.ok(['AMOUNT_EXCEEDS', 'NOTHING_TO_PAY'].includes(r.reason.code), r.reason.message);
    }

    const payments = await Payment.find({ session: session._id, status: 'success' }).lean();
    const total = payments.reduce((s, p) => s + p.amount, 0);
    assert.equal(total, 10000);
    assert.equal(ok.length, 4);

    const fresh = await TableSession.findById(session._id);
    assert.equal(fresh.paidAmount, 10000);
    assert.equal(fresh.status, 'paid');
  });

  test('paralel "kalanın tamamı" istekleri tek ödeme kaydeder', async () => {
    const fx = await createFixture({ price: 10000 });
    const { session } = await placeOrder(fx);
    const base = { restaurantId: fx.restaurant._id, sessionId: session._id, method: 'pos_card' };

    const results = await Promise.allSettled(Array.from({ length: 5 }, () => recordManualPayment(base)));
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const total = (await Payment.find({ session: session._id, status: 'success' }).lean()).reduce((s, p) => s + p.amount, 0);
    assert.equal(total, 10000);
  });
});
