import mongoose from 'mongoose';

// Kanban kolonları: new -> preparing -> delivered  (+ cancelled)
export const ORDER_STATUSES = ['new', 'preparing', 'ready', 'delivered', 'cancelled'];
export const PAYMENT_STATUSES = ['unpaid', 'partially_paid', 'paid', 'refunded'];

/**
 * İzinli durum geçişleri (from -> to[]). Tabloda olmayan geçiş reddedilir.
 * İleri atlama serbest (ör. içecek doğrudan teslim), hazırlık aşamalarında bir adım geri serbest.
 * cancelled son durumdur; teslim edilen sipariş iptal edilemez, önce geri alınmalıdır.
 * Frontend'deki kopya: frontend/src/pages/Staff/StaffContext.js (ORDER_TRANSITIONS)
 */
export const ORDER_TRANSITIONS = Object.freeze({
  new: ['preparing', 'ready', 'delivered', 'cancelled'],
  preparing: ['new', 'ready', 'delivered', 'cancelled'],
  ready: ['preparing', 'delivered', 'cancelled'],
  delivered: ['ready'], // teslimi geri alma
  cancelled: [],
});

// İptal, teslimi geri alma ve ödenmemiş masayı zorla kapatma yalnızca bu rollere açık (karar: 2026-12-13)
export const SUPERVISOR_ROLES = Object.freeze(['super_admin', 'admin', 'manager', 'cashier']);

/** Geçiş türü: 'cancel' | 'undo_delivery' | 'normal' */
export function transitionKind(from, to) {
  if (to === 'cancelled') return 'cancel';
  if (from === 'delivered') return 'undo_delivery';
  return 'normal';
}

/**
 * Sipariş kalemleri ürünün o anki adını ve fiyatını SNAPSHOT olarak saklar.
 * Admin daha sonra ürün fiyatını değiştirse bile geçmiş siparişler ve
 * ciro raporları bozulmaz.
 */
const selectedOptionSchema = new mongoose.Schema(
  {
    groupName: { type: String, required: true },
    choiceName: { type: String, required: true },
    priceDelta: { type: Number, default: 0 }, // kuruş
  },
  { _id: false }
);

const orderItemSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    name: { type: String, required: true },         // snapshot
    unitPrice: { type: Number, required: true },    // snapshot, kuruş (opsiyonlar dahil)
    quantity: { type: Number, required: true, min: 1, max: 50 },
    selectedOptions: { type: [selectedOptionSchema], default: [] },
    note: { type: String, maxlength: 200 },          // "Soğansız olsun"
    lineTotal: { type: Number, required: true },     // unitPrice * quantity
  },
  { _id: true }
);

const statusHistorySchema = new mongoose.Schema(
  {
    status: { type: String, enum: ORDER_STATUSES, required: true },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // müşteri ise null
    changedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    restaurant: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    table: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', required: true },
    session: { type: mongoose.Schema.Types.ObjectId, ref: 'TableSession', required: true, index: true },

    // Mutfakta okunabilir kısa numara (günlük sıfırlanır) -> Counter modeli ile üretilir
    orderNumber: { type: Number, required: true },

    items: {
      type: [orderItemSchema],
      validate: { validator: (v) => v.length > 0, message: 'Sipariş en az bir ürün içermelidir.' },
    },

    subtotal: { type: Number, required: true, min: 0 },     // kuruş
    serviceCharge: { type: Number, default: 0, min: 0 },    // kuruş
    discount: { type: Number, default: 0, min: 0 },         // kuruş
    totalAmount: { type: Number, required: true, min: 0 },  // kuruş

    status: { type: String, enum: ORDER_STATUSES, default: 'new' },
    statusHistory: { type: [statusHistorySchema], default: () => [{ status: 'new' }] },
    // Kanban kolonu içindeki sürükle-bırak sıralaması
    kanbanPosition: { type: Number, default: 0 },

    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'unpaid' },
    customerNote: { type: String, maxlength: 300 },
    source: { type: String, enum: ['qr', 'waiter', 'admin'], default: 'qr' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // garson girdiyse

    cancelReason: String,
    deliveredAt: Date,
  },
  { timestamps: true }
);

// Kanban ekranı: restoranın aktif siparişleri, kolon + sıra
orderSchema.index({ restaurant: 1, status: 1, kanbanPosition: 1 });
// Raporlar: tarih aralığı sorguları
orderSchema.index({ restaurant: 1, createdAt: -1 });
// Kanban varsayılan listesi: bugün teslim edilenler (status: 'delivered', deliveredAt >= bugün)
orderSchema.index({ restaurant: 1, status: 1, deliveredAt: 1 });
// Satılan ürün analizi ($unwind items -> $group product)
orderSchema.index({ restaurant: 1, 'items.product': 1 });

export default mongoose.model('Order', orderSchema);
