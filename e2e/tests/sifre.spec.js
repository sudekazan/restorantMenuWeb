import { test, expect } from '../support/test.js';
import { createRestaurant, createSuperAdmin } from '../support/db.js';
import { TEST_PASSWORD } from '../support/config.js';

const NEW_PASSWORD = 'YeniSifre123!';

/** /login ekranından e-posta ve şifreyle giriş dener. */
async function submitLogin(page, email, password) {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill(email);
  await page.getByLabel('Şifre', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Giriş Yap' }).click();
}

test.describe('Şifre', () => {
  test('personel kendi şifresini değiştirir; bu cihazda oturum açık kalır, yeni şifreyle giriş yapılır', async ({
    openActor,
  }) => {
    const { users } = await createRestaurant({ tableCount: 1, roles: ['waiter'] });
    // Giriş ekranından gerçek giriş: hazır oturum, her yüklemede eski token'ı geri yazardı
    const waiter = await openActor();
    await submitLogin(waiter, users.waiter.email, TEST_PASSWORD);
    await expect(waiter.getByRole('region', { name: 'Yeni siparişler' })).toBeVisible();

    await waiter.getByRole('button', { name: 'Şifremi değiştir' }).click();
    const dialog = waiter.getByRole('dialog', { name: 'Şifremi Değiştir' });

    // Yanlış mevcut şifre alanın altında söylenir
    await dialog.getByLabel('Mevcut şifre').fill('YanlisSifre1!');
    await dialog.getByLabel('Yeni şifre', { exact: true }).fill(NEW_PASSWORD);
    await dialog.getByLabel('Yeni şifre (tekrar)').fill(NEW_PASSWORD);
    await dialog.getByRole('button', { name: 'Şifreyi Değiştir' }).click();
    await expect(dialog.getByText('Mevcut şifre hatalı.')).toBeVisible();

    await dialog.getByLabel('Mevcut şifre').fill(TEST_PASSWORD);
    await dialog.getByRole('button', { name: 'Şifreyi Değiştir' }).click();
    await expect(dialog).toBeHidden();
    await expect(waiter.getByText('Şifreniz değiştirildi')).toBeVisible();

    // Bu cihazda oturum ve canlı bağlantı açık kalır
    await waiter.reload();
    await expect(waiter).toHaveURL(/\/staff/);
    await expect(waiter.getByTitle('Canlı bağlantı açık')).toBeVisible();

    // Eski şifre reddedilir, yenisi çalışır
    const loginPage = await openActor();
    await submitLogin(loginPage, users.waiter.email, TEST_PASSWORD);
    await expect(loginPage.getByRole('alert')).toBeVisible();
    await expect(loginPage).toHaveURL(/\/login/);
    await submitLogin(loginPage, users.waiter.email, NEW_PASSWORD);
    await expect(loginPage).toHaveURL(/\/staff/);
  });

  test('platform yöneticisi restoran yöneticisinin şifresini sıfırlar; açık oturumu kapanır', async ({ openActor }) => {
    const { restaurant, users } = await createRestaurant({ tableCount: 1, roles: ['admin'] });
    const superAdmin = await createSuperAdmin();

    const admin = await openActor({ user: users.admin });
    await admin.goto('/staff/orders');
    await expect(admin.getByRole('region', { name: 'Yeni siparişler' })).toBeVisible();

    const platform = await openActor({ user: superAdmin });
    await platform.goto('/platform');
    await platform.getByRole('button', { name: `${restaurant.name} yönetici şifresini sıfırla` }).click();
    const dialog = platform.getByRole('dialog', { name: 'Şifreyi Sıfırla' });
    await dialog.getByLabel('Yeni şifre', { exact: true }).fill(NEW_PASSWORD);
    await dialog.getByLabel('Yeni şifre (tekrar)').fill(NEW_PASSWORD);
    await dialog.getByRole('button', { name: 'Şifreyi Değiştir' }).click();
    await expect(dialog).toBeHidden();
    await expect(platform.getByText(`${users.admin.name} kişisinin şifresi sıfırlandı`)).toBeVisible();

    // Yöneticinin eski oturumu artık geçmez
    await admin.reload();
    await expect(admin).toHaveURL(/\/login/);

    const loginPage = await openActor();
    await submitLogin(loginPage, users.admin.email, NEW_PASSWORD);
    await expect(loginPage).toHaveURL(/\/staff/);
  });
});
