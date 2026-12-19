import { test, expect } from '../support/test.js';
import { createRestaurant } from '../support/db.js';

/** Müşteri menüsünde ürün kartını adına göre bulur. */
const productCard = (page, name) =>
  page.locator('div.group').filter({ has: page.getByRole('heading', { name, exact: true }) });

test.describe('Müşteri siparişi ve mutfak', () => {
  test('müşteri seçenekli ürünle sipariş verir, garson çağırır; mutfak ilerletince ekran canlı güncellenir @telefon', async ({
    page,
    openActor,
  }) => {
    const { restaurant, tables, users } = await createRestaurant();
    const table = tables[0];

    // Mutfak ekranı baştan açık: sipariş soketle düşmeli
    const kitchen = await openActor({ user: users.kitchen });
    await kitchen.goto('/staff/orders');
    await expect(kitchen.getByRole('region', { name: 'Yeni siparişler' })).toBeVisible();

    // --- Müşteri: QR adresiyle menüyü açar
    await page.goto(`/m/${table.qrToken}`);
    await expect(page.getByRole('heading', { name: restaurant.name })).toBeVisible();
    await expect(page.getByText('Masa 1 • Salon')).toBeVisible();

    // Seçenekli ürün: zorunlu tekli grupta ilk seçenek hazır gelir; başkası ve ekstra seçilir
    await productCard(page, 'Izgara Köfte Burger').getByRole('button', { name: 'Seç' }).click();
    const addButton = page.getByRole('button', { name: /^Sepete Ekle/ });
    await expect(addButton).toContainText('250,00 ₺');
    await page.getByRole('button', { name: 'İyi pişmiş' }).click();
    await page.getByRole('button', { name: /Cheddar/ }).click();
    await expect(addButton).toContainText('270,00 ₺');
    await addButton.click();

    // Seçeneksiz ürün: tek dokunuşla
    await productCard(page, 'Türk Kahvesi').getByRole('button', { name: 'Ekle' }).click();

    await page.getByRole('button', { name: /Sepeti Görüntüle/ }).click();
    await page.getByRole('button', { name: /Siparişi Mutfağa Gönder • 330,00 ₺/ }).click();
    await expect(page.getByText('Siparişiniz Mutfağa İletildi', { exact: false })).toBeVisible();
    await expect(page.getByText('Sipariş Alındı', { exact: true })).toBeVisible();
    await expect(page.getByText('(İyi pişmiş, Cheddar)')).toBeVisible();

    // --- Müşteri garson çağırır, personel ekranına düşer
    await page.getByRole('banner').getByRole('button', { name: 'Garson' }).click();
    await expect(page.getByText('Personel Bilgilendirildi', { exact: false })).toBeVisible();
    const calls = kitchen.getByRole('region', { name: 'Garson çağrıları' });
    await expect(calls.getByText('Garson Çağrısı')).toBeVisible();

    // --- Mutfak: Yeni → Hazırlanıyor → Hazır → Teslim edildi; müşteri ekranı her adımda güncellenir
    const card = kitchen.locator('[data-order-card]').filter({ hasText: 'Izgara Köfte Burger' });
    await expect(kitchen.getByRole('region', { name: 'Yeni siparişler' }).locator('[data-order-card]')).toHaveCount(1);
    await expect(card).toContainText('Pişirme: İyi pişmiş · Ekstralar: Cheddar');

    const steps = [
      { button: 'Hazırlamaya Başla', column: 'Hazırlanıyor siparişler', customer: 'Mutfakta Hazırlanıyor' },
      { button: 'Hazır', column: 'Hazır siparişler', customer: 'Servise Hazır' },
      { button: 'Teslim Et', column: 'Teslim Edildi siparişler', customer: 'Masaya Teslim Edildi' },
    ];
    for (const step of steps) {
      await card.getByRole('button', { name: step.button, exact: true }).click();
      await expect(kitchen.getByRole('region', { name: step.column }).locator('[data-order-card]')).toHaveCount(1);
      await expect(page.getByText(step.customer, { exact: true })).toBeVisible();
    }
  });
});
