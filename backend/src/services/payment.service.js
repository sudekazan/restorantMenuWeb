import crypto from 'crypto';
import { Order, Payment, Restaurant, Table, TableSession } from '../models/index.js';
import { PENDING_PAYMENT_TTL_MS, REFUND_STUCK_AFTER_MS } from '../models/Payment.js';
import { env } from '../config/env.js';
import { iyzicoClient, kurusToTl, resolveIyzicoConfig, tlToKurus } from '../config/iyzico.js';
import { AppError } from '../utils/AppError.js';
import { iyzicoBuyerSchema } from '../validators/order.validators.js';
import { EVENTS, emitToCustomer, emitToStaff } from '../sockets/emitter.js';
import { getActiveSession, recalculateSession, resolveTableByToken } from './session.service.js';

/**
 * İyzico sepet kalemlerini (basketItems) oluşturur.
 * İyzico kuralı: basketItems[].price toplamı paidPrice/price ile kuruşu kuruşuna eşit olmalıdır.
 * Kısmi ödeme, servis ücreti veya bahşiş durumlarında kalem tutarları orantılı dağıtılır ve
 * yuvarlama farkı son kaleme eklenir.
 */
function buildIyzicoBasketItems({ orders, totalChargedKurus, subMerchantKey }) {
  const rawItems = [];
  for (const order of orders) {
    if (order.status === 'cancelled') continue;
    for (const item of order.items) {
      if (item.lineTotal > 0) {
        rawItems.push({
          id: item._id.toString(),
          name: item.quantity > 1 ? `${item.name} x${item.quantity}` : item.name,
          category1: 'Yiyecek & İçecek',
          rawKurus: item.lineTotal,
        });
      }
    }
  }

  if (rawItems.length === 0) {
    rawItems.push({
      id: 'adisyon',
      name: 'Masa Adisyon Ödemesi',
      category1: 'Restoran',
      rawKurus: totalChargedKurus,
    });
  }

  const rawSum = rawItems.reduce((sum, i) => sum + i.rawKurus, 0) || totalChargedKurus;
  let allocated = 0;

  return rawItems.map((item, idx) => {
    const isLast = idx === rawItems.length - 1;
    let itemKurus = isLast
      ? totalChargedKurus - allocated
      : Math.max(1, Math.round((item.rawKurus / rawSum) * totalChargedKurus));

    // Son kaleme en az 1 kuruş kalmasını garanti et
    const maxAllowed = totalChargedKurus - allocated - (rawItems.length - 1 - idx);
    if (!isLast && itemKurus > maxAllowed) itemKurus = Math.max(1, maxAllowed);
    allocated += itemKurus;

    const priceTl = kurusToTl(itemKurus);
    return {
      id: item.id,
      name: item.name.slice(0, 80),
      category1: item.category1,
      itemType: 'PHYSICAL',
      price: priceTl,
      ...(subMerchantKey && { subMerchantKey, subMerchantPrice: priceTl }),
    };
  });
}

/* ================= Yardımcılar ================= */

// İyzico sonucu bu durumlardaki bir online ödemeye işlenebilir. Süresi dolmuş/iptal edilmiş bir ödeme
// için sonradan "başarılı" dönüş gelirse para çekilmiştir; kaydı kaybetmemek için yine işlenir.
const ONLINE_SETTLEABLE_STATES = ['pending', 'expired', 'cancelled'];
const REFUNDABLE_STATES = ['success', 'refund_failed'];
const PAYABLE_SESSION_STATES = ['open', 'payment_pending'];

function logPayment(level, message, data) {
  console[level](`[payment] ${message}`, data ?? '');
}

function isDuplicateKeyError(err) {
  return err?.code === 11000 || err?.cause?.code === 11000;
}

const hashCancelKey = (key) => crypto.createHash('sha256').update(String(key)).digest('hex');

