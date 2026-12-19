import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import Modal from '../../../components/ui/Modal.jsx';
import { useToast } from '../../../components/ui/ToastProvider.jsx';
import { adminApi } from '../../../lib/api.js';
import { formatDateTimeTR, formatKurus, PAYMENT_METHOD_LABELS, tableLabel } from '../../../lib/format.js';
import { Field, inputClass, inputErrorClass, primaryBtn, secondaryBtn } from '../menu/menuUi.jsx';

const NOTE_MIN = 5;
const NOTE_MAX = 500;

/** Ödemenin neden elle kontrol gerektirdiği. */
function describe(p) {
  if (p.status === 'refunding' && p.refundStuck) {
    return {
      title: 'İade takıldı',
      detail:
        p.method === 'online_card'
          ? 'İade sırasında sistem yarıda kesilmiş olabilir. iyzico panelinden iadenin yapılıp yapılmadığını kontrol edin.'
          : 'İade sırasında sistem yarıda kesilmiş olabilir. Paranın müşteriye geri verilip verilmediğini kontrol edin.',
    };
  }
  if (p.status === 'refund_failed') {
    return {
      title: 'İade yarım kaldı',
      detail: `${formatKurus(p.refundedAmount || 0)} iade edildi; kalanı iyzico panelinden kontrol edin ya da masa ekranından yeniden deneyin.`,
    };
  }
  return {
    title: 'Fazla ödeme',
    detail: `Hesap ödenmişken online ödeme alındı; ${formatKurus(p.overpaidAmount || 0)} müşteriye iade edilmeli.`,
  };
}

/**
 * "Çözüldü olarak işaretle" penceresi: ne yapıldığını anlatan not zorunlu.
 * Para durumu değişmez; ödeme yalnız bu listeden kalkar.
 */
function ResolveDialog({ payment, onClose, onResolved }) {
  const { toast } = useToast();
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const trimmed = note.trim();
    if (trimmed.length < NOTE_MIN) {
      setError(`Ne yaptığınızı en az ${NOTE_MIN} karakterle yazın.`);
      return;
    }
    setBusy(true);
    try {
      await adminApi.resolvePaymentAttention(payment._id, trimmed);
      toast({ title: 'Ödeme çözüldü olarak işaretlendi', variant: 'success', duration: 2500 });
      onResolved(payment._id);
    } catch (err) {
      // Zaten çözülmüş ya da artık uyarı gerektirmiyor: satırı yine de kaldır
      if (err?.status === 409) {
        toast({ title: 'Bu ödeme listeden kaldırıldı', description: err.message, variant: 'success' });
        onResolved(payment._id);
      } else {
        toast({ title: 'İşaretlenemedi', description: err?.message || 'Bir sorun oluştu. Lütfen tekrar deneyin.', variant: 'error' });
      }
    } finally {
      setBusy(false);
    }
  };

  const { title } = describe(payment);

  return (
    <Modal
      open
      onClose={busy ? undefined : onClose}
      title="Çözüldü olarak işaretle"
      subtitle={`${title} · ${tableLabel(payment.table)} · ${formatKurus(payment.amount + (payment.tipAmount || 0))}`}
      footer={
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onClose} disabled={busy} className={secondaryBtn}>
            Vazgeç
          </button>
          <button type="submit" form="attention-resolve-form" disabled={busy} className={primaryBtn}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            Çözüldü Olarak İşaretle
          </button>
        </div>
      }
    >
      <form id="attention-resolve-form" onSubmit={submit} className="space-y-3">
        <p className="text-sm text-ink-soft leading-relaxed">
          Ödemenin durumu ve tutarları değişmez; yalnız bu uyarı kapanır. Kim, ne zaman ve hangi notla kapattığı kaydedilir.
        </p>
        <Field id="attention-note" label="Ne yapıldı?" hint="Örn. iyzico panelinden iadenin yapıldığı görüldü." error={error}>
          <textarea
            id="attention-note"
            data-autofocus
            rows={3}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              if (error) setError('');
            }}
            maxLength={NOTE_MAX}
            aria-invalid={!!error}
            aria-describedby={error ? 'attention-note-error' : undefined}
            className={`${inputClass} resize-none ${error ? inputErrorClass : ''}`}
          />
        </Field>
      </form>
    </Modal>
  );
}

/**
 * Raporlar ekranının başında: takılı iade, yarım kalan iade ve fazla ödemeler.
 * Liste boşsa hiçbir şey göstermez.
 */
export default function PaymentAttention() {
  const [items, setItems] = useState([]);
  const [resolving, setResolving] = useState(null); // işaretlenecek ödeme

  useEffect(() => {
    let ignore = false;
    adminApi
      .listPaymentsNeedingAttention()
      .then((res) => {
        if (!ignore) setItems(Array.isArray(res) ? res : []);
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, []);

  const removeItem = (id) => {
    setItems((list) => list.filter((p) => p._id !== id));
    setResolving(null);
  };

  if (items.length === 0) return null;

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-3xl p-4 space-y-3">
      <h2 className="text-sm font-bold text-amber-900 flex items-center gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-600" />
        Kontrol gerektiren ödemeler ({items.length})
      </h2>
      <ul className="space-y-2">
        {items.map((p) => {
          const { title, detail } = describe(p);
          return (
            <li
              key={p._id}
              className="bg-card border border-amber-200/70 rounded-2xl px-3 py-2.5 flex flex-col sm:flex-row sm:items-start gap-2"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">
                  {title} · {tableLabel(p.table)} · {formatKurus(p.amount + (p.tipAmount || 0))}
                </p>
                <p className="text-xs text-ink-soft mt-0.5">{detail}</p>
                <p className="text-xs text-ink-faint mt-0.5">
                  {PAYMENT_METHOD_LABELS[p.method]}
                  {p.iyzico?.lastFourDigits && ` · **** ${p.iyzico.lastFourDigits}`}
                  {p.iyzico?.paymentId && ` · iyzico no: ${p.iyzico.paymentId}`}
                  {' · '}
                  {formatDateTimeTR(p.paidAt || p.updatedAt)}
                </p>
              </div>
              <button type="button" onClick={() => setResolving(p)} className={`${secondaryBtn} shrink-0 self-start`}>
                <CheckCircle2 className="w-4 h-4" />
                Çözüldü olarak işaretle
              </button>
            </li>
          );
        })}
      </ul>
      {resolving && <ResolveDialog payment={resolving} onClose={() => setResolving(null)} onResolved={removeItem} />}
    </div>
  );
}
