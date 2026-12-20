import React, { useState } from 'react';
import { Link } from 'react-router';
import { KeyRound, Loader2, Send } from 'lucide-react';
import { authApi } from '../lib/api.js';

const inputClass =
  'w-full rounded-2xl bg-muted border border-line px-4 py-3 text-sm text-ink placeholder:text-ink-faint focus:border-brand-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40';

/** "Şifremi unuttum": e-postaya sıfırlama bağlantısı ister. Hesabın varlığı belli edilmez. */
export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [sentMessage, setSentMessage] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    const value = email.trim().toLowerCase();
    if (!value || !/^\S+@\S+\.\S+$/.test(value)) {
      setError('Geçerli bir e-posta adresi girin.');
      return;
    }
    setSubmitting(true);
    try {
      await authApi.forgotPassword({ email: value });
      setSentMessage(
        'Bu e-postaya kayıtlı bir hesap varsa şifre sıfırlama bağlantısı gönderdik. Bağlantı 30 dakika geçerlidir; gelen kutunuzu ve istenmeyen klasörünü kontrol edin.'
      );
    } catch (err) {
      setError(err.message || 'İstek gönderilemedi. Lütfen tekrar deneyin.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-app text-ink flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-brand-700 text-white flex items-center justify-center mx-auto">
            <KeyRound className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-ink">Şifremi Unuttum</h1>
            <p className="text-sm text-ink-soft mt-1">Hesabınızın e-postasını yazın, sıfırlama bağlantısı gönderelim.</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} noValidate className="bg-card border border-line rounded-3xl p-6 shadow-sm space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="forgot-email" className="block text-sm font-medium text-ink-soft">
              E-posta
            </label>
            <input
              id="forgot-email"
              type="email"
              autoComplete="username"
              inputMode="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError('');
              }}
              className={inputClass}
              placeholder="ornek@restoran.com"
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3">
              {error}
            </p>
          )}

          {sentMessage && (
            <p role="status" className="text-sm text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3">
              {sentMessage}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full bg-brand-700 hover:bg-brand-800 disabled:opacity-60 text-white font-bold text-sm py-3 rounded-2xl inline-flex items-center justify-center gap-2 transition"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>{submitting ? 'Gönderiliyor…' : sentMessage ? 'Bağlantıyı Yeniden Gönder' : 'Bağlantı Gönder'}</span>
          </button>
        </form>

        <p className="text-center">
          <Link to="/login" className="text-sm text-ink-faint hover:text-ink-soft transition">
            Giriş ekranına dön
          </Link>
        </p>
      </div>
    </div>
  );
}
