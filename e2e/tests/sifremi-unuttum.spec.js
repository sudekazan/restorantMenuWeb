import crypto from 'crypto';
import { test, expect } from '../support/test.js';
import { User, createRestaurant } from '../support/db.js';
import { TEST_PASSWORD } from '../support/config.js';

const NEW_PASSWORD = 'YeniSifre123!';

/** /login ekranından e-posta ve şifreyle giriş dener. */
async function submitLogin(page, email, password) {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill(email);
  await page.getByLabel('Şifre', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Giriş Yap' }).click();
}

test.describe('Şifremi unuttum', () => {
  test('e-postayla sıfırlama bağlantısı istenir, yeni şifre konur; eski şifre geçmez', async ({ page, openActor }) => {
    const { users } = await createRestaurant({ tableCount: 1, roles: ['waiter'] });
    const email = users.waiter.email;

    await page.goto('/login');
    await page.getByRole('link', { name: 'Şifremi unuttum' }).click();
    await expect(page).toHaveURL(/\/forgot-password/);
    await expect(page.getByRole('heading', { name: 'Şifremi Unuttum' })).toBeVisible();
    await page.getByLabel('E-posta').fill(email);
    await page.getByRole('button', { name: 'Bağlantı Gönder' }).click();
    await expect(page.getByRole('status')).toContainText('Bu e-postaya kayıtlı bir hesap varsa');

    // Backend veritabanına yalnız token özetini yazdı; e-posta okunamadığı için
    // test bilinen bir token'ın özetini yazar ve bağlantıyı kendisi açar.
    const saved = await User.findById(users.waiter._id).select('+passwordResetTokenHash +passwordResetExpiresAt');
    expect(saved.passwordResetTokenHash).toMatch(/^[a-f\d]{64}$/);
    const token = crypto.randomBytes(32).toString('hex');
    await User.updateOne(
      { _id: users.waiter._id },
      { passwordResetTokenHash: crypto.createHash('sha256').update(token).digest('hex') }
    );

    await page.goto(`/reset-password?token=${token}`);
    await expect(page.getByRole('heading', { name: 'Yeni Şifre Belirle' })).toBeVisible();
    await page.getByLabel('Yeni şifre', { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel('Yeni şifre (tekrar)').fill('Farkli123!');
    await page.getByRole('button', { name: 'Şifreyi Kaydet' }).click();
    await expect(page.getByRole('alert')).toContainText('Şifreler aynı değil.');

    await page.getByLabel('Yeni şifre (tekrar)').fill(NEW_PASSWORD);
    await page.getByRole('button', { name: 'Şifreyi Kaydet' }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText('Şifreniz değiştirildi')).toBeVisible();

    // Aynı bağlantı ikinci kez kullanılamaz
    await page.goto(`/reset-password?token=${token}`);
    await page.getByLabel('Yeni şifre', { exact: true }).fill('BaskaSifre123!');
    await page.getByLabel('Yeni şifre (tekrar)').fill('BaskaSifre123!');
    await page.getByRole('button', { name: 'Şifreyi Kaydet' }).click();
    await expect(page.getByRole('alert')).toContainText('geçersiz ya da süresi dolmuş');

    // Eski şifre reddedilir, yenisi çalışır
    const loginPage = await openActor();
    await submitLogin(loginPage, email, TEST_PASSWORD);
    await expect(loginPage.getByRole('alert')).toBeVisible();
    await expect(loginPage).toHaveURL(/\/login/);
    await submitLogin(loginPage, email, NEW_PASSWORD);
    await expect(loginPage).toHaveURL(/\/staff/);
  });
});
