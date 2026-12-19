import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AlertCircle, ArrowLeft, Loader2, Minus, Plus, Search, Send, ShoppingBag, Trash2, X } from 'lucide-react';
import Modal from '../../components/ui/Modal.jsx';
import { useToast } from '../../components/ui/ToastProvider.jsx';
import { staffApi } from '../../lib/api.js';
import { addCartItem, cartCount, cartSubtotal, cartToOrderItems, quickAddEntry } from '../../lib/cart.js';
import { applyAvailability, filterMenu } from '../../lib/menu.js';
import { TABLE_STATUS_META, formatKurus, tableLabel } from '../../lib/format.js';
import ProductModal from '../CustomerMenu/ProductModal.jsx';
import { useStaff } from './StaffContext.js';

const MAX_QUANTITY = 50; // backend: orderItemInput.quantity
const MENU_ERROR_CODES = ['PRODUCT_UNAVAILABLE', 'PRODUCT_NOT_FOUND', 'INVALID_OPTION', 'OPTION_REQUIRED', 'OPTION_LIMIT'];

/**
 * Telefonu olmayan müşteri için personelin masaya sipariş girdiği ekran.
 * Ürün seçimi müşteri menüsüyle aynıdır (ProductModal, sepet ve süzme yardımcıları);
 * fiyat burada yalnız gösterilir, sunucuda yeniden hesaplanır.
 */
