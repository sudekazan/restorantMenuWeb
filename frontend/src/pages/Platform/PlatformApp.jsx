import React, { useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router';
import { Building2, KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import ChangePasswordModal from '../../components/ChangePasswordModal.jsx';
import { ROLE_LABELS } from '../../lib/format.js';
import RestaurantsSection from './RestaurantsSection.jsx';

const SECTIONS = [{ path: 'restaurants', label: 'Restoranlar', icon: Building2, element: <RestaurantsSection /> }];

function navClass({ isActive }) {
  return `shrink-0 inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-sm font-semibold whitespace-nowrap transition ${
    isActive ? 'bg-brand-50 text-brand-700' : 'text-ink-soft hover:text-ink hover:bg-muted'
  }`;
}

/** Platform yönetimi (super_admin): restoran açma, askıya alma ve ilk admin ekleme. */
export default function PlatformApp() {
  const { user, logout } = useAuth();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const fallback = SECTIONS[0].path;

  const nav = SECTIONS.map(({ path, label, icon: Icon }) => (
    <NavLink key={path} to={`/platform/${path}`} className={navClass}>
      <Icon className="w-4 h-4" aria-hidden="true" />
      <span>{label}</span>
    </NavLink>
  ));

  return (
    <div className="h-[100dvh] overflow-hidden bg-app text-ink flex flex-col">
      <header className="shrink-0 z-30 bg-card border-b border-line">
        <div className="px-4 lg:px-6 py-3 flex items-center gap-3">
          <div className="flex items-center gap-3 min-w-0 mr-auto">
            <div className="w-10 h-10 rounded-2xl bg-brand-700 text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-ink truncate">Platform Yönetimi</p>
              <p className="text-xs text-ink-soft truncate">
                {user?.name} · {ROLE_LABELS[user?.role] || user?.role}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPasswordOpen(true)}
            title="Şifremi değiştir"
            aria-label="Şifremi değiştir"
            className="w-10 h-10 rounded-xl flex items-center justify-center text-ink-soft hover:text-ink hover:bg-muted transition"
          >
            <KeyRound className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={logout}
            title="Çıkış yap"
            aria-label="Çıkış yap"
            className="w-10 h-10 rounded-xl flex items-center justify-center text-ink-soft hover:text-ink hover:bg-muted transition"
          >
            <LogOut className="w-5 h-5" />
          </button>
        </div>

        {/* Mobil / tablet: yatay sekme çubuğu */}
        <nav aria-label="Platform bölümleri" className="lg:hidden flex gap-1 overflow-x-auto px-4 pb-2">
          {nav}
        </nav>
      </header>
      <ChangePasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />

      <div className="flex-1 min-h-0 flex">
        {/* Masaüstü: sol gezinme */}
        <aside className="hidden lg:flex w-60 shrink-0 flex-col gap-1 bg-card border-r border-line p-3 overflow-y-auto">
          <nav aria-label="Platform bölümleri" className="flex flex-col gap-1">
            {nav}
          </nav>
        </aside>

        <main className="flex-1 min-w-0 overflow-y-auto">
          <div className="max-w-5xl mx-auto px-4 lg:px-6 py-5">
            <Routes>
              <Route index element={<Navigate to={`/platform/${fallback}`} replace />} />
              {SECTIONS.map(({ path, element }) => (
                <Route key={path} path={path} element={element} />
              ))}
              <Route path="*" element={<Navigate to={`/platform/${fallback}`} replace />} />
            </Routes>
          </div>
        </main>
      </div>
    </div>
  );
}