function cancelKeyMatches(storedHash, key) {
  if (!storedHash || !key) return false;
  const a = Buffer.from(storedHash, 'hex');
  const b = Buffer.from(hashCancelKey(key), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Ödeme başlatılırken bu ödeme yüzünden değişen oturum/masa durumunu geri alır.
 * Oturumda başka bekleyen online ödeme varsa dokunmaz. Koşullu güncelleme: durum bu arada
 * başka bir sebeple değiştiyse (ör. hesap ödendi) bir şey yapmaz.
 */
async function releaseSessionStateIfIdle(payment) {
  if (!payment.changedSessionStatus && !payment.changedTableStatus) return;

  const otherPending = await Payment.exists({
    session: payment.session,
    method: 'online_card',
    status: 'pending',
    _id: { $ne: payment._id },
  });
  if (otherPending) return;

  let changed = false;
  if (payment.changedSessionStatus) {
    const r = await TableSession.updateOne(
      { _id: payment.session, status: 'payment_pending' },
      { $set: { status: 'open' } }
    );
    changed = changed || r.modifiedCount > 0;
  }
  if (payment.changedTableStatus) {
    const r = await Table.updateOne({ _id: payment.table, status: 'awaiting_payment' }, { $set: { status: 'occupied' } });
    if (r.modifiedCount > 0) {
      changed = true;
      emitToStaff(payment.restaurant, EVENTS.TABLE_UPDATED, { tableId: payment.table, status: 'occupied' });
    }
  }
  // Oturum güncellemesini ekranlara yaymak için (tutarları da yeniden hesaplar)
  if (changed) await recalculateSession(payment.session);
}

/**
 * Tembel temizlik: oturumdaki süresi dolmuş bekleyen online ödemeleri 'expired' yapar,
 * kilidi bırakır ve değiştirdikleri oturum/masa durumunu geri alır. Kaç kayıt kapandığını döner.
 */
async function expireStalePendingPayments(sessionId) {
  const now = new Date();
  const stale = await Payment.find({
    session: sessionId,
    method: 'online_card',
    status: 'pending',
    $or: [
      { expiresAt: { $lte: now } },
      { expiresAt: { $exists: false }, createdAt: { $lte: new Date(now.getTime() - PENDING_PAYMENT_TTL_MS) } },
    ],
  })
    .select('_id session table restaurant changedSessionStatus changedTableStatus')
    .lean();

  let expired = 0;
  for (const p of stale) {
    const r = await Payment.updateOne(
      { _id: p._id, status: 'pending' },
      {
        $set: {
          status: 'expired',
          'iyzico.errorCode': 'EXPIRED',
          'iyzico.errorMessage': 'Ödeme süresi doldu.',
        },
      }
    );
    if (r.modifiedCount > 0) {
      expired += 1;
      logPayment('info', 'Süresi dolan bekleyen ödeme kapatıldı', { paymentId: String(p._id) });
      await releaseSessionStateIfIdle(p);
    }
  }
  return expired;
}

/**
 * İyzico sonucunun bu ödemeye ait olduğunu ve tutarın doğru olduğunu denetler.
 * Uyuşmazlıkların listesini döner (boşsa sorun yok).
 */
function findIyzicoMismatches(result, payment) {
  const problems = [];
  const expectedKurus = payment.amount + (payment.tipAmount || 0);
  const priceKurus = result.price != null ? tlToKurus(result.price) : NaN;
  const paidKurus = result.paidPrice != null ? tlToKurus(result.paidPrice) : NaN;

  if (priceKurus !== expectedKurus) {
    problems.push(`price ${result.price} != beklenen ${kurusToTl(expectedKurus)}`);
  }
  // paidPrice taksit farkı nedeniyle price'tan büyük olabilir, küçük olamaz
  if (!(paidKurus >= priceKurus)) problems.push(`paidPrice ${result.paidPrice} < price ${result.price}`);

  const expectedConv = payment.iyzico?.conversationId;
  if (!result.conversationId || String(result.conversationId) !== expectedConv) {
    problems.push(`conversationId ${result.conversationId} != ${expectedConv}`);
  }

  const expectedCurrency = String(payment.currency || 'TRY').toUpperCase();
  if (String(result.currency || '').toUpperCase() !== expectedCurrency) {
    problems.push(`currency ${result.currency} != ${expectedCurrency}`);
  }

  // Gerçek İyzico yanıtında basketId oturum ID'sidir; varsa o da tutmalı
  if (result.basketId != null && String(result.basketId) !== String(payment.session)) {
    problems.push(`basketId ${result.basketId} != ${payment.session}`);
  }
  return problems;
}

/**
 * 1) Kasada alınan nakit / fiziksel POS ödemesini kaydeder.
 * Kalan tutar oturumdaki paidAmount üzerinden koşullu $inc ile atomik olarak ayrılır:
 * iki kasiyer aynı anda kalanı kaydederse yalnızca biri geçer, toplam borcu aşmaz.
 */
export async function recordManualPayment({ restaurantId, sessionId, method, amount, tipAmount = 0, userId }) {
  const session = await TableSession.findOne({ _id: sessionId, restaurant: restaurantId });
  if (!session) throw AppError.notFound('Oturum bulunamadı.');
  if (!PAYABLE_SESSION_STATES.includes(session.status)) {
    throw AppError.conflict('Bu oturum için alınacak ödeme yok.', 'NOTHING_TO_PAY');
  }

  const remaining = session.remainingAmount;
  if (remaining <= 0) throw AppError.conflict('Hesap zaten ödenmiş.', 'NOTHING_TO_PAY');

  const payAmount = amount ?? remaining;
  const exceedsError = (rem) =>
    AppError.badRequest(
      `Ödeme tutarı kalan tutardan (${(rem / 100).toFixed(2)} TL) fazla olamaz.`,
      'AMOUNT_EXCEEDS'
    );
  if (payAmount > remaining) throw exceedsError(remaining);

  // Atomik ayırma: yalnızca kalan hâlâ payAmount'a yetiyorsa paidAmount artırılır
  const reserved = await TableSession.findOneAndUpdate(
    {
      _id: session._id,
      restaurant: restaurantId,
      status: { $in: PAYABLE_SESSION_STATES },
      $expr: { $gte: [{ $subtract: ['$totalAmount', '$paidAmount'] }, payAmount] },
    },
    { $inc: { paidAmount: payAmount } },
    { returnDocument: 'after' }
  );
  if (!reserved) {
    const fresh = await TableSession.findById(session._id);
    if (!fresh || !PAYABLE_SESSION_STATES.includes(fresh.status) || fresh.remainingAmount <= 0) {
      throw AppError.conflict('Hesap bu arada ödenmiş.', 'NOTHING_TO_PAY');
    }
    throw exceedsError(fresh.remainingAmount);
  }

  let payment;
  try {
    payment = await Payment.create({
      restaurant: restaurantId,
      table: session.table,
      session: session._id,
      orders: session.orders,
      amount: payAmount,
      tipAmount,
      method,
      status: 'success',
      receivedBy: userId,
      paidAt: new Date(),
    });
  } catch (err) {
    // Ayrılan tutarı gerçek ödemelerden yeniden hesaplayarak bırak
    await recalculateSession(session._id).catch(() => {});
    throw err;
  }

  await TableSession.updateOne({ _id: session._id }, { $addToSet: { payments: payment._id } });
  const updated = await recalculateSession(session._id);

  const payload = {
    paymentId: payment._id,
    sessionId: session._id,
    tableId: session.table,
    method,
    amount: payAmount,
    tipAmount,
  };
  emitToStaff(restaurantId, EVENTS.PAYMENT_RECEIVED, payload);
  emitToCustomer({ tableId: session.table, sessionKey: session.sessionKey }, EVENTS.PAYMENT_RECEIVED, payload);

  return { payment, session: updated };
}

/**
 * 2) Müşteri ekranından İyzico Checkout Form başlatır.
 * Oturum başına tek bekleyen online ödeme olabilir (Payment'taki kısmi tekil indeks kilidi).
 */
export async function initializeOnlinePayment({ qrToken, amount, tipAmount = 0, buyer, clientIp = '127.0.0.1' }) {
  // Servis doğrudan çağrılsa da alıcı bilgisi zorunlu; iyzico'ya sahte değer gitmez
  const buyerCheck = iyzicoBuyerSchema.safeParse(buyer);
  if (!buyerCheck.success) {
    throw AppError.badRequest(buyerCheck.error.issues[0].message, 'INVALID_BUYER');
  }
  const validBuyer = buyerCheck.data;

  const { table } = await resolveTableByToken(qrToken);
  const restaurant = await Restaurant.findById(table.restaurant).select(
    '+iyzico.apiKey +iyzico.secretKey +iyzico.subMerchantKey'
  );

  if (!restaurant.settings?.allowOnlinePayment) {
    throw AppError.forbidden('Bu restoranda online ödeme kapalıdır.', 'ONLINE_PAYMENT_DISABLED');
  }

  let session = await getActiveSession(table._id);
  // Tembel temizlik: süresi dolan bekleyen ödemeler kilidi tutmasın (oturum durumu değişmiş olabilir)
  if (session && (await expireStalePendingPayments(session._id)) > 0) {
    session = await getActiveSession(table._id);
  }
  if (!session || session.remainingAmount <= 0) {
    throw AppError.conflict('Masada ödenecek açık hesap bulunmuyor.', 'NOTHING_TO_PAY');
  }

  const inProgressError = () =>
    AppError.conflict(
      'Bu masada şu anda devam eden bir online ödeme var. Tamamlanmasını bekleyin ya da birkaç dakika sonra tekrar deneyin.',
      'ONLINE_PAYMENT_IN_PROGRESS'
    );
  if (await Payment.exists({ session: session._id, method: 'online_card', status: 'pending' })) {
    throw inProgressError();
  }

  const payAmount = amount ?? session.remainingAmount;
  if (payAmount > session.remainingAmount) {
    throw AppError.badRequest(
      `Ödeme tutarı kalan hesaptan (${kurusToTl(session.remainingAmount)} TL) fazla olamaz.`,
      'AMOUNT_EXCEEDS'
    );
  }

  const totalCharged = payAmount + tipAmount;
  const priceTl = kurusToTl(totalCharged);
  const iyzicoConfig = resolveIyzicoConfig(restaurant);
  const currency = restaurant.currency || 'TRY';

  const orders = await Order.find({ session: session._id, status: { $ne: 'cancelled' } }).lean();
  const basketItems = buildIyzicoBasketItems({
    orders,
    totalChargedKurus: totalCharged,
    subMerchantKey: iyzicoConfig.subMerchantKey,
  });

  const payment = new Payment({
    restaurant: restaurant._id,
    table: table._id,
    session: session._id,
    orders: session.orders,
    amount: payAmount,
    tipAmount,
    currency,
    method: 'online_card',
    status: 'pending',
    expiresAt: new Date(Date.now() + PENDING_PAYMENT_TTL_MS),
  });
  // İptal anahtarı yalnızca başlatan cihaza döner; veritabanında özeti durur
  const cancelKey = crypto.randomBytes(24).toString('hex');
  payment.cancelKeyHash = hashCancelKey(cancelKey);
  const conversationId = `pay_${payment._id.toString()}`;
  payment.iyzico = { conversationId };
  try {
    await payment.save();
  } catch (err) {
    // Aynı anda başka bir müşteri ödeme başlattı: tekil indeks ikinciyi reddeder
    if (isDuplicateKeyError(err)) throw inProgressError();
    throw err;
  }

  // Oturum/masa durumunu koşullu güncelle; bu ödeme değiştirdiyse işaretle ki başarısızlıkta geri alınsın
  const [sessRes, tableRes] = await Promise.all([
    TableSession.updateOne({ _id: session._id, status: 'open' }, { $set: { status: 'payment_pending' } }),
    Table.updateOne({ _id: table._id, status: { $ne: 'awaiting_payment' } }, { $set: { status: 'awaiting_payment' } }),
  ]);
  payment.changedSessionStatus = sessRes.modifiedCount > 0;
  payment.changedTableStatus = tableRes.modifiedCount > 0;
  if (payment.changedSessionStatus || payment.changedTableStatus) {
    await Payment.updateOne(
      { _id: payment._id },
      { $set: { changedSessionStatus: payment.changedSessionStatus, changedTableStatus: payment.changedTableStatus } }
    );
  }
  if (payment.changedTableStatus) {
    emitToStaff(restaurant._id, EVENTS.TABLE_UPDATED, { tableId: table._id, status: 'awaiting_payment' });
  }

  const callbackUrl = `${env.apiBaseUrl}/api/v1/public/payments/iyzico/callback`;
  const city = restaurant.address?.city || 'Istanbul';
  const addressLine = restaurant.address?.line || `${restaurant.name} - Masa ${table.number}`;
  const { name: buyerName, surname: buyerSurname } = validBuyer;

  const requestPayload = {
    locale: 'tr',
    conversationId,
    price: priceTl,
    paidPrice: priceTl,
    currency,
    basketId: session._id.toString(),
    paymentGroup: 'PRODUCT',
    callbackUrl,
    enabledInstallments: [1],
    buyer: {
      id: session.sessionKey.slice(0, 24),
      name: buyerName,
      surname: buyerSurname,
      gsmNumber: validBuyer.phone,
      email: validBuyer.email,
      identityNumber: '11111111110',
      registrationAddress: addressLine,
      ip: clientIp,
      city,
      country: 'Turkey',
    },
    shippingAddress: {
      contactName: `${buyerName} ${buyerSurname}`,
      city,
      country: 'Turkey',
      address: addressLine,
    },
    billingAddress: {
      contactName: `${buyerName} ${buyerSurname}`,
      city,
      country: 'Turkey',
      address: addressLine,
    },
    basketItems,
  };

  let initResult;
  try {
    initResult = await iyzicoClient.initializeCheckoutForm({
      restaurant,
      requestPayload,
      meta: { restaurantName: restaurant.name, tableLabel: table.name || `Masa ${table.number}` },
    });
  } catch (err) {
    await Payment.updateOne(
      { _id: payment._id, status: 'pending' },
      {
        $set: {
          status: 'failed',
          'iyzico.errorCode': err.code || 'INIT_ERROR',
          'iyzico.errorMessage': err.message,
        },
      }
    );
    logPayment('warn', 'Online ödeme başlatılamadı', { paymentId: String(payment._id), code: err.code });
    await releaseSessionStateIfIdle(payment);
    throw err;
  }

  // Süre İyzico token ömründen uzun olmasın
  const update = { 'iyzico.token': initResult.token };
  const tokenTtlMs = Number(initResult.tokenExpireTime) * 1000;
  if (tokenTtlMs > 0 && tokenTtlMs < PENDING_PAYMENT_TTL_MS) update.expiresAt = new Date(Date.now() + tokenTtlMs);
  await Payment.updateOne({ _id: payment._id }, { $set: update });

  return {
    paymentId: payment._id,
    cancelKey,
    expiresAt: update.expiresAt || payment.expiresAt,
    conversationId,
    token: initResult.token,
    mode: initResult.mode,
    amount: payAmount,
    tipAmount,
    totalCharged,
    checkoutFormContent: initResult.checkoutFormContent,
    paymentPageUrl: initResult.paymentPageUrl,
    tokenExpireTime: initResult.tokenExpireTime,
  };
}

/**
 * 3) İyzico Callback işleyicisi (hem POST hem GET redirect destekler, idempotent).
 */
export async function completeIyzicoCallback({ token, mockStatus }) {
  if (!token) throw AppError.badRequest('Ödeme token parametresi eksik.', 'MISSING_TOKEN');

  const payment = await Payment.findOne({ 'iyzico.token': token });
  if (!payment) throw AppError.notFound('Ödeme kaydı bulunamadı.', 'PAYMENT_NOT_FOUND');

  const table = await Table.findById(payment.table).select('qrToken number name area').lean();
  const baseReturnUrl = table ? `${env.publicMenuUrl}/${table.qrToken}` : env.publicMenuUrl;
  const successUrl = (p) => `${baseReturnUrl}?payment=success&paymentId=${p._id}`;
  const failedUrl = (p, msg) =>
    `${baseReturnUrl}?payment=failed&paymentId=${p._id}&reason=${encodeURIComponent(msg)}`;

  // Mükerrer callback koruması: daha önce sonuçlandıysa tekrar işleme
  if (!ONLINE_SETTLEABLE_STATES.includes(payment.status)) {
    if (payment.status === 'failed') {
      return {
        status: 'failed',
        payment,
        redirectUrl: failedUrl(payment, payment.iyzico?.errorMessage || 'Ödeme onaylanmadı.'),
      };
    }
    // success / refunding / refund_failed / refunded: ödeme zaten alınmış
    return { status: 'success', payment, redirectUrl: successUrl(payment) };
  }

  // Tembel temizlik (bu ödemenin süresi dolduysa o da 'expired' olur; sonucu yine işlenir)
  await expireStalePendingPayments(payment.session);

  const restaurant = await Restaurant.findById(payment.restaurant).select(
    '+iyzico.apiKey +iyzico.secretKey +iyzico.subMerchantKey'
  );

  const result = await iyzicoClient.retrieveCheckoutForm({
    restaurant,
    token,
    conversationId: payment.iyzico?.conversationId,
    mockStatus,
    expectedPayment: payment,
  });

  const isApproved = result.status === 'success' && result.paymentStatus === 'SUCCESS';
  const mismatches = isApproved ? findIyzicoMismatches(result, payment) : [];

  if (!isApproved || mismatches.length > 0) {
    let errorCode = result.errorCode || 'PAYMENT_DECLINED';
    let errorMessage = result.errorMessage || 'Ödeme banka veya İyzico tarafından onaylanmadı.';
    if (isApproved) {
      // Para çekilmiş olabilir: elle kontrol gerekir
      errorCode = 'PAYMENT_MISMATCH';
      errorMessage = 'Ödeme doğrulanamadı. Lütfen personele bilgi verin.';
      logPayment('error', 'İyzico sonucu ödeme kaydıyla uyuşmuyor, ödeme başarısız sayıldı', {
        paymentId: String(payment._id),
        mismatches,
      });
    }

    const failed = await Payment.findOneAndUpdate(
      { _id: payment._id, status: { $in: ONLINE_SETTLEABLE_STATES } },
      {
        $set: {
          status: 'failed',
          'iyzico.errorCode': errorCode,
          'iyzico.errorMessage': errorMessage,
          'iyzico.rawResponse': result,
        },
      },
      { returnDocument: 'after' }
    );
    if (!failed) {
      // Eşzamanlı başka bir callback sonuçlandırdı
      const current = await Payment.findById(payment._id);
      return current?.status === 'failed' || !current
        ? { status: 'failed', payment: current || payment, redirectUrl: failedUrl(payment, errorMessage) }
        : { status: 'success', payment: current, redirectUrl: successUrl(current) };
    }

    await releaseSessionStateIfIdle(failed);
    return { status: 'failed', payment: failed, redirectUrl: failedUrl(failed, errorMessage) };
  }

  const txIds = (result.itemTransactions || [])
    .map((tx) => tx.paymentTransactionId)
    .filter(Boolean)
    .map(String);

  // Atomik durum geçişi (eşzamanlı 2 callback gelse bile yalnızca ilki işlenir)
  const updatedPayment = await Payment.findOneAndUpdate(
    { _id: payment._id, status: { $in: ONLINE_SETTLEABLE_STATES } },
    {
      $set: {
        status: 'success',
        paidAt: new Date(),
        'iyzico.paymentId': result.paymentId ? String(result.paymentId) : undefined,
        'iyzico.paymentTransactionIds': txIds,
        'iyzico.cardAssociation': result.cardAssociation,
        'iyzico.cardFamily': result.cardFamily,
        'iyzico.lastFourDigits': result.lastFourDigits,
        'iyzico.installment': result.installment || 1,
        'iyzico.rawResponse': result,
      },
      $unset: { expiresAt: 1 },
    },
    { returnDocument: 'after' }
  );

  if (!updatedPayment) {
    const current = await Payment.findById(payment._id);
    if (current?.status === 'failed') {
      return { status: 'failed', payment: current, redirectUrl: failedUrl(current, current.iyzico?.errorMessage || 'Ödeme onaylanmadı.') };
    }
    return { status: 'success', payment: current || payment, redirectUrl: successUrl(payment) };
  }

  await TableSession.updateOne({ _id: payment.session }, { $addToSet: { payments: payment._id } });
  const session = await recalculateSession(payment.session);

  // Fazla ödeme: bu ödeme gelmeden oturumda borç kalmamış (ör. aynı anda kasada da ödendi)
  const overpaidAmount = Math.min(updatedPayment.amount, Math.max(0, session.paidAmount - session.totalAmount));
  if (overpaidAmount > 0) {
    await Payment.updateOne({ _id: updatedPayment._id }, { $set: { overpaid: true, overpaidAmount } });
    updatedPayment.overpaid = true;
    updatedPayment.overpaidAmount = overpaidAmount;
    logPayment('warn', 'Fazla ödeme: oturumda borç kalmamışken online ödeme alındı, iade gerekebilir', {
      paymentId: String(updatedPayment._id),
      sessionId: String(session._id),
      overpaidAmount,
    });
  }

  const payload = {
    paymentId: updatedPayment._id,
    sessionId: session._id,
    tableId: payment.table,
    table: table ? { _id: table._id, number: table.number, name: table.name, area: table.area } : undefined,
    method: 'online_card',
    amount: updatedPayment.amount,
    tipAmount: updatedPayment.tipAmount,
    remainingAmount: session.remainingAmount,
    overpaidAmount,
    cardAssociation: updatedPayment.iyzico?.cardAssociation,
    lastFourDigits: updatedPayment.iyzico?.lastFourDigits,
  };
  emitToStaff(payment.restaurant, EVENTS.PAYMENT_RECEIVED, payload);
  emitToCustomer({ tableId: payment.table, sessionKey: session.sessionKey }, EVENTS.PAYMENT_RECEIVED, payload);

  return { status: 'success', payment: updatedPayment, redirectUrl: successUrl(updatedPayment) };
}

/**
 * 4) Müşteri ekranından ödeme durumu sorgulama.
 */
export async function getPublicPaymentStatus({ qrToken, paymentId }) {
  const { table } = await resolveTableByToken(qrToken);
  const payment = await Payment.findOne({ _id: paymentId, table: table._id })
    .select('amount tipAmount currency method status paidAt iyzico.cardAssociation iyzico.cardFamily iyzico.lastFourDigits iyzico.errorMessage createdAt')
    .lean();
  if (!payment) throw AppError.notFound('Ödeme kaydı bulunamadı.');
  return payment;
}

/**
 * 4b) Müşteri, başlattığı ve henüz sonuçlanmamış online ödemeyi iptal eder: masadaki tek bekleyen
 * ödeme kilidi hemen kalkar. Yalnızca ödemeyi başlatan cihaz (iptal anahtarıyla) iptal edebilir.
 * Canlı modda önce İyzico'ya sorulur: müşteri aslında ödediyse ödeme iptal edilmez, başarılı işlenir.
 * İptal edilen ödeme için sonradan başarılı dönüş gelirse yine işlenir (para kaybolmasın).
 */
export async function cancelOnlinePayment({ qrToken, paymentId, cancelKey }) {
  const { table } = await resolveTableByToken(qrToken);
  const payment = await Payment.findOne({ _id: paymentId, table: table._id, method: 'online_card' }).select(
    '+cancelKeyHash'
  );
  if (!payment) throw AppError.notFound('Ödeme kaydı bulunamadı.', 'PAYMENT_NOT_FOUND');
  if (!cancelKeyMatches(payment.cancelKeyHash, cancelKey)) {
    throw AppError.forbidden('Bu ödemeyi yalnızca başlatan cihaz iptal edebilir.', 'CANCEL_FORBIDDEN');
  }
  // Zaten sonuçlanmış (ödendi, başarısız, süresi doldu, iptal): kilit yok, durumu bildir
  if (payment.status !== 'pending') return { paymentId: payment._id, status: payment.status };

  const restaurant = await Restaurant.findById(payment.restaurant).select(
    '+iyzico.apiKey +iyzico.secretKey +iyzico.subMerchantKey'
  );
  const token = payment.iyzico?.token;
  if (token && resolveIyzicoConfig(restaurant).mode !== 'mock') {
    try {
      const result = await iyzicoClient.retrieveCheckoutForm({
        restaurant,
        token,
        conversationId: payment.iyzico?.conversationId,
        expectedPayment: payment,
      });
      if (result.status === 'success' && result.paymentStatus === 'SUCCESS') {
        const done = await completeIyzicoCallback({ token });
        return { paymentId: payment._id, status: done.payment?.status || done.status };
      }
    } catch (err) {
      // İyzico'ya ulaşılamadı: yine iptal et; ödeme gerçekten alındıysa dönüşü sonradan işlenir
      logPayment('warn', 'İptal öncesi İyzico sorgusu başarısız, ödeme yine de iptal ediliyor', {
        paymentId: String(payment._id),
        code: err.code,
      });
    }
  }

  const cancelled = await Payment.findOneAndUpdate(
    { _id: payment._id, status: 'pending' },
    {
      $set: {
        status: 'cancelled',
        cancelledAt: new Date(),
        'iyzico.errorCode': 'CANCELLED_BY_CUSTOMER',
        'iyzico.errorMessage': 'Ödeme müşteri tarafından iptal edildi.',
      },
    },
    { returnDocument: 'after' }
  );
  if (!cancelled) {
    // Bu arada sonuçlandı (ör. dönüş geldi)
    const current = await Payment.findById(payment._id).select('status').lean();
    return { paymentId: payment._id, status: current?.status || payment.status };
  }

  logPayment('info', 'Bekleyen online ödeme müşteri tarafından iptal edildi', { paymentId: String(payment._id) });
  await releaseSessionStateIfIdle(cancelled);
  return { paymentId: payment._id, status: 'cancelled' };
}

/**
 * 5) Ödeme İadesi (Nakit/POS veya İyzico online kart iadesi).
 * Durum önce atomik olarak 'refunding' yapılır (yalnızca success / refund_failed iken), böylece
 * aynı ödeme iki kez iade edilemez. Online iadede her kırılımın sonucu `refunds` alanına yazılır.
 * - Hiçbir kırılım iade edilemezse durum eski hâline (success) döner, tekrar denenebilir.
 * - Bir kısmı iade edildiyse 'refund_failed' olur; tekrar denendiğinde yalnızca kalan kırılımlar iade edilir.
 */
export async function refundPayment({ paymentId, restaurantId, clientIp = '127.0.0.1' }) {
  const before = await Payment.findOneAndUpdate(
    { _id: paymentId, restaurant: restaurantId, status: { $in: REFUNDABLE_STATES } },
    { $set: { status: 'refunding', refundStartedAt: new Date() } },
    { returnDocument: 'before' }
  ).select('+iyzico.rawResponse');

  if (!before) {
    const current = await Payment.findOne({ _id: paymentId, restaurant: restaurantId }).select('status').lean();
    if (!current) throw AppError.notFound('Ödeme kaydı bulunamadı.');
    if (current.status === 'refunding') {
      throw AppError.conflict('Bu ödeme için iade işlemi zaten sürüyor.', 'REFUND_IN_PROGRESS');
    }
    throw AppError.conflict('Yalnızca başarılı ödemeler iade edilebilir.', 'INVALID_PAYMENT_STATE');
  }
  const prevStatus = before.status;
  const revert = () =>
    Payment.updateOne({ _id: before._id, status: 'refunding' }, { $set: { status: prevStatus }, $unset: { refundStartedAt: 1 } });

  let finalStatus = 'refunded';
  let refundError = null;
  let refunds = before.refunds?.map((r) => (r.toObject ? r.toObject() : r)) || [];

  if (before.method === 'online_card') {
    const txIds = (before.iyzico?.paymentTransactionIds || []).map(String);
    const itemTxs = before.iyzico?.rawResponse?.itemTransactions || [];

    // Kırılımları İyzico çağrısından önce doğrula; eşleşmezse hiçbir şey iade etme
    const plan = [];
    let planPriceKurus = 0;
    for (const txId of txIds) {
      const matched = itemTxs.find((t) => String(t.paymentTransactionId) === txId);
      if (!matched || matched.paidPrice == null || matched.price == null) {
        plan.length = 0;
        break;
      }
      const amountKurus = tlToKurus(matched.paidPrice);
      const priceKurus = tlToKurus(matched.price);
      planPriceKurus += priceKurus;
      plan.push({ txId, amountKurus, priceKurus, priceTl: kurusToTl(amountKurus) });
    }
    const expectedKurus = before.amount + (before.tipAmount || 0);
    if (txIds.length === 0 || plan.length !== txIds.length || planPriceKurus !== expectedKurus) {
      await revert();
      logPayment('error', 'İade kırılımları ödeme kaydıyla eşleşmedi, iade yapılmadı', {
        paymentId: String(before._id),
        txIds,
        planPriceKurus,
        expectedKurus,
      });
      throw AppError.badRequest(
        'İyzico kırılım bilgileri (paymentTransactionId) ödeme kaydıyla eşleşmiyor; iade yapılmadı.',
        'REFUND_TX_MISMATCH'
      );
    }

    const restaurant = await Restaurant.findById(restaurantId).select(
      '+iyzico.apiKey +iyzico.secretKey +iyzico.subMerchantKey'
    );
    const done = new Set(refunds.filter((r) => r.status === 'success').map((r) => r.paymentTransactionId));

    for (const item of plan) {
      if (done.has(item.txId)) continue;
      try {
        await iyzicoClient.refundPaymentTransaction({
          restaurant,
          paymentTransactionId: item.txId,
          priceTl: item.priceTl,
          currency: before.currency || 'TRY',
          ip: clientIp,
          conversationId: `ref_${before._id.toString()}`,
        });
        refunds = refunds.filter((r) => r.paymentTransactionId !== item.txId);
        refunds.push({
          paymentTransactionId: item.txId,
          amount: item.amountKurus,
          priceAmount: item.priceKurus,
          status: 'success',
          at: new Date(),
        });
        done.add(item.txId);
      } catch (err) {
        refundError = err;
        refunds = refunds.filter((r) => r.paymentTransactionId !== item.txId);
        refunds.push({
          paymentTransactionId: item.txId,
          amount: item.amountKurus,
          priceAmount: item.priceKurus,
          status: 'failed',
          errorCode: err.code || 'REFUND_ERROR',
          errorMessage: err.message,
          at: new Date(),
        });
        break; // kalan kırılımları deneme; kayıt tutarlı kalsın
      }
    }

    if (refundError) {
      finalStatus = done.size > 0 ? 'refund_failed' : prevStatus === 'refund_failed' ? 'refund_failed' : 'success';
      logPayment('error', 'İyzico iadesi başarısız', {
        paymentId: String(before._id),
        refundedTx: done.size,
        totalTx: plan.length,
        status: finalStatus,
        code: refundError.code,
      });
    }
  }

  const $set = { status: finalStatus, refunds, ...refundedShares(before, finalStatus, refunds), refundStuck: false };
  if (finalStatus === 'refunded') $set.refundedAt = new Date();
  const payment = await Payment.findOneAndUpdate(
    { _id: before._id, status: 'refunding' },
    { $set, $unset: { refundStartedAt: 1, refundStuckAt: 1 } },
    { returnDocument: 'after' }
  );

  // Oturumun ödenen toplamı sayılan ödemelerden (iade edilen kısım düşülerek) hesaplanır
  const session = await recalculateSession(before.session);

  if (refundError) {
    if (finalStatus === 'refund_failed') {
      throw new AppError(
        'İade kısmen yapıldı; bazı kırılımlar iade edilemedi. Tekrar deneyin ya da İyzico panelinden kontrol edin.',
        502,
        'REFUND_PARTIAL'
      );
    }
    throw refundError;
  }

  const payload = {
    paymentId: before._id,
    sessionId: session._id,
    tableId: before.table,
    amount: before.amount,
    remainingAmount: session.remainingAmount,
  };
  emitToStaff(restaurantId, EVENTS.PAYMENT_REFUNDED, payload);
  emitToCustomer({ tableId: before.table, sessionKey: session.sessionKey }, EVENTS.PAYMENT_REFUNDED, payload);

  return { payment, session };
}

/**
 * Başarılı iade kırılımlarının ödemenin borç (amount) ve bahşiş (tipAmount) payını hesaplar.
 * Kırılımların price toplamı amount + tipAmount'a eşittir; iade edilen price bu oranla bölünür.
 */
function refundedShares(payment, finalStatus, refunds) {
  const amount = payment.amount;
  const tip = payment.tipAmount || 0;
  if (finalStatus === 'refunded') return { refundedAmount: amount, refundedTipAmount: tip };

  const refundedPrice = refunds
    .filter((r) => r.status === 'success')
    .reduce((sum, r) => sum + (r.priceAmount ?? r.amount ?? 0), 0);
  if (refundedPrice <= 0) return { refundedAmount: 0, refundedTipAmount: 0 };

  const refundedAmount = Math.min(amount, Math.round((refundedPrice * amount) / (amount + tip)));
  const refundedTipAmount = Math.min(tip, Math.max(0, refundedPrice - refundedAmount));
  return { refundedAmount, refundedTipAmount };
}

/**
 * 6) Takılı iade taraması: REFUND_STUCK_AFTER_MS'ten uzun 'refunding' durumunda kalan ödemeleri
 * (iade sırasında süreç çökmüş olabilir) `refundStuck` ile işaretler ve loglar. İade otomatik olarak
 * yeniden denenmez: İyzico tarafında hangi kırılımın iade edildiği bilinmediği için çift iade riski var.
 * Yönetici bunları "Kontrol gerektiren ödemeler" listesinde görür. İşaretlenen kayıt sayısını döner.
 */
export async function flagStuckRefunds({ now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - REFUND_STUCK_AFTER_MS);
  const stuck = await Payment.find({
    status: 'refunding',
    refundStuck: { $ne: true },
    $or: [{ refundStartedAt: { $lte: cutoff } }, { refundStartedAt: { $exists: false }, updatedAt: { $lte: cutoff } }],
  })
    .select('_id restaurant table session method amount refundStartedAt')
    .lean();

  let flagged = 0;
  for (const p of stuck) {
    const r = await Payment.updateOne(
      { _id: p._id, status: 'refunding', refundStuck: { $ne: true } },
      { $set: { refundStuck: true, refundStuckAt: now } }
    );
    if (r.modifiedCount > 0) {
      flagged += 1;
      logPayment('error', 'İade takıldı: ödeme uzun süredir refunding durumunda, İyzico panelinden elle kontrol edin', {
        paymentId: String(p._id),
        restaurantId: String(p.restaurant),
        method: p.method,
        amount: p.amount,
        refundStartedAt: p.refundStartedAt,
      });
    }
  }
  return flagged;
}

/**
 * Uyarı gerektiren ödeme koşulları. Yöneticinin aynı durumdayken "çözüldü" diye kapattığı ödemeler
 * listelenmez; ödeme sonradan başka bir uyarı durumuna geçerse yeniden görünür.
 */
const notResolvedIn = (status) => ({ 'attentionResolved.status': { $ne: status } });
const ATTENTION_FILTER = {
  $or: [
    { status: 'refunding', refundStuck: true, ...notResolvedIn('refunding') },
    { status: 'refund_failed', ...notResolvedIn('refund_failed') },
    { status: 'success', overpaid: true, ...notResolvedIn('success') },
  ],
};

/**
 * 7) Yöneticinin elle kontrol etmesi gereken ödemeler: takılı iade, yarım kalan iade, fazla ödeme.
 */
export async function listPaymentsNeedingAttention(restaurantId, { limit = 50 } = {}) {
  return Payment.find({ restaurant: restaurantId, ...ATTENTION_FILTER })
    .sort({ updatedAt: -1 })
    .limit(limit)
    .select(
      'table session method status amount tipAmount refundedAmount overpaid overpaidAmount refundStuck refundStuckAt refundStartedAt paidAt updatedAt refunds iyzico.paymentId iyzico.lastFourDigits'
    )
    .populate('table', 'number name')
    .lean();
}

/**
 * 8) Kontrol gerektiren ödemenin uyarısını kapatır ("çözüldü olarak işaretle").
 * Para durumu değişmez (status, amount, refundedAmount, refundStuck...): yalnız kim, ne zaman ve hangi notla
 * kapattığı kaydedilir. Oturum ve rapor hesapları bu alanı kullanmaz.
 */
export async function resolvePaymentAttention({ paymentId, restaurantId, userId, note }) {
  const payment = await Payment.findOne({ _id: paymentId, restaurant: restaurantId }).select('status attentionResolved').lean();
  if (!payment) throw AppError.notFound('Ödeme bulunamadı.');

  const attentionResolved = { at: new Date(), by: userId, note, status: payment.status };
  const updated = await Payment.findOneAndUpdate(
    { _id: paymentId, restaurant: restaurantId, status: payment.status, ...ATTENTION_FILTER },
    { $set: { attentionResolved } },
    { returnDocument: 'after', projection: { status: 1, attentionResolved: 1 } }
  ).lean();

  if (!updated) {
    if (payment.attentionResolved?.status === payment.status) {
      throw AppError.conflict('Bu ödeme zaten çözüldü olarak işaretlenmiş.', 'ATTENTION_ALREADY_RESOLVED');
    }
    throw AppError.conflict('Bu ödeme kontrol gerektirmiyor; işaretlenecek bir uyarı yok.', 'ATTENTION_NOT_NEEDED');
  }

  logPayment('info', 'Kontrol gerektiren ödeme çözüldü olarak işaretlendi', {
    paymentId: String(paymentId),
    restaurantId: String(restaurantId),
    status: updated.status,
    by: String(userId),
  });
  return updated;
}
