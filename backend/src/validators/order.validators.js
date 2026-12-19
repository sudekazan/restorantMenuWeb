import { z } from 'zod';
import { objectId, kurus, csvEnum, dateKey } from './common.js';
import { ORDER_STATUSES } from '../models/Order.js';
import { CALL_TYPES } from '../models/WaiterCall.js';

const orderItemInput = z.object({
  product: objectId,
  quantity: z.number().int().min(1).max(50),
  selectedOptions: z
    .array(z.object({ groupId: objectId, choiceIds: z.array(objectId).max(20) }))
    .max(20)
    .optional(),
  note: z.string().trim().max(200).optional(),
});

/* Müşteri (QR) siparişi */
export const customerOrderSchema = z.object({
  items: z.array(orderItemInput).min(1, 'Sepet boş.').max(50),
  customerNote: z.string().trim().max(300).optional(),
});

/* Garsonun masa adına girdiği sipariş */
export const staffOrderSchema = customerOrderSchema.extend({ tableId: objectId });

/* Kanban sürükle-bırak */
export const orderStatusSchema = z
  .object({
    status: z.enum(ORDER_STATUSES).optional(),
    kanbanPosition: z.number().finite().optional(),
    cancelReason: z.string().trim().max(200).optional(),
  })
  .refine((v) => v.status || v.kanbanPosition !== undefined, { message: 'status veya kanbanPosition gerekli.' });

export const orderListQuery = z.object({
  status: csvEnum(ORDER_STATUSES).optional(),
  date: dateKey.optional(),
});

/* Garson çağrısı */
export const waiterCallCreateSchema = z.object({
  type: z.enum(CALL_TYPES).default('call_waiter'),
  note: z.string().trim().max(200).optional(),
});
export const waiterCallUpdateSchema = z.object({ status: z.enum(['acknowledged', 'resolved']) });
export const waiterCallListQuery = z.object({
  status: csvEnum(['pending', 'acknowledged', 'resolved']).optional(),
});

/* Kasada manuel ödeme (nakit / fiziksel POS). */
export const manualPaymentSchema = z.object({
  method: z.enum(['cash', 'pos_card']),
  amount: kurus.positive().optional(), // boşsa kalan tutarın tamamı
  tipAmount: kurus.optional(),
});

/* Müşteri ekranından İyzico Checkout Form başlatma */
// Ad/soyad: harf (Türkçe dahil), boşluk, kesme, nokta, tire; harfle başlar
const PERSON_NAME_RE = /^(?:\p{L}[\p{L}\p{M}\s'’.-]*)?$/u; // boşsa yalnız "zorunlu" hatası çıksın
// Türkiye cep: 5XXXXXXXXX, başında 0, 90, +90 ya da 0090 olabilir (boşluk, tire, parantez, nokta atlanır)
const TR_MOBILE_RE = /^(?:\+90|0090|90|0)?(5\d{9})$/;

const personName = (label) =>
  z
    .string({ error: `${label} zorunludur.` })
    .trim()
    .min(1, `${label} zorunludur.`)
    .max(60, `${label} en fazla 60 karakter olabilir.`)
    .regex(PERSON_NAME_RE, `${label} yalnızca harf, boşluk, kesme ve tire içerebilir.`);

/** Online ödemede iyzico'nun istediği alıcı bilgisi; telefon +905XXXXXXXXX biçimine çevrilir. */
export const iyzicoBuyerSchema = z.object(
  {
    name: personName('Ad'),
    surname: personName('Soyad'),
    email: z
      .string({ error: 'E-posta zorunludur.' })
      .trim()
      .toLowerCase()
      .min(1, 'E-posta zorunludur.')
      .max(100, 'E-posta en fazla 100 karakter olabilir.')
      .pipe(z.email('Geçerli bir e-posta adresi girin.')),
    phone: z
      .string({ error: 'Telefon zorunludur.' })
      .trim()
      .min(1, 'Telefon zorunludur.')
      .transform((v) => v.replace(/[\s().-]/g, ''))
      .pipe(z.string().regex(TR_MOBILE_RE, 'Telefonu 05XX XXX XX XX biçiminde, cep numarası olarak girin.'))
      .transform((v) => `+90${v.match(TR_MOBILE_RE)[1]}`),
  },
  { error: 'Kartla ödeme için ad, soyad, e-posta ve telefon zorunludur.' }
);

export const iyzicoInitSchema = z.object({
  amount: kurus.positive().optional(), // boşsa kalan tutarın tamamı
  tipAmount: kurus.optional(),
  buyer: iyzicoBuyerSchema,
});

export const qrPaymentParam = z.object({
  qrToken: z.string().regex(/^[a-f\d]{32}$/i, 'Geçersiz QR kod.'),
  paymentId: objectId,
});

/** Müşterinin bekleyen online ödemeyi iptali: başlatırken verilen iptal anahtarı (48 hex). */
export const paymentCancelSchema = z.object({
  cancelKey: z.string().regex(/^[a-f\d]{48}$/i, 'Geçersiz iptal anahtarı.'),
});

/*
 * İyzico ödeme dönüşü (POST gövdesi ya da GET sorgusu). token yalnızca kısa bir metin olabilir:
 * JSON gövdeyle gelen {"$ne": null} gibi sorgu operatörleri rastgele bir ödemeyi buldurmasın.
 */
const iyzicoCallbackFields = {
  token: z.string().max(100).optional(),
  mockStatus: z.enum(['success', 'failure']).optional(),
};
export const iyzicoCallbackBody = z.object(iyzicoCallbackFields);
export const iyzicoCallbackQuery = z.object({ ...iyzicoCallbackFields, format: z.string().optional() });

// Zorla kapatmada (force: true) neden zorunlu; borcu olmayan normal kapatmada gönderilmez
export const closeSessionSchema = z
  .object({
    force: z.boolean().optional(),
    reason: z.string().trim().min(5, 'Kapatma nedeni en az 5 karakter olmalı.').max(300).optional(),
  })
  .refine((v) => !v.force || v.reason, { message: 'Zorla kapatmada kapatma nedeni zorunludur.', path: ['reason'] });
