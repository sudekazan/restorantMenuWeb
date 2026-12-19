import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { adminApi } from '../../../lib/api.js';
import { formatDateTimeTR, formatKurus, PAYMENT_METHOD_LABELS, tableLabel } from '../../../lib/format.js';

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
 * Raporlar ekranının başında: takılı iade, yarım kalan iade ve fazla ödemeler.
 * Liste boşsa hiçbir şey göstermez.
 */
export default function PaymentAttention() {
  const [items, setItems] = useState([]);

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
            <li key={p._id} className="bg-card border border-amber-200/70 rounded-2xl px-3 py-2.5">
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
            </li>
          );
        })}
      </ul>
    </div>
  );
}
