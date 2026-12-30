import { Category, Counter, Order, Product, TableSession } from '../models/index.js';
import { ORDER_TRANSITIONS, SUPERVISOR_ROLES, transitionKind } from '../models/Order.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { dayKey, startOfDayInTz } from '../utils/date.js';
import { EVENTS, emitToCustomer, emitToStaff } from '../sockets/emitter.js';
import { getOrCreateActiveSession, recalculateSession } from './session.service.js';

/**
 * İstemciden gelen sepeti doğrular ve fiyatları SUNUCUDA hesaplar.
 * İstemcinin gönderdiği fiyatlara asla güvenilmez.
 */
export async function buildOrderItems(restaurantId, inputItems) {
  const ids = [...new Set(inputItems.map((i) => i.product))];
  const found = await Product.find({ _id: { $in: ids }, restaurant: restaurantId, isActive: true });
  // Pasif kategorideki ürün menüde görünmez; eski bir sepetten de sipariş edilemesin
  const activeCategories = await Category.find({
    _id: { $in: [...new Set(found.map((p) => p.category.toString()))] },
    restaurant: restaurantId,
    isActive: true,
  }).distinct('_id');
  const activeCategoryIds = new Set(activeCategories.map(String));
  const products = found.filter((p) => activeCategoryIds.has(p.category.toString()));
  const byId = new Map(products.map((p) => [p.id, p]));

  return inputItems.map((input) => {
    const product = byId.get(input.product);
    if (!product) throw AppError.badRequest('Sepetteki bir ürün artık menüde yok.', 'PRODUCT_NOT_FOUND');
    if (!product.isAvailable) {
      throw AppError.badRequest(`"${product.name}" şu anda servis dışı.`, 'PRODUCT_UNAVAILABLE');
    }

    const selections = input.selectedOptions ?? [];
    for (const sel of selections) {
      if (!product.optionGroups.id(sel.groupId)) {
        throw AppError.badRequest(`"${product.name}" için geçersiz seçenek grubu.`, 'INVALID_OPTION');
      }
    }

    let unitPrice = product.price;
    const selectedOptions = [];

    for (const group of product.optionGroups) {
      const choiceIds = [...new Set(selections.find((s) => s.groupId === group.id)?.choiceIds ?? [])];
      const limit = group.type === 'single' ? 1 : group.maxSelect;

      if (group.isRequired && choiceIds.length === 0) {
        throw AppError.badRequest(`"${product.name}" için "${group.name}" seçimi zorunludur.`, 'OPTION_REQUIRED');
      }
      if (choiceIds.length > limit) {
        throw AppError.badRequest(`"${group.name}" için en fazla ${limit} seçim yapılabilir.`, 'OPTION_LIMIT');
      }

      for (const choiceId of choiceIds) {
        const choice = group.choices.id(choiceId);
        if (!choice || !choice.isAvailable) {
          throw AppError.badRequest(`"${group.name}" içindeki bir seçenek mevcut değil.`, 'INVALID_OPTION');
        }
        unitPrice += choice.priceDelta;
        selectedOptions.push({ groupName: group.name, choiceName: choice.name, priceDelta: choice.priceDelta });
      }
    }

    return {
      product: product._id,
      name: product.name,
      unitPrice,
      quantity: input.quantity,
      selectedOptions,
      note: input.note,
      lineTotal: unitPrice * input.quantity,
    };
  });
}

/**
 * Sipariş oluşturur: doğrula -> oturum aç/bul -> numara al -> kaydet -> toplamları güncelle -> yayınla.
 * Müşteri (QR) ve personel siparişi aynı yoldan geçer. createdBy: siparişi giren personel ({ _id, name }).
 */
export async function createOrder({ restaurant, table, items, customerNote, source = 'qr', createdBy }) {
  // Önce doğrulama: hatalı sepet boş bir oturum açıp masayı "dolu" göstermesin
  const orderItems = await buildOrderItems(restaurant._id, items);
  const session = await getOrCreateActiveSession(table);

  const subtotal = orderItems.reduce((sum, i) => sum + i.lineTotal, 0);
  const serviceCharge = Math.round((subtotal * (restaurant.settings?.serviceChargePercent || 0)) / 100);
  const orderNumber = await Counter.next(`order:${restaurant._id}:${dayKey(new Date(), env.timezone)}`);

  const order = await Order.create({
    restaurant: restaurant._id,
    table: table._id,
    session: session._id,
    orderNumber,
    items: orderItems,
    subtotal,
    serviceCharge,
    totalAmount: subtotal + serviceCharge,
    customerNote,
    source,
    createdBy: createdBy?._id,
    kanbanPosition: Date.now(), // yeni siparişler kolonun sonuna düşer
  });

  await TableSession.updateOne({ _id: session._id }, { $push: { orders: order._id } });
  const updatedSession = await recalculateSession(session._id);

  const payload = { ...order.toObject(), table: { _id: table._id, number: table.number, name: table.name, area: table.area } };
  delete payload.createdBy;
  const staffPayload = { ...payload, createdBy: createdBy ? { _id: createdBy._id, name: createdBy.name } : undefined };
  emitToStaff(restaurant._id, EVENTS.ORDER_NEW, staffPayload);
  // Müşteri ekranına personel bilgisi gitmez
  emitToCustomer({ tableId: table._id, sessionKey: session.sessionKey }, EVENTS.ORDER_NEW, payload);

  return { order, session: updatedSession };
}