export default function StaffOrderEntry() {
  const { tables, socket, currency, reloadTables } = useStaff();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tableId = searchParams.get('table') || '';
  const fromTable = searchParams.get('from') === 'table';

  const [categories, setCategories] = useState([]);
  const [serviceChargePercent, setServiceChargePercent] = useState(0);
  const [menuLoading, setMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState('');
  const [activeCategoryId, setActiveCategoryId] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedProduct, setSelectedProduct] = useState(null);

  const [cart, setCart] = useState([]);
  const [customerNote, setCustomerNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [cartOpen, setCartOpen] = useState(false);

  const loadMenu = useCallback(async () => {
    try {
      const data = await staffApi.getMenu();
      setCategories(data.categories || []);
      setServiceChargePercent(data.serviceChargePercent || 0);
      setMenuError('');
    } catch (err) {
      setMenuError(err.message || 'Menü yüklenemedi.');
    } finally {
      setMenuLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMenu();
  }, [loadMenu]);

  // Mutfak bir ürünü tükendi işaretlerse liste ve sepet hemen güncellensin
  useEffect(() => {
    if (!socket) return undefined;
    const onAvailability = ({ productId, isAvailable }) => {
      setCategories((prev) => applyAvailability(prev, productId, isAvailable));
    };
    socket.on('product:availability', onAvailability);
    return () => socket.off('product:availability', onAvailability);
  }, [socket]);

  const productsById = useMemo(() => {
    const map = new Map();
    for (const cat of categories) for (const p of cat.products || []) map.set(String(p._id), p);
    return map;
  }, [categories]);

  const filteredCategories = useMemo(
    () => filterMenu(categories, activeCategoryId, search),
    [categories, activeCategoryId, search]
  );

  const sortedTables = useMemo(() => [...tables].sort((a, b) => a.number - b.number), [tables]);
  const selectedTable = tables.find((t) => String(t._id) === tableId) || null;

  // Sepette artık sipariş edilemeyen kalemler (tükendi ya da menüden kalktı)
  const blockedItems = useMemo(
    () =>
      cart.filter((i) => {
        const p = productsById.get(String(i.product._id));
        return !p || !p.isAvailable;
      }),
    [cart, productsById]
  );

  const count = cartCount(cart);
  const subtotal = cartSubtotal(cart);

  const selectTable = (id) => {
    const next = new URLSearchParams(searchParams);
    if (id) next.set('table', id);
    else next.delete('table');
    setSearchParams(next, { replace: true });
    setSubmitError('');
  };

  const addToCart = (entry) => {
    setCart((prev) => addCartItem(prev, entry));
    setSubmitError('');
    toast({ title: `${entry.product.name} eklendi`, description: `${entry.quantity} adet`, variant: 'success', duration: 1800 });
  };

  const openProduct = (product) => {
    if (!product.isAvailable) return;
    setSelectedProduct(product);
  };

  const quickAdd = (product, e) => {
    e.stopPropagation();
    if (!product.isAvailable) return;
    if ((product.optionGroups || []).length > 0) setSelectedProduct(product);
    else addToCart(quickAddEntry(product));
  };

  const updateQuantity = (cartItemId, quantity) => {
    setCart((prev) => prev.map((i) => (i.cartItemId === cartItemId ? { ...i, quantity } : i)));
    setSubmitError('');
  };
  const removeItem = (cartItemId) => {
    setCart((prev) => prev.filter((i) => i.cartItemId !== cartItemId));
    setSubmitError('');
  };

  const submit = async () => {
    if (!selectedTable || cart.length === 0 || submitting || blockedItems.length > 0) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      const { order } = await staffApi.createOrder({
        tableId: selectedTable._id,
        items: cartToOrderItems(cart),
        customerNote: customerNote.trim() || undefined,
      });
      toast({
        title: `Sipariş #${order.orderNumber} mutfağa gönderildi`,
        description: tableLabel(selectedTable),
        variant: 'success',
      });
      setCart([]);
      setCustomerNote('');
      setCartOpen(false);
      reloadTables().catch(() => {});
      if (fromTable) navigate(`/staff/tables?table=${selectedTable._id}`);
    } catch (err) {
      if (MENU_ERROR_CODES.includes(err.code)) {
        // Stok gönderim sırasında bitmiş olabilir: menüyü tazele, kalem "Tükendi" görünsün
        loadMenu();
        setSubmitError(`${err.message} Ürünü sepetten çıkarıp siparişi tekrar gönderin.`);
      } else {
        setSubmitError(err.message || 'Sipariş gönderilemedi.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const cartPanel = (
    <CartPanel
      cart={cart}
      productsById={productsById}
      currency={currency}
      subtotal={subtotal}
      serviceChargePercent={serviceChargePercent}
      customerNote={customerNote}
      onNoteChange={setCustomerNote}
      onUpdateQuantity={updateQuantity}
      onRemove={removeItem}
      onClear={() => {
        setCart([]);
        setSubmitError('');
      }}
      onSubmit={submit}
      submitting={submitting}
      submitError={submitError}
      selectedTable={selectedTable}
      blockedCount={blockedItems.length}
    />
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="sticky top-0 z-10 bg-app/95 backdrop-blur border-b border-line px-4 lg:px-6 pt-3 pb-2 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {fromTable && tableId && (
              <Link
                to={`/staff/tables?table=${tableId}`}
                aria-label="Masaya dön"
                title="Masaya dön"
                className="w-11 h-11 rounded-xl flex items-center justify-center text-ink-soft hover:text-ink hover:bg-muted transition shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
              </Link>
            )}
            <label htmlFor="order-table" className="text-sm font-semibold text-ink shrink-0">
              Masa
            </label>
            <select
              id="order-table"
              value={tableId}
              onChange={(e) => selectTable(e.target.value)}
              className={`flex-1 min-w-[10rem] h-11 rounded-2xl border bg-card px-3 text-base text-ink focus:outline-none focus:border-brand-500 transition ${
                selectedTable ? 'border-line' : 'border-amber-400'
              }`}
            >
              <option value="">Masa seçin…</option>
              {sortedTables.map((t) => (
                <option key={t._id} value={t._id}>
                  {tableLabel(t)}
                  {t.area ? ` (${t.area})` : ''} · {TABLE_STATUS_META[t.status]?.label || t.status}
                </option>
              ))}
            </select>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-ink-faint absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Ürün ara"
              aria-label="Ürün ara"
              className="w-full h-11 bg-card border border-line rounded-2xl pl-10 pr-10 text-base text-ink placeholder:text-ink-faint focus:outline-none focus:border-brand-500 transition"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Aramayı temizle"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-xl flex items-center justify-center text-ink-faint hover:text-ink"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-4 px-4 lg:mx-0 lg:px-0" role="tablist" aria-label="Kategori">
            {[{ _id: 'all', name: 'Tümü' }, ...categories].map((cat) => {
              const active = activeCategoryId === cat._id;
              return (
                <button
                  key={cat._id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveCategoryId(cat._id)}
                  className={`shrink-0 h-9 px-3.5 rounded-xl text-sm font-semibold whitespace-nowrap transition ${
                    active ? 'bg-brand-700 text-white' : 'bg-card border border-line text-ink-soft hover:text-ink'
                  }`}
                >
                  {cat.icon && <span className="mr-1">{cat.icon}</span>}
                  {cat.name}
                </button>
              );
            })}
          </div>
        </div>

        <div className="px-4 lg:px-6 py-4 pb-28 lg:pb-6 space-y-5">
          {menuLoading ? (
            <div className="py-16 flex items-center justify-center gap-3 text-ink-soft">
              <Loader2 className="w-5 h-5 animate-spin text-brand-500" />
              <span className="text-sm">Menü yükleniyor…</span>
            </div>
          ) : menuError ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-sm text-rose-600">{menuError}</p>
              <button
                type="button"
                onClick={() => {
                  setMenuLoading(true);
                  loadMenu();
                }}
                className="px-4 py-2.5 rounded-2xl text-sm font-semibold bg-muted hover:bg-line transition"
              >
                Tekrar Dene
              </button>
            </div>
          ) : filteredCategories.length === 0 ? (
            <div className="py-12 text-center space-y-1">
              <p className="text-sm font-semibold text-ink-soft">
                {search ? 'Aramayla eşleşen ürün yok.' : 'Menüde ürün yok.'}
              </p>
              {search && <p className="text-xs text-ink-faint">Başka bir kelime ya da kategori deneyin.</p>}
            </div>
          ) : (
            filteredCategories.map((category) => (
              <section key={category._id} aria-label={category.name} className="space-y-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-ink-faint">
                  {category.icon && <span className="mr-1">{category.icon}</span>}
                  {category.name}
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
                  {category.products.map((product) => (
                    <ProductRow
                      key={product._id}
                      product={product}
                      currency={currency}
                      inCart={cart.filter((i) => i.product._id === product._id).reduce((s, i) => s + i.quantity, 0)}
                      onOpen={() => openProduct(product)}
                      onQuickAdd={(e) => quickAdd(product, e)}
                    />
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </div>

      {/* Geniş ekranda sepet sağda sabit durur */}
      <aside className="hidden lg:flex w-[380px] shrink-0 border-l border-line bg-card flex-col min-h-0">{cartPanel}</aside>

      {/* Telefon ve tablette alttaki çubuk sepeti açar */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-20 p-3 bg-card border-t border-line pb-safe">
        <button
          type="button"
          onClick={() => setCartOpen(true)}
          className="w-full h-12 px-4 rounded-2xl bg-brand-700 hover:bg-brand-800 text-white font-bold flex items-center justify-between transition"
        >
          <span className="inline-flex items-center gap-2">
            <ShoppingBag className="w-5 h-5" />
            Sepet{count > 0 ? ` · ${count} ürün` : ''}
          </span>
          <span className="tabular-nums">{formatKurus(subtotal, currency)}</span>
        </button>
      </div>

      <Modal
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        variant="drawer"
        title="Sepet"
        subtitle={selectedTable ? tableLabel(selectedTable) : 'Masa seçilmedi'}
      >
        <div className="-mx-5 -my-4 flex flex-col">{cartPanel}</div>
      </Modal>

      {selectedProduct && (
        <ProductModal
          product={selectedProduct}
          currency={currency}
          onClose={() => setSelectedProduct(null)}
          onAddToCart={addToCart}
        />
      )}
    </div>
  );
}

function ProductRow({ product, currency, inCart, onOpen, onQuickAdd }) {
  const unavailable = !product.isAvailable;
  const hasOptions = (product.optionGroups || []).length > 0;
  return (
    <div
      role="button"
      tabIndex={unavailable ? -1 : 0}
      aria-disabled={unavailable}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      className={`rounded-2xl border p-3 flex items-center gap-3 transition ${
        unavailable
          ? 'bg-muted border-line opacity-60 cursor-not-allowed'
          : 'bg-card border-line hover:border-ink-faint/50 cursor-pointer'
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-sm font-semibold text-ink">{product.name}</p>
          {unavailable && (
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-line text-ink-soft">Tükendi</span>
          )}
          {inCart > 0 && (
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-brand-500 text-white tabular-nums">
              {inCart} sepette
            </span>
          )}
        </div>
        <p className="text-xs text-ink-soft mt-0.5">
          <span className="font-semibold text-ink tabular-nums">{formatKurus(product.price, currency)}</span>
          {hasOptions && ' · Seçenekli'}
        </p>
      </div>
      <button
        type="button"
        disabled={unavailable}
        onClick={onQuickAdd}
        aria-label={hasOptions ? `${product.name} seçeneklerini aç` : `${product.name} sepete ekle`}
        className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition ${
          unavailable ? 'bg-line text-ink-faint' : 'bg-brand-700 hover:bg-brand-800 text-white'
        }`}
      >
        <Plus className="w-5 h-5" />
      </button>
    </div>
  );
}

function CartPanel({
  cart,
  productsById,
  currency,
  subtotal,
  serviceChargePercent,
  customerNote,
  onNoteChange,
  onUpdateQuantity,
  onRemove,
  onClear,
  onSubmit,
  submitting,
  submitError,
  selectedTable,
  blockedCount,
}) {
  const noteId = useId(); // panel geniş ekranda ve çekmecede ayrı ayrı çizilir
  const serviceCharge = Math.round((subtotal * (serviceChargePercent || 0)) / 100);
  const disabledReason = !selectedTable
    ? 'Önce masayı seçin.'
    : cart.length === 0
    ? 'Sepete ürün ekleyin.'
    : blockedCount > 0
    ? 'Tükenen ürünü sepetten çıkarın.'
    : '';

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex items-center gap-2 px-5 pt-4 pb-3 border-b border-line">
        <div className="min-w-0 mr-auto">
          <p className="text-sm font-bold text-ink">{selectedTable ? tableLabel(selectedTable) : 'Masa seçilmedi'}</p>
          <p className="text-xs text-ink-soft">{cart.length > 0 ? `${cartCount(cart)} ürün` : 'Sepet boş'}</p>
        </div>
        {cart.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="h-9 px-3 rounded-xl text-xs font-semibold text-ink-soft hover:text-rose-600 hover:bg-rose-500/10 transition"
          >
            Sepeti boşalt
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 space-y-3">
        {cart.length === 0 ? (
          <p className="py-8 text-center text-sm text-ink-faint">Ürüne dokunarak sepete ekleyin.</p>
        ) : (
          <ul className="space-y-2">
            {cart.map((item) => {
              const current = productsById.get(String(item.product._id));
              const blocked = !current ? 'Menüde yok' : !current.isAvailable ? 'Tükendi' : '';
              return (
                <li
                  key={item.cartItemId}
                  className={`rounded-2xl border p-3 ${blocked ? 'border-rose-300 bg-rose-50' : 'border-line bg-card'}`}
                >
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink">
                        {item.product.name}
                        {blocked && (
                          <span className="ml-2 text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-600 text-white">{blocked}</span>
                        )}
                      </p>
                      {item.optionSummary?.length > 0 && (
                        <p className="text-xs text-ink-soft">{item.optionSummary.map((o) => o.choiceName).join(', ')}</p>
                      )}
                      {item.note && <p className="text-xs font-medium text-amber-700">“{item.note}”</p>}
                    </div>
                    <span className="text-sm font-semibold text-ink tabular-nums">
                      {formatKurus(item.unitPrice * item.quantity, currency)}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <div className="flex items-center bg-muted rounded-xl p-0.5">
                      <button
                        type="button"
                        onClick={() => (item.quantity > 1 ? onUpdateQuantity(item.cartItemId, item.quantity - 1) : onRemove(item.cartItemId))}
                        aria-label={`${item.product.name} adedini azalt`}
                        className="w-10 h-10 rounded-lg flex items-center justify-center text-ink-soft hover:bg-card transition"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="w-8 text-center text-sm font-bold text-ink tabular-nums">{item.quantity}</span>
                      <button
                        type="button"
                        disabled={item.quantity >= MAX_QUANTITY}
                        onClick={() => onUpdateQuantity(item.cartItemId, Math.min(MAX_QUANTITY, item.quantity + 1))}
                        aria-label={`${item.product.name} adedini artır`}
                        className="w-10 h-10 rounded-lg flex items-center justify-center text-ink-soft hover:bg-card disabled:opacity-40 transition"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemove(item.cartItemId)}
                      aria-label={`${item.product.name} sepetten çıkar`}
                      className="ml-auto w-10 h-10 rounded-xl flex items-center justify-center text-ink-faint hover:text-rose-600 hover:bg-rose-500/10 transition"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="space-y-1.5">
          <label htmlFor={noteId} className="block text-sm font-semibold text-ink">
            Sipariş notu <span className="text-xs font-normal text-ink-faint">(isteğe bağlı)</span>
          </label>
          <textarea
            id={noteId}
            rows={2}
            maxLength={300}
            value={customerNote}
            onChange={(e) => onNoteChange(e.target.value)}
            placeholder="Örn: Hepsi aynı anda gelsin"
            className="w-full rounded-2xl border border-line bg-app px-3.5 py-2.5 text-base text-ink placeholder:text-ink-faint focus:bg-card focus:border-brand-500 focus:outline-none transition"
          />
        </div>
      </div>

      <div className="px-5 pt-3 pb-4 border-t border-line space-y-3 pb-safe">
        <div className="space-y-1 text-sm">
          {serviceCharge > 0 && (
            <>
              <p className="flex justify-between text-ink-soft">
                <span>Ara toplam</span>
                <span className="tabular-nums">{formatKurus(subtotal, currency)}</span>
              </p>
              <p className="flex justify-between text-ink-soft">
                <span>Servis ücreti (%{serviceChargePercent})</span>
                <span className="tabular-nums">{formatKurus(serviceCharge, currency)}</span>
              </p>
            </>
          )}
          <p className="flex justify-between font-bold text-ink">
            <span>Toplam</span>
            <span className="tabular-nums">{formatKurus(subtotal + serviceCharge, currency)}</span>
          </p>
        </div>

        {submitError && (
          <div role="alert" className="flex gap-2 text-sm text-rose-700 bg-rose-50 border border-rose-200 px-3 py-2.5 rounded-xl">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{submitError}</span>
          </div>
        )}

        <button
          type="button"
          onClick={onSubmit}
          disabled={Boolean(disabledReason) || submitting}
          className="w-full h-12 rounded-2xl bg-brand-700 hover:bg-brand-800 disabled:bg-line disabled:text-ink-faint text-white font-bold inline-flex items-center justify-center gap-2 transition"
        >
          {submitting ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-4 h-4" />}
          Mutfağa Gönder
        </button>
        {disabledReason && !submitting && <p className="text-xs text-center text-ink-faint">{disabledReason}</p>}
      </div>
    </div>
  );
}
