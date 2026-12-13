import { createContext, useContext } from 'react';

export const StaffContext = createContext(null);

/** Personel ekranının paylaşılan canlı durumu (siparişler, çağrılar, masalar, socket, yetkiler). */
export function useStaff() {
  const ctx = useContext(StaffContext);
  if (!ctx) throw new Error('useStaff must be used within StaffApp');
  return ctx;
}

/**
 * İzinli sipariş durum geçişleri. Backend'deki kopya: backend/src/models/Order.js (ORDER_TRANSITIONS).
 * İptal ve teslimi geri alma yalnızca can.cancelOrder / can.undoDelivery olanlara açık.
 */
export const ORDER_TRANSITIONS = Object.freeze({
  new: ['preparing', 'ready', 'delivered', 'cancelled'],
  preparing: ['new', 'ready', 'delivered', 'cancelled'],
  ready: ['preparing', 'delivered', 'cancelled'],
  delivered: ['ready'],
  cancelled: [],
});

export function canTransition(from, to, can) {
  if (from === to || !ORDER_TRANSITIONS[from]?.includes(to)) return false;
  if (to === 'cancelled') return Boolean(can?.cancelOrder);
  if (from === 'delivered') return Boolean(can?.undoDelivery);
  return true;
}

/** Kolon içi sürükle-bırak sırası: iki komşu kartın arasına düşen kanbanPosition. */
export function positionBetween(prev, next) {
  if (prev == null && next == null) return Date.now();
  if (prev == null) return next - 1024;
  if (next == null) return prev + 1024;
  return (prev + next) / 2;
}

export function sortByPosition(list) {
  return [...list].sort((a, b) => (a.kanbanPosition ?? 0) - (b.kanbanPosition ?? 0));
}
