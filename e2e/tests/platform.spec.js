import { test, expect } from '../support/test.js';
import { createRestaurant, createSuperAdmin } from '../support/db.js';
import { TEST_PASSWORD } from '../support/config.js';

/** Platform listesinde restoranın satırı. */
const restaurantRow = (page, name) => page.getByRole('listitem').filter({ hasText: name });

/** Onay penceresini açıp onaylar (askıya al / yeniden aç). */
async function setRestaurantActive(platform, name, active, reason) {
  await platform.getByRole('button', { name: `${name} ${active ? 'yeniden aç' : 'askıya al'}` }).click();
  const dialog = platform.getByRole('dialog', {
    name: active ? 'Restoran yeniden açılsın mı?' : 'Restoran askıya alınsın mı?',
  });
  if (reason) await dialog.getByLabel('Neden').fill(reason);
  await dialog.getByRole('button', { name: active ? 'Yeniden Aç' : 'Askıya Al', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(restaurantRow(platform, name).getByText(active ? 'Etkin' : 'Askıda', { exact: true })).toBeVisible();
}

/** /login ekranından e-posta ve test şifresiyle giriş dener. */
async function submitLogin(page, email) {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill(email);
  await page.getByLabel('Şifre', { exact: true }).fill(TEST_PASSWORD);
  await page.getByRole('button', { name: 'Giriş Yap' }).click();
}

test.describe('Platform yöneticisi', () => {
  test('askıya alınan restoranın QR menüsü, girişi ve açık oturumları kapanır; yeniden açılınca döner', async ({
    page,
    openActor,
  }) => {
    const suspended = await createRestaurant({ tableCount: 1, roles: ['admin', 'kitchen'] });
    const other = await createRestaurant({ tableCount: 1, roles: ['admin'] });
    const superAdmin = await createSuperAdmin();
    const qrPath = `/m/${suspended.tables[0].qrToken}`;

    // Önceden açık personel oturumu (mutfak ekranı)
    const kitchen = await openActor({ user: suspended.users.kitchen });
    await kitchen.goto('/staff/orders');
    await expect(kitchen.getByRole('region', { name: 'Yeni siparişler' })).toBeVisible();

    // Müşteri menüsü askıdan önce açılıyor
    await page.goto(qrPath);
    await expect(page.getByRole('heading', { name: suspended.restaurant.name })).toBeVisible();

    // --- super_admin restoranı askıya alır
    const platform = await openActor({ user: superAdmin });
    await platform.goto('/platform');
    await expect(platform).toHaveURL(/\/platform\/restaurants$/);
    await expect(restaurantRow(platform, suspended.restaurant.name).getByText('Etkin', { exact: true })).toBeVisible();
    await setRestaurantActive(platform, suspended.restaurant.name, false, 'Ödeme gecikmesi');
    await expect(restaurantRow(platform, suspended.restaurant.name).getByText(/^Askıya alındı:.*· Ödeme gecikmesi$/)).toBeVisible();

    // Açık personel ekranı yenilenmeden giriş sayfasına düşer
    await expect(kitchen).toHaveURL(/\/login/);
    await expect(kitchen.getByRole('heading', { name: 'Personel Girişi' })).toBeVisible();

    // Açık müşteri menüsü yenilenmeden kapanır
    await expect(page.getByRole('heading', { name: 'Masa QR Kodu Geçersiz' })).toBeVisible();
    await expect(page.getByText('Restoran şu anda hizmet vermiyor.')).toBeVisible();

    // Yenilense de QR menüsü açılmaz; API de 404 döner
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Masa QR Kodu Geçersiz' })).toBeVisible();
    await expect(page.getByText('Restoran şu anda hizmet vermiyor.')).toBeVisible();
    const publicRes = await page.request.get(`/api/v1/public/t/${suspended.tables[0].qrToken}`);
    expect(publicRes.status()).toBe(404);
    expect((await publicRes.json()).error.code).toBe('RESTAURANT_INACTIVE');

    // Yenilense de oturum geri gelmez
    await kitchen.reload();
    await expect(kitchen).toHaveURL(/\/login/);

    // Gerçek e-posta + doğru şifreyle giriş reddedilir
    const loginPage = await openActor();
    await submitLogin(loginPage, suspended.users.admin.email);
    await expect(loginPage.getByRole('alert')).toHaveText('Restoran hesabı pasif durumda.');
    await expect(loginPage).toHaveURL(/\/login$/);

    // Diğer restoran etkilenmez: QR menüsü ve personel oturumu çalışır
    const otherCustomer = await openActor();
    await otherCustomer.goto(`/m/${other.tables[0].qrToken}`);
    await expect(otherCustomer.getByRole('heading', { name: other.restaurant.name })).toBeVisible();
    const otherAdmin = await openActor({ user: other.users.admin });
    await otherAdmin.goto('/staff/orders');
    await expect(otherAdmin.getByRole('region', { name: 'Yeni siparişler' })).toBeVisible();
    await expect(restaurantRow(platform, other.restaurant.name).getByText('Etkin', { exact: true })).toBeVisible();

    // --- Restoran yeniden açılır
    await setRestaurantActive(platform, suspended.restaurant.name, true);

    await page.reload();
    await expect(page.getByRole('heading', { name: suspended.restaurant.name })).toBeVisible();
    await expect(page.getByText('Masa 1 • Salon')).toBeVisible();

    await submitLogin(loginPage, suspended.users.admin.email);
    await expect(loginPage).toHaveURL(/\/staff/);
    await expect(loginPage.getByRole('region', { name: 'Yeni siparişler' })).toBeVisible();
  });
});
