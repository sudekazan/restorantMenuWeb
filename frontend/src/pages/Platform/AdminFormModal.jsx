import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import Modal from '../../components/ui/Modal.jsx';
import { Field, inputClass, inputErrorClass, primaryBtn, secondaryBtn } from '../Admin/menu/menuUi.jsx';
import { passwordError } from '../Admin/users/userUtils.js';

const EMPTY = { name: '', email: '', password: '', phone: '' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Restorana "Yönetici" (admin) hesabı ekleme penceresi. onSubmit(payload) Promise döner. */
export default function AdminFormModal({ restaurant, onClose, onSubmit }) {
  const open = !!restaurant;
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
    if (name.length < 2 || name.length > 80) next.name = 'Ad 2 ile 80 karakter arasında olmalı.';
    if (!EMAIL_RE.test(form.email.trim())) next.email = 'Geçerli bir e-posta yazın.';
    const pw = passwordError(form.password);
    if (pw) next.password = pw;
    if (form.phone.trim().length > 20) next.phone = 'Telefon en fazla 20 karakter olabilir.';
    return next;
  };

  const blurCheck = (key) => () => setErrors((er) => ({ ...er, [key]: validate()[key] }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    const next = validate();
    setErrors(next);
    if (Object.keys(next).length) return;

    const payload = { name: form.name.trim(), email: form.email.trim(), password: form.password };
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
    'aria-describedby': errors[key] ? `admin-${key}-error` : undefined,
    className: `${inputClass} ${errors[key] ? inputErrorClass : ''}`,
  });

  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      title="Yönetici Ekle"
      subtitle={restaurant?.name}
      footer={
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onClose} disabled={busy} className={secondaryBtn}>
            Vazgeç
          </button>
          <button type="submit" form="platform-admin-form" disabled={busy} className={primaryBtn}>
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            Yönetici Ekle
          </button>
        </div>
      }
    >
      <form id="platform-admin-form" onSubmit={handleSubmit} noValidate className="space-y-4">
        <Field id="admin-name" label="Ad soyad" error={errors.name}>
          <input
            id="admin-name"
            data-autofocus
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
            onBlur={blurCheck('name')}
            maxLength={80}
            autoComplete="off"
            {...errProps('name')}
          />
        </Field>
        <Field id="admin-email" label="E-posta" hint="Yönetici bu adresle giriş yapar." error={errors.email}>
          <input
            id="admin-email"
            type="email"
            value={form.email}
            onChange={(e) => set('email', e.target.value)}
            onBlur={blurCheck('email')}
            autoComplete="off"
            {...errProps('email')}
          />
        </Field>
        <Field id="admin-password" label="Şifre" hint="En az 8 karakter. Yöneticiyle güvenli bir yoldan paylaşın." error={errors.password}>
          <input
            id="admin-password"
            type="password"
            value={form.password}
            onChange={(e) => set('password', e.target.value)}
            onBlur={blurCheck('password')}
            autoComplete="new-password"
            maxLength={72}
            {...errProps('password')}
          />
        </Field>
        <Field id="admin-phone" label="Telefon (isteğe bağlı)" error={errors.phone}>
          <input
            id="admin-phone"
            type="tel"
            value={form.phone}
            onChange={(e) => set('phone', e.target.value)}
            onBlur={blurCheck('phone')}
            maxLength={20}
            {...errProps('phone')}
          />
        </Field>
      </form>
    </Modal>
  );
}
