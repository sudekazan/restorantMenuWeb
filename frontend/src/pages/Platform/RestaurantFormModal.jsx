import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import Modal from '../../components/ui/Modal.jsx';
import { Field, inputClass, inputErrorClass, primaryBtn, secondaryBtn } from '../Admin/menu/menuUi.jsx';

const EMPTY = { name: '', email: '', phone: '' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Yeni restoran penceresi. onSubmit(payload) Promise döner. */
export default function RestaurantFormModal({ open, onClose, onSubmit }) {
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(EMPTY);
    setErrors({});
  }, [open]);

  const set = (key, value) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const validate = () => {
    const next = {};
    const name = form.name.trim();
    if (name.length < 2 || name.length > 120) next.name = 'Restoran adı 2 ile 120 karakter arasında olmalı.';
    if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) next.email = 'Geçerli bir e-posta yazın.';
    if (form.phone.trim().length > 20) next.phone = 'Telefon en fazla 20 karakter olabilir.';
    return next;
  };

  const blurCheck = (key) => () => setErrors((er) => ({ ...er, [key]: validate()[key] }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    const next = validate();
    setErrors(next);
    if (Object.keys(next).length) return;

    const payload = { name: form.name.trim() };
    if (form.email.trim()) payload.email = form.email.trim();
    if (form.phone.trim()) payload.phone = form.phone.trim();

    setBusy(true);
    try {
      await onSubmit(payload);
    } finally {
      setBusy(false);
    }
  };

  const errProps = (key) => ({
    'aria-invalid': !!errors[key],
    'aria-describedby': errors[key] ? `restaurant-${key}-error` : undefined,
    className: `${inputClass} ${errors[key] ? inputErrorClass : ''}`,
  });

  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      title="Yeni Restoran"
      footer={
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onClose} disabled={busy} className={secondaryBtn}>
            Vazgeç
          </button>
          <button type="submit" form="restaurant-form" disabled={busy} className={primaryBtn}>
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            Restoranı Aç
          </button>
        </div>
      }
    >
      <form id="restaurant-form" onSubmit={handleSubmit} noValidate className="space-y-4">
        <Field id="restaurant-name" label="Restoran adı" hint="Kısa adres (slug) bu addan otomatik üretilir." error={errors.name}>
          <input
            id="restaurant-name"
            data-autofocus
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
            onBlur={blurCheck('name')}
            maxLength={120}
            autoComplete="off"
            {...errProps('name')}
          />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field id="restaurant-email" label="E-posta (isteğe bağlı)" error={errors.email}>
            <input
              id="restaurant-email"
              type="email"
              value={form.email}
              onChange={(e) => set('email', e.target.value)}
              onBlur={blurCheck('email')}
              autoComplete="off"
              {...errProps('email')}
            />
          </Field>
          <Field id="restaurant-phone" label="Telefon (isteğe bağlı)" error={errors.phone}>
            <input
              id="restaurant-phone"
              type="tel"
              value={form.phone}
              onChange={(e) => set('phone', e.target.value)}
              onBlur={blurCheck('phone')}
              maxLength={20}
              {...errProps('phone')}
            />
          </Field>
        </div>
      </form>
    </Modal>
  );
}
