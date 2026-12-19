/** Menüyü kategoriye ve arama metnine göre süzer; ürünü kalmayan kategoriyi atar. */
export function filterMenu(categories, categoryId = 'all', search = '') {
  const q = search.trim().toLocaleLowerCase('tr');
  return categories
    .filter((cat) => categoryId === 'all' || cat._id === categoryId)
    .map((cat) => ({
      ...cat,
      products: (cat.products || []).filter((p) => {
        if (!q) return true;
        return (
          p.name.toLocaleLowerCase('tr').includes(q) ||
          (p.description || '').toLocaleLowerCase('tr').includes(q) ||
          (p.tags || []).some((t) => t.toLocaleLowerCase('tr').includes(q))
        );
      }),
    }))
    .filter((cat) => cat.products.length > 0);
}

/** Canlı stok olayını (product:availability) menüye uygular. */
export function applyAvailability(categories, productId, isAvailable) {
  return categories.map((cat) => ({
    ...cat,
    products: (cat.products || []).map((p) => (String(p._id) === String(productId) ? { ...p, isAvailable } : p)),
  }));
}
