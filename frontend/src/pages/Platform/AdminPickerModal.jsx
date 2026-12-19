import React from 'react';
import { ChevronRight } from 'lucide-react';
import Modal from '../../components/ui/Modal.jsx';
import { secondaryBtn } from '../Admin/menu/menuUi.jsx';

/** Restoranda birden çok yönetici varsa şifresi sıfırlanacak olanı seçtirir. onSelect(admin) çağrılır. */
export default function AdminPickerModal({ restaurant, admins, onClose, onSelect }) {
  return (
    <Modal
      open={!!restaurant}
      onClose={onClose}
      title="Yönetici Seçin"
      subtitle={restaurant ? `${restaurant.name} · şifresi sıfırlanacak yönetici` : undefined}
      footer={
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className={secondaryBtn}>
            Vazgeç
          </button>
        </div>
      }
    >
      <ul className="divide-y divide-line border border-line rounded-2xl">
        {admins.map((a) => (
          <li key={a._id}>
            <button
              type="button"
              onClick={() => onSelect(a)}
              className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-2xl"
            >
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-semibold text-ink truncate">{a.name}</span>
                <span className="block text-xs text-ink-soft truncate">
                  {a.email}
                  {a.isActive === false ? ' · Pasif' : ''}
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-ink-faint" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