const STATUS_LABELS = { new: 'Yeni', preparing: 'Hazırlanıyor', ready: 'Hazır', delivered: 'Teslim edildi', cancelled: 'İptal' };

/** Geçişin tabloda olup olmadığını ve rolün bu geçişe yetkisini denetler. */
export function assertTransition(from, to, role) {
  if (!ORDER_TRANSITIONS[from]?.includes(to)) {
    throw AppError.conflict(
      `Sipariş "${STATUS_LABELS[from] || from}" durumundan "${STATUS_LABELS[to] || to}" durumuna geçirilemez.`,
      'INVALID_TRANSITION'
    );
  }
  const kind = transitionKind(from, to);
  if (kind !== 'normal' && !SUPERVISOR_ROLES.includes(role)) {
    throw AppError.forbidden(
      kind === 'cancel'
        ? 'Siparişi iptal etme yetkiniz yok; yönetici veya kasiyere başvurun.'
        : 'Teslim edilmiş siparişi geri alma yetkiniz yok; yönetici veya kasiyere başvurun.',
      'TRANSITION_FORBIDDEN'
    );
  }
}

/**
 * Kanban: durum ve/veya kolon içi sıra değişikliği.
 * Durum değişikliği koşullu atomik yapılır ({ _id, status: from }); iki kişi aynı anda
 * farklı geçiş yaparsa yalnızca ilki uygulanır, ikincisi 409 alır.
 */
export async function updateOrderStatus({ orderId, restaurantId, status, kanbanPosition, cancelReason, userId, role }) {
  const order = await Order.findOne({ _id: orderId, restaurant: restaurantId }).lean();
  if (!order) throw AppError.notFound('Sipariş bulunamadı.');
  if (order.status === 'cancelled') throw AppError.conflict('İptal edilmiş sipariş güncellenemez.');

  // Aynı duruma geçiş durum değişikliği sayılmaz (yalnızca sıra güncellenir)
  const statusChanged = Boolean(status) && status !== order.status;
  const filter = { _id: orderId, restaurant: restaurantId };
  const update = { $set: {} };

  if (statusChanged) {
    assertTransition(order.status, status, role);
    if (status === 'cancelled' && order.paymentStatus === 'paid') {
      throw AppError.conflict('Ödemesi alınmış sipariş iptal edilemez; önce iade yapılmalıdır.', 'ORDER_PAID');
    }

    filter.status = order.status;
    if (status === 'cancelled') filter.paymentStatus = { $ne: 'paid' };
    update.$set.status = status;
    update.$push = { statusHistory: { status, changedBy: userId } };
    if (status === 'delivered') update.$set.deliveredAt = new Date();
    if (order.status === 'delivered') update.$unset = { deliveredAt: 1 };
    if (status === 'cancelled') update.$set.cancelReason = cancelReason;
  } else {
    filter.status = { $ne: 'cancelled' };
  }
  if (kanbanPosition !== undefined) update.$set.kanbanPosition = kanbanPosition;
  if (!Object.keys(update.$set).length) delete update.$set;
  if (!update.$set && !update.$push && !update.$unset) return Order.findById(orderId);

  const updated = await Order.findOneAndUpdate(filter, update, { returnDocument: 'after', runValidators: true });
  if (!updated) {
    throw AppError.conflict('Sipariş bu sırada başka biri tarafından güncellendi; ekranı yenileyip tekrar deneyin.', 'ORDER_STATE_CHANGED');
  }

  if (statusChanged && status === 'cancelled') await recalculateSession(updated.session);

  const session = await TableSession.findById(updated.session).select('sessionKey').lean();
  const payload = { _id: updated._id, status: updated.status, kanbanPosition: updated.kanbanPosition, orderNumber: updated.orderNumber, table: updated.table };
  emitToStaff(restaurantId, EVENTS.ORDER_UPDATED, payload);
  if (statusChanged) emitToCustomer({ tableId: updated.table, sessionKey: session?.sessionKey }, EVENTS.ORDER_UPDATED, payload);

  return updated;
}

// Sipariş kartında görünen alanlar. Liste sık istendiği için geri kalanı (durum geçmişi, ara toplam...) taşınmaz;
// siparişin tamamı GET /staff/orders/:id ile gelir.
const KANBAN_FIELDS = [
  'orderNumber', 'status', 'kanbanPosition', 'paymentStatus', 'table', 'createdBy', 'source', 'createdAt', 'customerNote', 'totalAmount',
  'items._id', 'items.name', 'items.quantity', 'items.note', 'items.selectedOptions.groupName', 'items.selectedOptions.choiceName',
].join(' ');

/** Kanban için varsayılan liste: aktif siparişler + bugün teslim edilenler */
export async function listOrders({ restaurantId, statuses, date }) {
  const filter = { restaurant: restaurantId };

  if (statuses?.length || date) {
    if (statuses?.length) filter.status = { $in: statuses };
    if (date) {
      const start = startOfDayInTz(date, env.timezone);
      filter.createdAt = { $gte: start, $lt: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
    }
  } else {
    const todayStart = startOfDayInTz(dayKey(new Date(), env.timezone), env.timezone);
    filter.$or = [
      { status: { $in: ['new', 'preparing', 'ready'] } },
      { status: 'delivered', deliveredAt: { $gte: todayStart } },
    ];
  }

  return Order.find(filter)
    .select(KANBAN_FIELDS)
    .sort({ status: 1, kanbanPosition: 1 })
    .populate('table', 'number name area')
    .populate('createdBy', 'name')
    .lean();
}
