import React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router';
import { ToastProvider } from './components/ui/ToastProvider.jsx';
import { ADMIN_ROLES, AuthProvider, PLATFORM_ROLES, STAFF_ROLES } from './context/AuthContext.jsx';
import ProtectedRoute from './components/auth/ProtectedRoute.jsx';
import HomeLanding from './pages/HomeLanding.jsx';
import Login from './pages/Login.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import CustomerApp from './pages/CustomerMenu/CustomerApp.jsx';
import StaffApp from './pages/Staff/StaffApp.jsx';
import AdminApp from './pages/Admin/AdminApp.jsx';
import PlatformApp from './pages/Platform/PlatformApp.jsx';
import KvkkPage from './pages/KvkkPage.jsx';
import NotFound from './pages/NotFound.jsx';

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<HomeLanding />} />
            {/* 1. Müşteri Ekranı (Mobile-First & PWA) */}
            <Route path="/m/:qrToken" element={<CustomerApp />} />

            {/* Personel / Yönetici ortak giriş */}
            <Route path="/login" element={<Login />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />

            {/* KVKK aydınlatma metni (taslak) */}
            <Route path="/kvkk" element={<KvkkPage />} />

            {/* 2. Personel / Mutfak Kanban Ekranı */}
            <Route
              path="/staff/*"
              element={
                <ProtectedRoute roles={STAFF_ROLES}>
                  <StaffApp />
                </ProtectedRoute>
              }
            />

            {/* 3. Admin Paneli */}
            <Route
              path="/admin/*"
              element={
                <ProtectedRoute roles={ADMIN_ROLES}>
                  <AdminApp />
                </ProtectedRoute>
              }
            />

            {/* 4. Platform Yönetimi (super_admin): restoran açma, askıya alma */}
            <Route
              path="/platform/*"
              element={
                <ProtectedRoute roles={PLATFORM_ROLES}>
                  <PlatformApp />
                </ProtectedRoute>
              }
            />

            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  );
}
