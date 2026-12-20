import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Eye, EyeOff, KeyRound, Loader2 } from 'lucide-react';
import { authApi } from '../lib/api.js';
import { useToast } from '../components/ui/ToastProvider.jsx';
import { passwordError } from './Admin/users/userUtils.js';

const inputClass =
  'w-full rounded-2xl bg-muted border border-line px-4 py-3 text-sm text-ink focus:border-brand-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40';
const TOKEN_PATTERN = /^[a-f\d]{64}$/i;

/** E-postadaki bağlantıyla (/reset-password?token=...) yeni şifre konur. */
export default function ResetPassword() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const tokenLooksValid = TOKEN_PATTERN.test(token);

  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(
    tokenLooksValid ? '' : 'Şifre sıfırlama bağlantısı geçersiz. Lütfen yeni bir bağlantı isteyin.'
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || !tokenLooksValid) return;
    const pwError = passwordError(password);
    if (pwError) {
      setError(pwError);
      return;
    }
    if (repeat !== password) {
      setError('Şifreler aynı değil.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await authApi.resetPassword({ token, password });
      toast({
        title: 'Şifreniz değiştirildi',
        description: 'Yeni şifrenizle giriş yapabilirsiniz.',
        variant: 'success',
      });
      navigate('/login', { replace: true });
    } catch (err) {
      setError(err.message || 'Şifre değiştirilemedi. Lütfen tekrar deneyin.');
      setSubmitting(false);
    }
  };

  const clearError = () => {
    if (error && tokenLooksValid) setError('');
  };

  return (
    <div className="min-h-screen bg-app text-ink flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-brand-700 text-white flex items-center justify-center mx-auto">
            <KeyRound className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-ink">Yeni Şifre Belirle</h1>
            <p className="text-sm text-ink-soft mt-1">Şifreniz en az 8 karakter olmalı.</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} noValidate className="bg-card border border-line rounded-3xl p-6 shadow-sm space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="reset-password" className="block text-sm font-medium text-ink-soft">
              Yeni şifre
            </label>
            <div className="relative">
              <input
                id="reset-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={password}
                disabled={!tokenLooksValid}
                onChange={(e) => {
                  setPassword(e.target.value);
                  clearError();
                }}
                className={`${inputClass} pr-12 disabled:opacity-60`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Şifreyi gizle' : 'Şifreyi göster'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-xl flex items-center justify-center text-ink-soft hover:text-ink hover:bg-muted transition"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="reset-password-repeat" className="block text-sm font-medium text-ink-soft">
              Yeni şifre (tekrar)
            </label>
            <input
              id="reset-password-repeat"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={repeat}
              disabled={!tokenLooksValid}
              onChange={(e) => {
                setRepeat(e.target.value);
                clearError();
              }}
              className={`${inputClass} disabled:opacity-60`}
            />
          </div>

          {error && (
            <div role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 space-y-1">
              <p>{error}</p>
              {error.includes('bağlantı') && (
                <Link to="/forgot-password" className="inline-block font-semibold underline">
                  Yeni bağlantı iste
                </Link>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !tokenLooksValid}
            className="w-full bg-brand-700 hover:bg-brand-800 disabled:opacity-60 text-white font-bold text-sm py-3 rounded-2xl inline-flex items-center justify-center gap-2 transition"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{submitting ? 'Kaydediliyor…' : 'Şifreyi Kaydet'}</span>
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
