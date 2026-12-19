import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import Modal from './ui/Modal.jsx';
import { useToast } from './ui/ToastProvider.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { authApi } from '../lib/api.js';
import { Field, inputClass, inputErrorClass, primaryBtn, secondaryBtn } from '../pages/Admin/menu/menuUi.jsx';
import { passwordError, userErrorMessage } from '../pages/Admin/users/userUtils.js';

const FORM_ID = 'change-password-form';

/** Giriş yapmış kullanıcının kendi şifresini değiştirmesi. */
export default function ChangePasswordModal({ open, onClose }) {
  const { updateToken } = useAuth();
  const { toast } = useToast();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCurrent('');
    setPassword('');
    setRepeat('');
    setErrors({});
  }, [open]);

  const validate = () => {
    const next = {};
    if (!current) next.current = 'Mevcut şifrenizi yazın.';
    const pw = passwordError(password);
    if (pw) next.password = pw;
    if (repeat !== password) next.repeat = 'Şifreler aynı değil.';
    return next;
  };

  const clearError = (key) => {
    if (errors[key]) setErrors((er) => ({ ...er, [key]: undefined }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const next = validate();
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const { token } = await authApi.changePassword({ currentPassword: current, newPassword: password });
      updateToken(token);
      toast({ title: 'Şifreniz değiştirildi', variant: 'success' });
      onClose();
    } catch (err) {
      if (err?.code === 'INVALID_PASSWORD') setErrors({ current: 'Mevcut şifre hatalı.' });
      else if (err?.code === 'VALIDATION_ERROR') setErrors({ password: userErrorMessage(err) });
      else toast({ title: 'Şifre değiştirilemedi', description: userErrorMessage(err), variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const fieldClass = (key) => `${inputClass} ${errors[key] ? inputErrorClass : ''}`;

  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      title="Şifremi Değiştir"
      footer={
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onClose} disabled={busy} className={secondaryBtn}>
            Vazgeç
          </button>
          <button type="submit" form={FORM_ID} disabled={busy} className={primaryBtn}>
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            Şifreyi Değiştir
          </button>
        </div>
      }
    >
      <form id={FORM_ID} onSubmit={handleSubmit} noValidate className="space-y-4">
        <p className="text-sm text-ink-soft">Diğer cihazlardaki açık oturumlarınız kapanır; bu cihazda oturumunuz açık kalır.</p>
        <Field id="change-password-current" label="Mevcut şifre" error={errors.current}>
          <input
            id="change-password-current"
            data-autofocus
            type="password"
            value={current}
            onChange={(e) => {
              setCurrent(e.target.value);
              clearError('current');
            }}
            autoComplete="current-password"
            maxLength={72}
            aria-invalid={!!errors.current}
            aria-describedby={errors.current ? 'change-password-current-error' : undefined}
            className={fieldClass('current')}
          />
        </Field>
        <Field id="change-password-new" label="Yeni şifre" hint="En az 8 karakter." error={errors.password}>
          <input
            id="change-password-new"
            type="password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              clearError('password');
            }}
            onBlur={() => setErrors((er) => ({ ...er, password: password ? passwordError(password) : undefined }))}
            autoComplete="new-password"
            maxLength={72}
            aria-invalid={!!errors.password}
            aria-describedby={errors.password ? 'change-password-new-error' : undefined}
            className={fieldClass('password')}
          />
        </Field>
        <Field id="change-password-repeat" label="Yeni şifre (tekrar)" error={errors.repeat}>
          <input
            id="change-password-repeat"
            type="password"
            value={repeat}
            onChange={(e) => {
              setRepeat(e.target.value);
              clearError('repeat');
            }}
            autoComplete="new-password"
            maxLength={72}
            aria-invalid={!!errors.repeat}
            aria-describedby={errors.repeat ? 'change-password-repeat-error' : undefined}
            className={fieldClass('repeat')}
          />
        </Field>
      </form>
    </Modal>
  );
}
