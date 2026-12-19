import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import {
  CreditCard,
  Banknote,
  CheckCircle2,
  Split,
  ShieldCheck,
  Receipt,
  X,
  Sparkles,
  Loader2,
} from 'lucide-react';
import { publicApi } from '../../lib/api.js';
import { formatKurus, formatTimeTR } from '../../lib/format.js';
import Modal from '../../components/ui/Modal.jsx';
import KvkkNotice from '../../components/KvkkNotice.jsx';

/**
 * İyzico Checkout Form HTML içeriğini (<script> etiketlerini çalıştırarak)
 * güvenli bir kapsayıcı içine yerleştirir.
 */
function IyzicoFormHost({ html }) {
  const containerRef = useRef(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !html) return;
    el.innerHTML = html;

    // İyzico'nun döndürdüğü <script> etiketlerini çalıştır
    const scripts = Array.from(el.querySelectorAll('script'));
    scripts.forEach((oldScript) => {
      const newScript = document.createElement('script');
      Array.from(oldScript.attributes).forEach((attr) =>
        newScript.setAttribute(attr.name, attr.value)
      );
      newScript.text = oldScript.text;
      oldScript.parentNode?.replaceChild(newScript, oldScript);
    });
  }, [html]);

  return <div ref={containerRef} className="w-full" />;
}

/*
 * Bu cihazın başlattığı, henüz sonuçlanmamış online ödeme (iptal anahtarıyla birlikte).
 * Sayfa yenilense ya da iyzico dönüşüyle yeniden açılsa da "Ödemeyi İptal Et" çıkabilsin diye saklanır.
 */
const pendingKey = (qrToken) => `qrmenu:pendingPayment:${qrToken}`;

