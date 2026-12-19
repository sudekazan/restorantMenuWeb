import { after, afterEach, before, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { appError, clearDb, connectTestDb, createFixture, disconnectTestDb, placeOrder } from './helpers/db.js';
import { Payment } from '../src/models/index.js';
import { iyzicoClient } from '../src/config/iyzico.js';
import { initializeOnlinePayment, recordManualPayment } from '../src/services/payment.service.js';
import { iyzicoInitSchema, manualPaymentSchema } from '../src/validators/order.validators.js';

const BUYER = { name: 'Şükrü', surname: "O'Neil-Çağlar", email: 'Sukru@Example.com', phone: '0532 123 45 67' };

before(connectTestDb);
after(disconnectTestDb);
beforeEach(clearDb);
afterEach(() => mock.restoreAll());

/** Doğrulama hatalarının mesajlarını alan yoluyla döner. */
function issues(body) {
  const r = iyzicoInitSchema.safeParse(body);
  assert.equal(r.success, false);
  return Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message]));
}

describe('Online ödeme alıcı bilgisi (doğrulama)', () => {
  test('buyer yoksa Türkçe hata', () => {
    assert.deepEqual(issues({}), { buyer: 'Kartla ödeme için ad, soyad, e-posta ve telefon zorunludur.' });
  });

  test('eksik ve boş alanlar Türkçe hata verir', () => {
    const m = issues({ buyer: { name: '  ', email: 'a@b.co' } });
    assert.equal(m['buyer.name'], 'Ad zorunludur.');
    assert.equal(m['buyer.surname'], 'Soyad zorunludur.');
    assert.equal(m['buyer.phone'], 'Telefon zorunludur.');
    assert.equal(m['buyer.email'], undefined);
  });

  test('geçersiz e-posta, telefon ve ad reddedilir', () => {
    const m = issues({ buyer: { ...BUYER, name: 'Ali1', email: 'ali@', phone: '0212 123 45 67' } });
    assert.equal(m['buyer.name'], 'Ad yalnızca harf, boşluk, kesme ve tire içerebilir.');
    assert.equal(m['buyer.email'], 'Geçerli bir e-posta adresi girin.');
    assert.match(m['buyer.phone'], /cep numarası/);
    assert.match(issues({ buyer: { ...BUYER, phone: '0532 123 45' } })['buyer.phone'], /cep numarası/);
  });

  test('farklı telefon yazımları +905XXXXXXXXX biçimine çevrilir', () => {
    for (const phone of ['0532 123 45 67', '5321234567', '+90 532 123 45 67', '90 (532) 123-45-67', '05321234567']) {
      const r = iyzicoInitSchema.parse({ buyer: { ...BUYER, phone } });
      assert.equal(r.buyer.phone, '+905321234567', phone);
    }
    const r = iyzicoInitSchema.parse({ buyer: { ...BUYER, name: '  Şule  ' } });
    assert.equal(r.buyer.name, 'Şule');
    assert.equal(r.buyer.email, 'sukru@example.com');
  });

  test('nakit/POS doğrulaması buyer istemez', () => {
    assert.equal(manualPaymentSchema.safeParse({ method: 'cash' }).success, true);
    assert.equal(manualPaymentSchema.safeParse({ method: 'pos_card', amount: 1000 }).success, true);
  });

  test('zod varsayılan mesajları Türkçe', () => {
    const r = z.string().safeParse(42);
    assert.match(r.error.issues[0].message, /Geçersiz değer/);
    const k = iyzicoInitSchema.safeParse({ amount: 'x', buyer: BUYER });
    assert.match(k.error.issues[0].message, /beklenen number/);
  });
});

describe('Online ödeme alıcı bilgisi (servis)', () => {
  test('buyer olmadan ya da eksik buyer ile 400 INVALID_BUYER, ödeme kaydı açılmaz', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);

    await assert.rejects(initializeOnlinePayment({ qrToken: fx.table.qrToken }), appError('INVALID_BUYER', 400));
    await assert.rejects(
      initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: { ...BUYER, phone: undefined } }),
      (err) => err.statusCode === 400 && err.message === 'Telefon zorunludur.'
    );
    await assert.rejects(
      initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: { ...BUYER, email: 'yok' } }),
      (err) => err.statusCode === 400 && err.message === 'Geçerli bir e-posta adresi girin.'
    );
    assert.equal(await Payment.countDocuments({}), 0);
  });

  test("iyzico'ya giden alıcıda sahte değer yok, telefon normalleşmiş", async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);
    const spy = mock.method(iyzicoClient, 'initializeCheckoutForm');

    const init = await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: { ...BUYER, phone: '+90 532 123 45 67' } });
    assert.equal(init.mode, 'mock');
    assert.equal(spy.mock.callCount(), 1);
    const { buyer, shippingAddress, billingAddress } = spy.mock.calls[0].arguments[0].requestPayload;
    assert.equal(buyer.name, 'Şükrü');
    assert.equal(buyer.surname, "O'Neil-Çağlar");
    assert.equal(buyer.email, 'sukru@example.com');
    assert.equal(buyer.gsmNumber, '+905321234567');
    assert.equal(shippingAddress.contactName, "Şükrü O'Neil-Çağlar");
    assert.equal(billingAddress.contactName, "Şükrü O'Neil-Çağlar");
    const all = JSON.stringify(buyer);
    for (const fake of ['Misafir', '+905555555555', 'misafir@qrmenu.local']) assert.equal(all.includes(fake), false, fake);
    assert.notEqual(buyer.surname, `Masa ${fx.table.number}`);
  });

  test('nakit ödeme servisi buyer istemez', async () => {
    const fx = await createFixture({ price: 10000 });
    const { session } = await placeOrder(fx);
    const r = await recordManualPayment({ restaurantId: fx.restaurant._id, sessionId: session._id, method: 'cash' });
    assert.equal(r.payment.amount, 10000);
    assert.equal(r.session.status, 'paid');
  });

  test('alıcı bilgisi ödeme kaydına yazılmaz', async () => {
    const fx = await createFixture({ price: 10000 });
    await placeOrder(fx);
    const init = await initializeOnlinePayment({ qrToken: fx.table.qrToken, buyer: BUYER });
    const raw = JSON.stringify(await Payment.findById(init.paymentId).lean());
    assert.equal(raw.includes('sukru@example.com'), false);
    assert.equal(raw.includes('5321234567'), false);
  });
});
