import { test, expect } from '../support/test.js';
import { createRestaurant } from '../support/db.js';

/**
 * Kurulumu hızlandırmak için müşteri siparişi API'den verilir (müşteri cihazının IP'siyle).
 * Menüden sipariş akışı musteri-mutfak.spec.js'de arayüzden deneniyor.
 */
async function placeCustomerOrder(page, table, items) {
  const res = await page.request.post(`/api/v1/public/t/${table.qrToken}/orders`, {
    data: { items: items.map(({ product, quantity }) => ({ product: String(product._id), quantity })) },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
}

/** Masalar ekranında masa kartını numarasına göre açar ve çekmeceyi döndürür. */
async function openTableDrawer(page, number) {
  await page.goto('/staff/tables');
  await page
    .getByRole('region', { name: 'Salon' })
    .getByRole('button', { name: new RegExp(`^${number}\\s`) })
    .click();
  const drawer = page.getByRole('dialog', { name: `Masa ${number}` });
  await expect(drawer).toBeVisible();
  return drawer;
}

/** Müşteri menüsünü açıp alttaki gezinme çubuğundan Ödeme sekmesine geçer. */
async function openPaymentTab(page, table) {
  await page.goto(`/m/${table.qrToken}`);
  await page.getByRole('navigation').getByRole('button', { name: /Ödeme/ }).click();
  await expect(page.getByText('Masa Adisyonu')).toBeVisible();
}

/** Kartla ödeme formunda zorunlu alıcı bilgilerini doldurur (sahte ödeme modu, test verisi). */
async function fillBuyer(page) {
  await page.getByLabel('Ad', { exact: true }).fill('Deniz');
  await page.getByLabel('Soyad', { exact: true }).fill('Yılmaz');
  await page.getByLabel('E-posta', { exact: true }).fill('deniz@example.com');
  await page.getByLabel('Cep telefonu', { exact: true }).fill('0532 123 45 67');
}

/** Sahte iyzico formunun bulunduğu ödeme penceresi. */
const checkoutOverlay = (page) =>
  page.locator('div.fixed').filter({ has: page.getByRole('heading', { name: 'Online Güvenli Ödeme' }) });

const ONLINE_WARNING = 'Müşteri şu an online ödüyor';

test.describe('Masada ödeme', () => {
  test('müşteri hesabın yarısını online öder, kasiyer kalanı nakit alıp masayı kapatır @telefon', async ({
    page,
    openActor,
  }) => {
    const { tables, products, users } = await createRestaurant({ tableCount: 1 });
    const table = tables[0];
    // 5 × 60,00 ₺ = 300,00 ₺
    await placeCustomerOrder(page, table, [{ product: products.coffee, quantity: 5 }]);

    // --- Müşteri: Ödeme sekmesinde hesabın yarısını seçer
    await openPaymentTab(page, table);
    await expect(page.getByText('Ödeme Bekliyor')).toBeVisible();
    await page.getByRole('button', { name: '1/2 Yarısı' }).click();
    await page.getByRole('button', { name: /Kredi \/ Banka Kartı ile Öde\s*150,00 ₺/ }).click();

    // Zorunlu alıcı bilgileri boşken ödeme başlamaz
    const startButton = page.getByRole('button', { name: /Kartla Ödemeye Geç\s*150,00 ₺/ });
    await startButton.click();
    await expect(page.getByText('Kartla ödeme için işaretli alanları düzeltin.')).toBeVisible();
    await expect(page.getByText('Ad zorunludur.', { exact: true })).toBeVisible();

    await fillBuyer(page);
    await startButton.click();

    // Sahte iyzico formu açılır; onaylayınca backend geri dönüşüyle menüye dönülür
    const overlay = checkoutOverlay(page);
    await expect(overlay).toBeVisible();
    await expect(overlay.getByText('Ödenecek Tutar: 150,00 ₺')).toBeVisible();
    await overlay.getByRole('button', { name: /Test Kartı ile Ödemeyi Onayla/ }).click();

    // Geliştirme sunucusunda React StrictMode etkiyi iki kez çalıştırdığından bildirim iki kez çıkabiliyor
    await expect(page.getByText('Ödemeniz Başarıyla Alındı', { exact: false }).first()).toBeVisible();
    await expect(page).not.toHaveURL(/payment=/);
    await expect(page.getByText('Online Kart (iyzico)', { exact: false })).toBeVisible();
    await expect(page.getByText('-150,00 ₺')).toBeVisible();

    // --- Kasiyer: masada 150,00 ₺ kalmış; kalanı nakit alır
    const cashier = await openActor({ user: users.cashier });
    const drawer = await openTableDrawer(cashier, 1);
    await expect(drawer.getByText(ONLINE_WARNING)).toHaveCount(0);
    await expect(drawer.getByText('Kalan', { exact: true }).locator('..')).toContainText('150,00 ₺');
    await drawer.getByRole('radio', { name: 'Nakit' }).click();
    await drawer.getByRole('button', { name: '150,00 ₺ Nakit Tahsil Et' }).click();
    await expect(cashier.getByText('Nakit ödeme alındı')).toBeVisible();
    await expect(drawer.getByText('Kalan', { exact: true }).locator('..')).toContainText('0,00 ₺');

    // Müşteri ekranı canlı güncellenir: tamamı ödendi
    await expect(page.getByText('Tamamı Ödendi')).toBeVisible();

    // Hesap ödenince masa kapatılır
    await drawer.getByRole('button', { name: 'Masayı Kapat' }).click();
    const confirm = cashier.getByRole('dialog', { name: 'Masa kapatılsın mı?' });
    await confirm.getByRole('button', { name: 'Masayı Kapat' }).click();
    await expect(drawer).toHaveCount(0);

    // Personel: masa boşa çıkar
    const card = cashier.getByRole('region', { name: 'Salon' }).getByRole('button', { name: /^1\s/ });
    await expect(card).toContainText('Boş');

    // Müşteri: hesap kapandı bilgisi
    await expect(page.getByText('Masa Hesabı Kapatıldı')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Açık Hesap Bulunmuyor' })).toBeVisible();
  });

  test('müşteri başlattığı online ödemeyi iptal eder; kasadaki uyarı kalkar ve yeniden ödeme başlatabilir', async ({
    page,
    openActor,
  }) => {
    const { tables, products, users } = await createRestaurant({ tableCount: 1 });
    const table = tables[0];
    // 2 × 60,00 ₺ = 120,00 ₺
    await placeCustomerOrder(page, table, [{ product: products.coffee, quantity: 2 }]);

    // Kasiyerin çekmecesi baştan açık: uyarı soketle gelip gitmeli
    const cashier = await openActor({ user: users.cashier });
    const drawer = await openTableDrawer(cashier, 1);
    await expect(drawer.getByRole('heading', { name: 'Ödeme Al' })).toBeVisible();
    await expect(drawer.getByText(ONLINE_WARNING)).toHaveCount(0);

    // --- Müşteri: tamamını kartla ödemeye başlar
    await openPaymentTab(page, table);
    await page.getByRole('button', { name: /Kredi \/ Banka Kartı ile Öde\s*120,00 ₺/ }).click();
    await fillBuyer(page);
    const startButton = page.getByRole('button', { name: /Kartla Ödemeye Geç\s*120,00 ₺/ });
    await startButton.click();
    const overlay = checkoutOverlay(page);
    await expect(overlay).toBeVisible();

    // Kasiyer: müşterinin online ödediği uyarısı çıkar
    await expect(drawer.getByText(ONLINE_WARNING)).toBeVisible();
    await expect(drawer.getByRole('alert').filter({ hasText: ONLINE_WARNING })).toContainText('120,00 ₺');

    // --- Müşteri formu kapatır; sarı kutudan ödemeyi iptal eder
    await overlay.getByRole('button', { name: 'Ödeme formunu kapat' }).click();
    await expect(overlay).toBeHidden();
    const pendingBox = page.getByRole('status').filter({ hasText: 'henüz tamamlanmadı' });
    await expect(pendingBox).toContainText('120,00 ₺');
    await expect(pendingBox.getByRole('button', { name: 'Ödemeye Dön' })).toBeVisible();
    await pendingBox.getByRole('button', { name: 'Ödemeyi İptal Et' }).click();

    await expect(page.getByText('Ödeme iptal edildi. İsterseniz yeniden ödeme başlatabilirsiniz.')).toBeVisible();
    await expect(pendingBox).toHaveCount(0);

    // Kasiyer: kilit kalktı, uyarı kaybolur
    await expect(drawer.getByText(ONLINE_WARNING)).toHaveCount(0);

    // --- Müşteri yeniden ödeme başlatabilir (alıcı bilgileri formda duruyor)
    await expect(startButton).toBeVisible();
    await startButton.click();
    await expect(overlay).toBeVisible();
    await expect(overlay.getByText('Ödenecek Tutar: 120,00 ₺')).toBeVisible();
    await expect(drawer.getByText(ONLINE_WARNING)).toBeVisible();
  });
});
