import mongoose from 'mongoose';

export const PAYMENT_METHODS = ['online_card', 'cash', 'pos_card'];
export const PAYMENT_STATES = [
  'pending',       // online ödeme başlatıldı, İyzico dönüşü bekleniyor
  'success',       // ödendi
  'failed',
  'expired',       // bekleyen online ödemenin süresi doldu (tembel temizlik)
  'refunding',     // iade sürüyor (İyzico çağrısı yapılıyor)
  'refund_failed', // iade kırılımlarından bir kısmı iade edildi, bir kısmı edilemedi: elle kontrol gerekir
  'refunded',
  'cancelled',     // bekleyen online ödemeyi müşteri iptal etti
];
/**
 * Oturumun ödenen toplamına ve ciroya sayılan durumlar. Sayılan tutar `amount - refundedAmount`'tır:
 * iade sürerken ya da yarım kaldığında para hâlâ restoranda olan kısım sayılmaya devam eder.
 */
export const COUNTED_PAYMENT_STATES = ['success', 'refunding', 'refund_failed'];
/** Bu süreden uzun 'refunding' durumunda kalan ödeme takılmış sayılır (iade sırasında süreç çökmüş olabilir). */
export const REFUND_STUCK_AFTER_MS = 10 * 60 * 1000;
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
    // Ödemeyi başlatan müşteri cihazına verilen iptal anahtarının SHA-256 özeti: masadaki başka biri
    // QR ile bu ödemeyi iptal edemesin diye
    cancelKeyHash: { type: String, select: false },
    cancelledAt: Date,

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
        amount: Number, // kuruş (kırılımın paidPrice'ı: iade edilen gerçek tutar)
        priceAmount: Number, // kuruş (kırılımın price'ı: taksit farkı hariç, amount + tip içindeki payı)
        status: { type: String, enum: ['success', 'failed'] },
        errorCode: String,
        errorMessage: String,
        at: Date,
      },
    ],
    // Başarılı iade kırılımlarının bu ödemenin borç (amount) ve bahşiş (tipAmount) payı, kuruş.
    // Yarım kalan iadede ödenen toplama ve ciroya `amount - refundedAmount` sayılır.
    refundedAmount: { type: Number, default: 0, min: 0 },
    refundedTipAmount: { type: Number, default: 0, min: 0 },
    refundStartedAt: Date, // 'refunding' durumuna geçiş anı
    // 'refunding'de REFUND_STUCK_AFTER_MS'ten uzun kaldı: süreç iade sırasında çökmüş olabilir,
    // İyzico panelinden elle kontrol gerekir (otomatik yeniden denenmez)
    refundStuck: { type: Boolean, default: false },
    refundStuckAt: Date,

    // Yönetici "kontrol gerektiren ödeme" uyarısını elle kapattı. Para durumu (status, tutarlar) değişmez;
    // yalnız uyarı listesinden kalkar. `status`: kapatıldığı andaki ödeme durumu (ödeme sonra başka bir
    // uyarı durumuna geçerse uyarı yeniden görünür).
    attentionResolved: {
      at: Date,
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      note: { type: String, trim: true, maxlength: 500 },
      status: { type: String, enum: PAYMENT_STATES },
    },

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
// Takılı iade taraması
paymentSchema.index({ status: 1, refundStartedAt: 1 }, { partialFilterExpression: { status: 'refunding' } });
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
