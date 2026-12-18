import React from 'react';
import { Link } from 'react-router-dom';
import { Compass, Home, LogIn } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-app text-center">
      <div className="w-16 h-16 rounded-3xl bg-muted text-ink-faint flex items-center justify-center mb-4">
        <Compass className="w-8 h-8" />
      </div>
      <h1 className="text-lg font-extrabold text-ink">Sayfa bulunamadı</h1>
      <p className="text-xs text-ink-faint max-w-xs mt-1">
        Aradığınız adres yok ya da taşınmış olabilir. QR kodu okuttuysanız masadaki kodu yeniden okutun.
      </p>
      <div className="mt-5 flex flex-col sm:flex-row gap-2.5">
        <Link
          to="/"
          className="inline-flex items-center justify-center gap-2 bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold px-5 py-3 rounded-2xl transition"
        >
          <Home className="w-4 h-4" />
          <span>Ana sayfaya dön</span>
        </Link>
        <Link
          to="/login"
          className="inline-flex items-center justify-center gap-2 bg-muted hover:bg-line text-ink text-xs font-bold px-5 py-3 rounded-2xl transition"
        >
          <LogIn className="w-4 h-4" />
          <span>Personel girişi</span>
        </Link>
      </div>
    </div>
  );
}
