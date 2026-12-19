import { Category, Product } from '../models/index.js';

/**
 * Kategorilere gruplanmış aktif menü. Müşteri (QR) menüsü ve personelin sipariş ekranı
 * aynı listeyi görür: pasif kategori ve pasif ürün yer almaz, ürünü olmayan kategori atlanır.
 */
export async function getMenuCategories(restaurantId) {
  const [categories, products] = await Promise.all([
    Category.find({ restaurant: restaurantId, isActive: true }).sort({ sortOrder: 1, name: 1 }).select('name slug icon imageUrl description').lean(),
    Product.find({ restaurant: restaurantId, isActive: true })
      .sort({ sortOrder: 1, name: 1 })
      .select('-restaurant -imagePublicId -isActive -createdAt -updatedAt -__v')
      .lean(),
  ]);

  const byCategory = new Map(categories.map((c) => [c._id.toString(), { ...c, products: [] }]));
  for (const p of products) byCategory.get(p.category.toString())?.products.push(p);
  return [...byCategory.values()].filter((c) => c.products.length);
}
