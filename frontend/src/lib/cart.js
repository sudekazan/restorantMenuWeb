/**
 * Sepet yardımcıları: müşteri menüsü (QR) ve personelin sipariş ekranı aynı sepet mantığını kullanır.
 * Sepetteki fiyatlar yalnız gösterim içindir; asıl fiyat sunucuda hesaplanır.
 */

/** Aynı ürün + aynı seçenekler + aynı not tek satırda birleşir. */
export function addCartItem(cart, { product, quantity, unitPrice, selectedOptions = [], optionSummary = [], note = '' }) {
  const signature = JSON.stringify({ productId: product._id, options: selectedOptions, note });
  const existingIdx = cart.findIndex((i) => i.signature === signature);
  if (existingIdx > -1) {
    const updated = [...cart];
    updated[existingIdx] = { ...updated[existingIdx], quantity: updated[existingIdx].quantity + quantity };
    return updated;
  }
  return [
    ...cart,
    {
      cartItemId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      signature,
      product: { _id: product._id, name: product.name, imageUrl: product.imageUrl },
      quantity,
      unitPrice,
      selectedOptions,
      optionSummary,
      note,
    },
  ];
}

/** Seçeneksiz ürünü 1 adet ekleme girdisi. */
export const quickAddEntry = (product) => ({ product, quantity: 1, unitPrice: product.price });

/** Sunucuya giden kalemler: yalnız ürün, adet, seçenek ve not (fiyat gönderilmez). */
export function cartToOrderItems(cart) {
  return cart.map((i) => ({
    product: i.product._id,
    quantity: i.quantity,
    selectedOptions: i.selectedOptions,
    ...(i.note && { note: i.note }),
  }));
}

export const cartCount = (cart) => cart.reduce((s, i) => s + i.quantity, 0);
export const cartSubtotal = (cart) => cart.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