function readPending(qrToken) {
  if (!qrToken) return null;
  try {
    const value = JSON.parse(localStorage.getItem(pendingKey(qrToken)) || 'null');
    if (!value?.paymentId || !value?.cancelKey) return null;
    if (value.expiresAt && new Date(value.expiresAt).getTime() <= Date.now()) {
      localStorage.removeItem(pendingKey(qrToken));
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

function writePending(qrToken, value) {
  if (!qrToken) return;
  try {
    if (value) localStorage.setItem(pendingKey(qrToken), JSON.stringify(value));
    else localStorage.removeItem(pendingKey(qrToken));
  } catch {
    // Gizli sekme vb.: saklanamazsa yalnızca bu sayfa açıkken iptal edilebilir
  }
}

/*
 * Online ödemede alıcı bilgisi (iyzico zorunlu tutar). "Bu cihazda hatırla" işaretliyse
 * yalnızca bu tarayıcıda saklanır; sunucuya ayrıca kaydedilmez. Kutucuk kaldırılınca silinir.
 */
const BUYER_KEY = 'qrmenu:buyer';
const EMPTY_BUYER = { name: '', surname: '', email: '', phone: '' };
const PERSON_NAME_RE = /^\p{L}[\p{L}\p{M}\s'’.-]*$/u;
const TR_MOBILE_RE = /^(?:\+90|0090|90|0)?(5\d{9})$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readSavedBuyer() {
  try {
    const v = JSON.parse(localStorage.getItem(BUYER_KEY) || 'null');
    if (!v || typeof v !== 'object') return null;
    return {
      name: String(v.name || ''),
      surname: String(v.surname || ''),
      email: String(v.email || ''),
      phone: String(v.phone || ''),
    };
  } catch {
    return null;
  }
}

function writeSavedBuyer(value) {
  try {
    if (value) localStorage.setItem(BUYER_KEY, JSON.stringify(value));
    else localStorage.removeItem(BUYER_KEY);
  } catch {
    // Gizli sekme vb.: saklanamazsa her ödemede yeniden girilir
  }
}

/** Sunucudaki kurallarla aynı; hata yoksa boş metin döner. */
function validateBuyerField(field, raw) {
  const v = String(raw || '').trim();
  if (field === 'name' || field === 'surname') {
    const label = field === 'name' ? 'Ad' : 'Soyad';
    if (!v) return `${label} zorunludur.`;
    if (v.length > 60) return `${label} en fazla 60 karakter olabilir.`;
    if (!PERSON_NAME_RE.test(v)) return `${label} yalnızca harf, boşluk, kesme ve tire içerebilir.`;
    return '';
  }
  if (field === 'email') {
    if (!v) return 'E-posta zorunludur.';
    if (v.length > 100 || !EMAIL_RE.test(v)) return 'Geçerli bir e-posta adresi girin.';
    return '';
  }
  if (field === 'phone') {
    if (!v) return 'Telefon zorunludur.';
    if (!TR_MOBILE_RE.test(v.replace(/[\s().-]/g, ''))) {
      return 'Telefonu 05XX XXX XX XX biçiminde, cep numarası olarak girin.';
    }
    return '';
  }
  return '';
}

const BUYER_FIELDS = [
  { id: 'name', label: 'Ad', type: 'text', autoComplete: 'given-name', inputMode: 'text', autoCapitalize: 'words' },
  { id: 'surname', label: 'Soyad', type: 'text', autoComplete: 'family-name', inputMode: 'text', autoCapitalize: 'words' },
  { id: 'email', label: 'E-posta', type: 'email', autoComplete: 'email', inputMode: 'email', autoCapitalize: 'none' },
  {
    id: 'phone',
    label: 'Cep telefonu',
    type: 'tel',
    autoComplete: 'tel',
    inputMode: 'tel',
    autoCapitalize: 'none',
    placeholder: '05XX XXX XX XX',
  },
];

export default function PaymentTab({
  session,
  orders = [],
  payments = [],
  currency = 'TRY',
  restaurantName,
  allowOnlinePayment = true,
  allowCashPayment = true,
  onInitOnlinePayment,
  onRequestCashOrBill,
}) {
  const remaining = session?.remainingAmount || 0;
  const totalAmount = session?.totalAmount || 0;
  const paidAmount = session?.paidAmount || 0;

  const [splitMode, setSplitMode] = useState('full'); // 'full' | 'half' | 'third' | 'custom'
  const [customTl, setCustomTl] = useState('');
  const [tipPercent, setTipPercent] = useState(0); // 0, 5, 10, 15
  const [loadingCheckout, setLoadingCheckout] = useState(false);
  const [checkoutData, setCheckoutData] = useState(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [kvkkOpen, setKvkkOpen] = useState(false);

  // Kartla ödeme seçilince açılan alıcı bilgisi formu
  const [cardFormOpen, setCardFormOpen] = useState(false);
  const [savedBuyer] = useState(() => readSavedBuyer());
  const [buyer, setBuyer] = useState(() => savedBuyer || EMPTY_BUYER);
  const [rememberBuyer, setRememberBuyer] = useState(() => Boolean(savedBuyer));
  const [buyerErrors, setBuyerErrors] = useState({});
  const [buyerFormError, setBuyerFormError] = useState('');
  const fieldRefs = useRef({});

  const { qrToken } = useParams();
  const [pending, setPendingState] = useState(() => readPending(qrToken));
  const [cancelling, setCancelling] = useState(false);
  const [pendingNotice, setPendingNotice] = useState(''); // iptal sonrası kısa bilgi

  const setPending = (value) => {
    writePending(qrToken, value);
    setPendingState(value);
  };

  // Bekleyen ödeme sonuçlandıysa (ödendi, başarısız, süresi doldu) saklanan kaydı temizle.
  // Ödenen tutar değiştiğinde (socket güncellemesi) yeniden sorulur.
  const pendingId = pending?.paymentId;
  useEffect(() => {
    if (!pendingId || !qrToken) return undefined;
    let ignore = false;
    publicApi
      .getPaymentStatus(qrToken, pendingId)
      .then((p) => {
        if (!ignore && p?.status !== 'pending') {
          writePending(qrToken, null);
          setPendingState(null);
          setCheckoutData(null);
          setCheckoutOpen(false);
        }
      })
      .catch((err) => {
        if (!ignore && err.status === 404) {
          writePending(qrToken, null);
          setPendingState(null);
        }
      });
    return () => {
      ignore = true;
    };
  }, [qrToken, pendingId, paidAmount]);

  // Ödenecek ana tutar (kuruş). 1/2 ve 1/3 toplam hesap üzerinden bölünür; böylece ilk kişi
  // ödedikten sonra pay küçülmez. Yukarı yuvarlanır ki son kişiye 1 kuruş artmasın.
  // Pay en az 1 TL'dir ama hiçbir zaman kalan tutarı aşmaz.
  const share = (parts) => Math.min(remaining, Math.max(100, Math.ceil(totalAmount / parts)));
  let payAmount = remaining;
  if (splitMode === 'half') payAmount = share(2);
  else if (splitMode === 'third') payAmount = share(3);
  else if (splitMode === 'custom') {
    const parsed = Math.round(Number(String(customTl).replace(',', '.')) * 100);
    payAmount = Number.isFinite(parsed) && parsed > 0 ? Math.min(remaining, parsed) : 0;
  }

  const tipAmount = Math.round((payAmount * tipPercent) / 100);
  const totalCharged = payAmount + tipAmount;

  const handleBuyerChange = (field, value) => {
    setBuyer((b) => ({ ...b, [field]: value }));
    // Hata gösterilen alan düzelince hata hemen kalksın
    if (buyerErrors[field] && !validateBuyerField(field, value)) {
      setBuyerErrors((e) => ({ ...e, [field]: '' }));
    }
  };

  const handleBuyerBlur = (field) => {
    setBuyerErrors((e) => ({ ...e, [field]: validateBuyerField(field, buyer[field]) }));
  };

  const handleRememberChange = (checked) => {
    setRememberBuyer(checked);
    if (!checked) writeSavedBuyer(null);
  };

  const handleStartOnlinePayment = async () => {
    if (payAmount <= 0 || loadingCheckout) return;

    const errors = Object.fromEntries(BUYER_FIELDS.map((f) => [f.id, validateBuyerField(f.id, buyer[f.id])]));
    setBuyerErrors(errors);
    const firstInvalid = BUYER_FIELDS.find((f) => errors[f.id]);
    if (firstInvalid) {
      setBuyerFormError('Kartla ödeme için işaretli alanları düzeltin.');
      fieldRefs.current[firstInvalid.id]?.focus();
      return;
    }
    setBuyerFormError('');

    const cleanBuyer = {
      name: buyer.name.trim(),
      surname: buyer.surname.trim(),
      email: buyer.email.trim(),
      phone: buyer.phone.trim(),
    };
    writeSavedBuyer(rememberBuyer ? cleanBuyer : null);

    setLoadingCheckout(true);
    try {
      const data = await onInitOnlinePayment({
        amount: payAmount,
        tipAmount,
        buyer: cleanBuyer,
      });
      if (data) {
        setCheckoutData(data);
        setCheckoutOpen(true);
        setPendingNotice('');
        if (data.cancelKey) {
          setPending({
            paymentId: data.paymentId,
            cancelKey: data.cancelKey,
            expiresAt: data.expiresAt,
            totalCharged: data.totalCharged,
          });
        }
      }
    } finally {
      setLoadingCheckout(false);
    }
  };

  const handleCancelPending = async () => {
    if (!pending || cancelling) return;
    setCancelling(true);
    try {
      const res = await publicApi.cancelPayment(qrToken, pending.paymentId, pending.cancelKey);
      setPendingNotice(
        res?.status === 'cancelled'
          ? 'Ödeme iptal edildi. İsterseniz yeniden ödeme başlatabilirsiniz.'
          : res?.status === 'success'
            ? 'Bu ödeme zaten alınmış; iptal edilmedi.'
            : 'Bu ödeme zaten sonuçlanmış. Yeniden ödeme başlatabilirsiniz.'
      );
      setPending(null);
      setCheckoutData(null);
      setCheckoutOpen(false);
    } catch (err) {
      if (err.status === 403 || err.status === 404) {
        setPending(null);
        setPendingNotice('Bu ödeme bu cihazdan iptal edilemiyor. Lütfen personele başvurun.');
      } else {
        setPendingNotice(err.message || 'Ödeme iptal edilemedi, tekrar deneyin.');
      }
    } finally {
      setCancelling(false);
    }
  };

  if (!session || totalAmount === 0) {
    return (
      <div className="px-4 pt-6 pb-28">
        <div className="bg-card rounded-3xl border border-line/80 p-8 text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-muted text-ink-faint flex items-center justify-center mx-auto">
            <Receipt className="w-6 h-6" />
          </div>
          <h2 className="text-base font-extrabold text-ink">Açık Hesap Bulunmuyor</h2>
          <p className="text-xs text-ink-faint">
            Sipariş verdiğinizde masa adisyonunuz ve online ödeme seçenekleriniz burada görünecektir.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="px-4 pt-4 pb-28 space-y-5">
      {/* Adisyon Özet Kartı */}
      <div className="bg-card border border-line text-ink rounded-3xl p-5 shadow-lg space-y-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-ink-faint">
            Masa Adisyonu
          </span>
          {remaining === 0 ? (
            <span className="inline-flex items-center gap-1 text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 px-3 py-1 rounded-full">
              <CheckCircle2 className="w-3.5 h-3.5" /> Tamamı Ödendi
            </span>
          ) : (
            <span className="text-xs font-semibold bg-amber-50 text-amber-700 px-3 py-1 rounded-full">
              Ödeme Bekliyor
            </span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2 pt-1">
          <div className="bg-muted rounded-2xl p-3">
            <p className="text-[11px] text-ink-faint">Toplam</p>
            <p className="text-sm font-extrabold mt-0.5">{formatKurus(totalAmount, currency)}</p>
          </div>
          <div className="bg-muted rounded-2xl p-3">
            <p className="text-[11px] text-ink-faint">Ödenen</p>
            <p className="text-sm font-extrabold text-emerald-600 mt-0.5">
              {formatKurus(paidAmount, currency)}
            </p>
          </div>
          <div className="bg-brand-50 border border-brand-200 rounded-2xl p-3">
            <p className="text-[11px] text-brand-700">Kalan</p>
            <p className="text-sm font-extrabold text-ink mt-0.5">
              {formatKurus(remaining, currency)}
            </p>
          </div>
        </div>
      </div>

      {/* Kalan Tutar Varsa Ödeme Seçenekleri */}
      {remaining > 0 && (
        <div className="bg-card rounded-3xl border border-line/80 p-5 space-y-5">
          {/* Hesabı Böl / Tutar Seçimi */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-ink flex items-center gap-1.5">
                <Split className="w-4 h-4 text-brand-700" />
                <span>Ödenecek Tutar</span>
              </h3>
              <span className="text-xs text-ink-faint">Hesabı bölebilirsiniz</span>
            </div>

            <div className="grid grid-cols-4 gap-2">
              {[
                { id: 'full', label: 'Tamamı' },
                { id: 'half', label: '1/2 Yarısı' },
                { id: 'third', label: '1/3 Üçte Biri' },
                { id: 'custom', label: 'Özel Tutar' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSplitMode(opt.id)}
                  className={`py-2.5 px-2 rounded-2xl text-xs font-bold border transition ${
                    splitMode === opt.id
                      ? 'bg-brand-700 text-white border-brand-600'
                      : 'bg-app text-ink-soft border-line hover:border-ink-faint/50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {splitMode === 'custom' && (
              <div className="pt-1">
                <input
                  type="number"
                  min="1"
                  step="0.5"
                  value={customTl}
                  onChange={(e) => setCustomTl(e.target.value)}
                  placeholder={`Ödenecek tutarı girin (Maks: ${(remaining / 100).toFixed(2)} TL)`}
                  className="w-full rounded-2xl border border-line bg-app px-4 py-2.5 text-base font-semibold text-ink focus:bg-card focus:border-brand-500 focus:outline-none"
                />
              </div>
            )}
          </div>

          {/* Bahşiş Seçimi */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-ink flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-amber-500" />
                <span>Bahşiş Ekle</span>
              </h3>
              {tipAmount > 0 && (
                <span className="text-xs font-bold text-emerald-700">
                  +{formatKurus(tipAmount, currency)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-4 gap-2">
              {[0, 5, 10, 15].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setTipPercent(pct)}
                  className={`py-2 rounded-2xl text-xs font-bold border transition ${
                    tipPercent === pct
                      ? 'bg-brand-700 text-white border-brand-600'
                      : 'bg-app text-ink-soft border-line'
                  }`}
                >
                  {pct === 0 ? 'Yok' : `%${pct}`}
                </button>
              ))}
            </div>
          </div>

          {/* Online Kredi Kartı (İyzico) & Nakit Butonları */}
          <div className="space-y-2.5 pt-1">
            {pendingNotice && (
              <p role="status" className="text-xs font-semibold text-ink-soft bg-muted rounded-2xl px-4 py-3">
                {pendingNotice}
              </p>
            )}

            {allowOnlinePayment && pending && (
              <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-3">
                <p className="text-xs font-semibold text-amber-800">
                  Başlattığınız {pending.totalCharged ? `${formatKurus(pending.totalCharged, currency)} tutarlı ` : ''}kart
                  ödemesi henüz tamamlanmadı. Ödemeyi yarıda bıraktıysanız iptal edip yeniden başlatabilirsiniz.
                </p>
                <div className="flex gap-2">
                  {checkoutData && (
                    <button
                      type="button"
                      onClick={() => setCheckoutOpen(true)}
                      className="flex-1 bg-brand-700 hover:bg-brand-800 text-white font-bold py-3 rounded-2xl text-xs transition"
                    >
                      Ödemeye Dön
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={cancelling}
                    onClick={handleCancelPending}
                    className="flex-1 bg-card hover:bg-muted disabled:opacity-60 text-rose-700 border border-rose-200 font-bold py-3 rounded-2xl text-xs inline-flex items-center justify-center gap-1.5 transition"
                  >
                    {cancelling && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Ödemeyi İptal Et
                  </button>
                </div>
              </div>
            )}

            {allowOnlinePayment && !pending && !cardFormOpen && (
              <button
                type="button"
                disabled={payAmount <= 0}
                onClick={() => setCardFormOpen(true)}
                className="w-full bg-brand-700 hover:bg-brand-800 disabled:opacity-50 text-white font-bold py-4 px-5 rounded-2xl shadow-lg shadow-brand-600/25 flex items-center justify-between transition active:scale-[0.99]"
              >
                <div className="flex items-center gap-2.5">
                  <CreditCard className="w-5 h-5" />
                  <span>Kredi / Banka Kartı ile Öde</span>
                </div>
                <span className="font-extrabold">{formatKurus(totalCharged, currency)}</span>
              </button>
            )}

            {allowOnlinePayment && !pending && cardFormOpen && (
              <form
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  handleStartOnlinePayment();
                }}
                className="rounded-2xl border border-line p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-extrabold text-ink flex items-center gap-1.5">
                      <CreditCard className="w-4 h-4 text-brand-700" />
                      <span>Kartla ödeme bilgileri</span>
                    </h3>
                    <p className="text-[11px] text-ink-faint mt-0.5">
                      Ödeme kuruluşu iyzico, kartla ödemede bu bilgileri zorunlu istiyor.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCardFormOpen(false);
                      setBuyerErrors({});
                      setBuyerFormError('');
                    }}
                    aria-label="Kartla ödemeden vazgeç"
                    className="w-8 h-8 shrink-0 rounded-full bg-muted text-ink-soft flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {BUYER_FIELDS.map((f) => {
                    const error = buyerErrors[f.id];
                    const inputId = `buyer-${f.id}`;
                    return (
                      <div key={f.id} className={f.id === 'name' || f.id === 'surname' ? '' : 'col-span-2'}>
                        <label htmlFor={inputId} className="block text-xs font-semibold text-ink-soft mb-1">
                          {f.label}
                        </label>
                        <input
                          id={inputId}
                          ref={(el) => {
                            fieldRefs.current[f.id] = el;
                          }}
                          type={f.type}
                          name={f.autoComplete}
                          autoComplete={f.autoComplete}
                          inputMode={f.inputMode}
                          autoCapitalize={f.autoCapitalize}
                          spellCheck={false}
                          placeholder={f.placeholder}
                          maxLength={f.id === 'email' ? 100 : f.id === 'phone' ? 20 : 60}
                          value={buyer[f.id]}
                          onChange={(e) => handleBuyerChange(f.id, e.target.value)}
                          onBlur={() => handleBuyerBlur(f.id)}
                          aria-invalid={error ? 'true' : 'false'}
                          aria-describedby={error ? `${inputId}-error` : undefined}
                          className={`w-full rounded-2xl border bg-app px-4 py-2.5 text-base font-semibold text-ink focus:bg-card focus:outline-none ${
                            error ? 'border-rose-200 focus:border-rose-200' : 'border-line focus:border-brand-500'
                          }`}
                        />
                        {error && (
                          <p id={`${inputId}-error`} className="text-xs font-semibold text-rose-700 mt-1">
                            {error}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                <label className="flex items-start gap-2 text-xs text-ink-soft cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberBuyer}
                    onChange={(e) => handleRememberChange(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-brand-600"
                  />
                  <span>
                    Bilgilerimi bu cihazda hatırla
                    <span className="block text-[11px] text-ink-faint">
                      Yalnızca bu tarayıcıda saklanır; kutucuğu kaldırınca silinir.
                    </span>
                  </span>
                </label>

                {buyerFormError && (
                  <p role="alert" className="text-xs font-semibold text-rose-700">
                    {buyerFormError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={payAmount <= 0 || loadingCheckout}
                  className="w-full bg-brand-700 hover:bg-brand-800 disabled:opacity-50 text-white font-bold py-4 px-5 rounded-2xl shadow-lg shadow-brand-600/25 flex items-center justify-between transition active:scale-[0.99]"
                >
                  <div className="flex items-center gap-2.5">
                    {loadingCheckout ? <Loader2 className="w-5 h-5 animate-spin" /> : <CreditCard className="w-5 h-5" />}
                    <span>{loadingCheckout ? 'İyzico Hazırlanıyor...' : 'Kartla Ödemeye Geç'}</span>
                  </div>
                  <span className="font-extrabold">{formatKurus(totalCharged, currency)}</span>
                </button>
              </form>
            )}

            {allowCashPayment && (
              <button
                type="button"
                onClick={() => onRequestCashOrBill('request_cash_payment')}
                className="w-full bg-muted hover:bg-line text-ink font-bold py-3.5 px-5 rounded-2xl flex items-center justify-center gap-2 text-xs transition"
              >
                <Banknote className="w-4 h-4 text-emerald-600" />
                <span>Masaya Nakit / Fiziksel POS İste</span>
              </button>
            )}

            <p className="text-[11px] text-ink-faint text-center flex items-center justify-center gap-1 pt-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>256-bit SSL ve iyzico Korumalı Ödeme altyapısı</span>
            </p>

            {allowOnlinePayment && (
              <p className="text-[11px] text-center">
                <button
                  type="button"
                  onClick={() => setKvkkOpen(true)}
                  className="text-brand-700 font-semibold underline underline-offset-2"
                >
                  Kişisel verilerin işlenmesine ilişkin aydınlatma metni
                </button>
              </p>
            )}
          </div>
        </div>
      )}

      {/* Adisyon Kalem Dökümü */}
      <div className="bg-card rounded-3xl border border-line/80 p-5 space-y-3">
        <h3 className="text-sm font-extrabold text-ink">Adisyon Kalemleri</h3>
        <div className="divide-y divide-line text-xs">
          {orders
            .filter((o) => o.status !== 'cancelled')
            .flatMap((o) => o.items || [])
            .map((item, idx) => (
              <div key={item._id || idx} className="py-2.5 flex items-center justify-between">
                <div>
                  <span className="font-bold text-ink">{item.quantity}x </span>
                  <span className="text-ink-soft">{item.name}</span>
                </div>
                <span className="font-semibold text-ink">
                  {formatKurus(item.lineTotal, currency)}
                </span>
              </div>
            ))}
        </div>

        {payments.length > 0 && (
          <div className="pt-3 border-t border-line/80 space-y-1.5">
            <p className="text-xs font-bold text-ink-soft">Alınan Ödemeler</p>
            {payments.map((p, idx) => (
              <div key={p._id || idx} className="flex items-center justify-between text-xs text-emerald-700">
                <span>
                  {p.method === 'online_card' ? 'Online Kart (iyzico)' : p.method === 'cash' ? 'Nakit' : 'POS Kart'}{' '}
                  • {formatTimeTR(p.paidAt)}
                </span>
                <span className="font-bold">-{formatKurus(p.amount - (p.refundedAmount || 0), currency)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal
        open={kvkkOpen}
        onClose={() => setKvkkOpen(false)}
        title="Aydınlatma metni"
        subtitle="Kişisel verilerin işlenmesi"
        widthClass="max-w-lg"
      >
        <KvkkNotice restaurantName={restaurantName} />
      </Modal>

      {/* İyzico Checkout Form Modal */}
      {/* Kapatılınca DOM'dan kaldırılmaz, gizlenir: "Ödemeye Dön" ile iyzico formu yeniden yüklenmeden açılır */}
      {checkoutData && (
        <div className={`fixed inset-0 z-50 ${checkoutOpen ? 'flex' : 'hidden'} items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4`}>
          <div className="w-full max-w-lg bg-card rounded-t-[2rem] sm:rounded-[2rem] max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-line">
              <div>
                <h3 className="text-sm font-extrabold text-ink">Online Güvenli Ödeme</h3>
                <p className="text-xs text-ink-faint">
                  Ödenecek Tutar: {formatKurus(checkoutData.totalCharged, currency)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutOpen(false)}
                aria-label="Ödeme formunu kapat"
                className="w-9 h-9 rounded-full bg-muted text-ink-soft flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto">
              <div id="iyzipay-checkout-form" className="responsive" />
              <IyzicoFormHost html={checkoutData.checkoutFormContent} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
