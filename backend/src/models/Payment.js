import mongoose from 'mongoose';

export const PAYMENT_METHODS = ['online_card', 'cash', 'pos_card'];
export const PAYMENT_STATES = [
  'pending',       // online ödeme başlatıldı, İyzico dönüşü bekleniyor
  'success',       // ödendi (oturumun ödenen toplamına yalnızca bu durum sayılır)
  'failed',
  'expired',       // bekleyen online ödemenin süresi doldu (tembel temizlik)
  'refunding',     // iade sürüyor (İyzico çağrısı yapılıyor)
  'refund_failed', // iade kırılımlarından bir kısmı iade edildi, bir kısmı edilemedi: elle kontrol gerekir
  'refunded',
  'cancelled',
];
/** Bekleyen online ödemenin geçerlilik süresi (İyzico Checkout Form token ömrü 30 dk ile aynı). */
export const PENDING_PAYMENT_TTL_MS = 30 * 60 * 1000;

/**
 * Payment (Ödeme)
 * - online_card : Müşteri masadan İyzico ile ödedi
 * - cash        : Kasada / garsona nakit
 * - pos_card    : Fiziksel POS cihazı ile kartla
 * Raporlardaki "online / nakit oranı" bu koleksiyondan hesaplanır.
 */
const paymentSchema = new mongoose.Schema(
  {
    restaurant: { type: mongoose.Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    table: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', required: true },
    session: { type: mongoose.Schema.Types.ObjectId, ref: 'TableSession', required: true, index: true },
    orders: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Order' }], // bu ödemenin kapsadığı siparişler

    amount: { type: Number, required: true, min: 1 }, // kuruş
    tipAmount: { type: Number, default: 0, min: 0 },  // bahşiş (kuruş)
    currency: { type: String, default: 'TRY' },
    method: { type: String, enum: PAYMENT_METHODS, required: true },
    status: { type: String, enum: PAYMENT_STATES, default: 'pending' },
    expiresAt: Date, // yalnızca pending online ödemelerde; geçince 'expired' sayılır

    // Ödeme başlatılırken oturum/masa durumu bu ödeme yüzünden değiştiyse işaretlenir;
    // ödeme başarısız olur ya da süresi dolarsa yalnızca bu değişiklikler geri alınır.
    changedSessionStatus: { type: Boolean, default: false },
    changedTableStatus: { type: Boolean, default: false },

    // Dönüş geldiğinde oturumda borç kalmamışsa (ör. aynı anda kasada da ödendi)
    overpaid: { type: Boolean, default: false },
    overpaidAmount: { type: Number, default: 0, min: 0 }, // kuruş

    // İade kırılım sonuçları (online_card: her paymentTransactionId için bir satır)
    refunds: [
      {
        _id: false,
        paymentTransactionId: String,
        amount: Number, // kuruş
        status: { type: String, enum: ['success', 'failed'] },
        errorCode: String,
        errorMessage: String,
        at: Date,
      },
    ],

    // İyzico alanları (sadece online_card)
    iyzico: {
      conversationId: { type: String, index: true, sparse: true }, // bizim ürettiğimiz eşsiz ID
      token: { type: String, index: true, sparse: true },          // Checkout Form token
      paymentId: String,                                            // İyzico paymentId
      paymentTransactionIds: [String],                              // iade için gerekli
      cardAssociation: String,   // VISA, MASTER_CARD
      cardFamily: String,        // Bonus, World...
      lastFourDigits: String,
      installment: { type: Number, default: 1 },
      errorCode: String,
      errorMessage: String,
      rawResponse: { type: mongoose.Schema.Types.Mixed, select: false }, // debug/denetim
    },

    receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // nakit/POS'u alan personel
    paidAt: Date,
    refundedAt: Date,
  },
  { timestamps: true }
);

// Raporlar: tarih + yöntem bazlı ciro
paymentSchema.index({ restaurant: 1, status: 1, paidAt: -1 });
paymentSchema.index({ restaurant: 1, method: 1, paidAt: -1 });
paymentSchema.index({ session: 1, status: 1 });
// Oturum başına tek bekleyen online ödeme kilidi: aynı anda iki müşteri ödeme başlatamaz
// (anahtar { session, method }: tekil olmayan { session: 1 } indeksiyle çakışmasın diye)
paymentSchema.index(
  { session: 1, method: 1 },
  {
    name: 'one_pending_online_per_session',
    unique: true,
    partialFilterExpression: { status: 'pending', method: 'online_card' },
  }
);

export default mongoose.model('Payment', paymentSchema);
