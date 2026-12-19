import React, { useCallback, useEffect, useState } from 'react';
import { Ban, Loader2, Plus, RotateCcw, UserPlus } from 'lucide-react';
import { useToast } from '../../components/ui/ToastProvider.jsx';
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx';
import { platformApi } from '../../lib/api.js';
import { formatDateTimeTR } from '../../lib/format.js';
import { iconBtn, inputClass, primaryBtn, secondaryBtn } from '../Admin/menu/menuUi.jsx';
import { userErrorMessage } from '../Admin/users/userUtils.js';
import RestaurantFormModal from './RestaurantFormModal.jsx';
import AdminFormModal from './AdminFormModal.jsx';

const REASON_MAX = 300;

const byStatusThenDate = (a, b) => (b.isActive === true) - (a.isActive === true) || new Date(b.createdAt) - new Date(a.createdAt);

/**
 * Platform > Restoranlar: tüm restoranları listeleme, yeni restoran açma, askıya alma / yeniden açma
 * ve restorana yönetici (admin) ekleme.
 */
export default function RestaurantsSection() {
  const { toast } = useToast();
  const [restaurants, setRestaurants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [adminFor, setAdminFor] = useState(null);
  const [confirm, setConfirm] = useState(null); // { restaurant, isActive }
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await platformApi.listRestaurants();
      setRestaurants([...list].sort(byStatusThenDate));
      setError('');
    } catch (err) {
      setError(err.message || 'Restoranlar yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const replace = (updated) =>
    setRestaurants((prev) => prev.map((r) => (r._id === updated._id ? { ...r, ...updated } : r)).sort(byStatusThenDate));

  const createRestaurant = async (payload) => {
    try {
      const created = await platformApi.createRestaurant(payload);
      setRestaurants((prev) => [created, ...prev].sort(byStatusThenDate));
      setCreating(false);
      toast({ title: `${created.name} açıldı`, description: 'Şimdi restorana bir yönetici ekleyin.', variant: 'success' });
      setAdminFor(created);
    } catch (err) {
      toast({ title: 'Restoran açılamadı', description: userErrorMessage(err), variant: 'error' });
    }
  };

  const createAdmin = async (payload) => {
    try {
      const { user, restaurant } = await platformApi.createRestaurantAdmin(adminFor._id, payload);
      replace(restaurant);
      setAdminFor(null);
      toast({ title: `${user.name} eklendi`, description: 'Yönetici e-posta ve şifresiyle giriş yapabilir.', variant: 'success' });
    } catch (err) {
      toast({ title: 'Yönetici eklenemedi', description: userErrorMessage(err), variant: 'error' });
    }
  };

  const applyActive = async () => {
    if (!confirm) return;
    const { restaurant, isActive } = confirm;
    try {
      const trimmed = reason.trim();
      replace(await platformApi.setRestaurantActive(restaurant._id, isActive, isActive ? undefined : trimmed || undefined));
      toast({
        title: isActive ? `${restaurant.name} yeniden açıldı` : `${restaurant.name} askıya alındı`,
        variant: 'success',
        duration: 2500,
      });
      setConfirm(null);
      setReason('');
    } catch (err) {
      toast({ title: 'Durum değiştirilemedi', description: userErrorMessage(err), variant: 'error' });
    }
  };

  /* ---------- Görünüm ---------- */
  const heading = (
    <div>
      <h1 className="text-xl font-extrabold text-ink">Restoranlar</h1>
      <p className="text-sm text-ink-soft">Platformdaki restoranları açın, askıya alın ve yönetici ekleyin.</p>
    </div>
  );

  if (loading) {
    return (
      <section className="space-y-4">
        {heading}
        <div className="py-16 flex items-center justify-center gap-3 text-ink-soft">
          <Loader2 className="w-5 h-5 animate-spin text-brand-500" />
          <span className="text-sm">Restoranlar yükleniyor…</span>
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="space-y-4">
        {heading}
        <div className="p-6 rounded-3xl bg-rose-50 border border-rose-200 text-center space-y-3">
          <p className="text-sm text-rose-800">{error}</p>
          <button type="button" onClick={load} className={secondaryBtn}>
            Tekrar Dene
          </button>
        </div>
      </section>
    );
  }

  const activeCount = restaurants.filter((r) => r.isActive).length;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">{heading}</div>
        <button type="button" onClick={() => setCreating(true)} className={primaryBtn}>
          <Plus className="w-4 h-4" />
          Restoran Aç
        </button>
      </div>

      <div className="bg-card border border-line rounded-3xl shadow-sm min-w-0">
        <header className="px-4 pt-4 pb-3">
          <h2 className="text-sm font-bold text-ink">
            {restaurants.length} restoran <span className="text-ink-faint font-semibold">({activeCount} etkin)</span>
          </h2>
        </header>

        {restaurants.length === 0 ? (
          <div className="border-t border-line px-4 py-10 text-center space-y-3">
            <p className="text-sm text-ink-soft">Henüz restoran yok. İlk restoranı açıp ona bir yönetici ekleyin.</p>
            <button type="button" onClick={() => setCreating(true)} className={primaryBtn}>
              <Plus className="w-4 h-4" />
              Restoran Aç
            </button>
          </div>
        ) : (
          <ul className="border-t border-line divide-y divide-line">
            {restaurants.map((r) => {
              const inactive = !r.isActive;
              return (
                <li key={r._id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                  <div className="flex-1 min-w-[14rem] space-y-0.5">
                    <p className={`text-sm font-semibold truncate ${inactive ? 'text-ink-faint' : 'text-ink'}`}>{r.name}</p>
                    <p className="text-xs text-ink-soft truncate">
                      {r.slug} · {r.tableCount} masa · {formatDateTimeTR(r.createdAt)}
                    </p>
                    <p className="text-xs text-ink-soft truncate">
                      {r.adminCount > 0
                        ? `${r.firstAdminEmail}${r.adminCount > 1 ? ` (+${r.adminCount - 1} yönetici)` : ''}`
                        : 'Yönetici yok'}
                    </p>
                    {inactive && r.suspendedAt && (
                      <p className="text-xs text-rose-700 truncate">
                        Askıya alındı: {formatDateTimeTR(r.suspendedAt)}
                        {r.suspendedReason ? ` · ${r.suspendedReason}` : ''}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1 ml-auto">
                    <span
                      className={`text-xs font-semibold px-2 py-1 rounded-lg mr-1 ${
                        inactive ? 'bg-rose-50 text-rose-700' : 'bg-brand-50 text-brand-700'
                      }`}
                    >
                      {inactive ? 'Askıda' : 'Etkin'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAdminFor(r)}
                      title="Yönetici ekle"
                      aria-label={`${r.name} için yönetici ekle`}
                      className={iconBtn}
                    >
                      <UserPlus className="w-4 h-4" />
                    </button>
                    {inactive ? (
                      <button
                        type="button"
                        onClick={() => setConfirm({ restaurant: r, isActive: true })}
                        title="Yeniden aç"
                        aria-label={`${r.name} yeniden aç`}
                        className={iconBtn}
                      >
                        <RotateCcw className="w-4 h-4" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setReason('');
                          setConfirm({ restaurant: r, isActive: false });
                        }}
                        title="Askıya al"
                        aria-label={`${r.name} askıya al`}
                        className={`${iconBtn} hover:text-rose-600`}
                      >
                        <Ban className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <RestaurantFormModal open={creating} onClose={() => setCreating(false)} onSubmit={createRestaurant} />
      <AdminFormModal restaurant={adminFor} onClose={() => setAdminFor(null)} onSubmit={createAdmin} />
      <ConfirmDialog
        open={!!confirm}
        title={confirm?.isActive ? 'Restoran yeniden açılsın mı?' : 'Restoran askıya alınsın mı?'}
        description={
          confirm?.isActive
            ? `${confirm?.restaurant.name} personeli yeniden giriş yapabilir, QR menüsü müşterilere açılır.`
            : (
                <div className="space-y-3">
                  <p>
                    {confirm?.restaurant.name} personelinin oturumları kapanır, kimse giriş yapamaz ve QR menüsü müşterilere
                    kapanır. Veriler silinmez; istediğiniz zaman yeniden açabilirsiniz.
                  </p>
                  <div className="space-y-1.5">
                    <label htmlFor="suspend-reason" className="block text-sm font-semibold text-ink">
                      Neden <span className="font-normal text-ink-faint">(isteğe bağlı)</span>
                    </label>
                    <textarea
                      id="suspend-reason"
                      rows={2}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      maxLength={REASON_MAX}
                      placeholder="Örn. Ödeme gecikmesi"
                      className={`${inputClass} resize-none`}
                    />
                    <p className="text-xs text-ink-faint">Listede restoranın yanında görünür.</p>
                  </div>
                </div>
              )
        }
        confirmLabel={confirm?.isActive ? 'Yeniden Aç' : 'Askıya Al'}
        tone={confirm?.isActive ? 'primary' : 'danger'}
        onConfirm={applyActive}
        onClose={() => setConfirm(null)}
      />
    </section>
  );
}
