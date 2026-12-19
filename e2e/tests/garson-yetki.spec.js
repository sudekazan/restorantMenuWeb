import { test, expect } from '../support/test.js';
import { createRestaurant } from '../support/db.js';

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

const CANCEL_BUTTON = /^Sipariş #\d+ iptal et$/;

test.describe('Garsonun girdiği sipariş ve rol yetkileri', () => {
  test('garson masaya sipariş girer; iptal ve zorla kapatma yalnız yetkili rolde görünür', async ({ openActor }) => {
    const { users } = await createRestaurant({ tableCount: 2 });

    // Mutfak ekranı baştan açık: garsonun siparişi soketle düşmeli
    const kitchen = await openActor({ user: users.kitchen });
    await kitchen.goto('/staff/orders');
    await expect(kitchen.getByRole('region', { name: 'Yeni siparişler' })).toBeVisible();

    // --- Garson: "Sipariş Gir" ekranından Masa 2'ye iki kahve girer
    const waiter = await openActor({ user: users.waiter });
    await waiter.goto('/staff/orders');
    await waiter.getByRole('link', { name: 'Sipariş Gir' }).click();
    await expect(waiter).toHaveURL(/\/staff\/new-order/);

    await waiter.getByLabel('Masa', { exact: true }).selectOption({ label: 'Masa 2 (Salon) · Boş' });
    const addCoffee = waiter.getByRole('button', { name: 'Türk Kahvesi sepete ekle', exact: true });
    await addCoffee.click();
    await addCoffee.click();

    const cart = waiter.getByRole('complementary');
    await expect(cart.getByText('Masa 2', { exact: true })).toBeVisible();
    await expect(cart.getByText('2 ürün')).toBeVisible();
    await expect(cart.getByText('120,00 ₺').last()).toBeVisible();
    await cart.getByRole('button', { name: 'Mutfağa Gönder' }).click();
    await expect(waiter.getByText(/Sipariş #\d+ mutfağa gönderildi/)).toBeVisible();

    // --- Mutfak: kart Masa 2 için ve "Gül Garson girdi" etiketiyle gelir
    const kitchenCard = kitchen.locator('[data-order-card]').filter({ hasText: 'Masa 2' });
    await expect(kitchen.getByRole('region', { name: 'Yeni siparişler' }).locator('[data-order-card]')).toHaveCount(1);
    await expect(kitchenCard).toContainText('Gül Garson girdi');
    await expect(kitchenCard).toContainText('2×');
    await expect(kitchenCard.getByRole('button', { name: CANCEL_BUTTON })).toHaveCount(0);

    // --- Yönetici: aynı kartta iptal düğmesi var (yetki role bağlı)
    const admin = await openActor({ user: users.admin });
    await admin.goto('/staff/orders');
    const adminCard = admin.locator('[data-order-card]').filter({ hasText: 'Masa 2' });
    await expect(adminCard).toContainText('Gül Garson girdi');
    await expect(adminCard.getByRole('button', { name: CANCEL_BUTTON })).toBeVisible();

    // --- Garson: Kanban'da aynı kartı görür ama iptal düğmesi yok
    await waiter.getByRole('link', { name: 'Siparişler' }).click();
    const waiterCard = waiter.locator('[data-order-card]').filter({ hasText: 'Masa 2' });
    await expect(waiterCard).toContainText('Gül Garson girdi');
    await expect(waiterCard.getByRole('button', { name: 'Hazırlamaya Başla', exact: true })).toBeVisible();
    await expect(waiterCard.getByRole('button', { name: CANCEL_BUTTON })).toHaveCount(0);

    // --- Garson: ödenmemiş masanın çekmecesinde ödeme alabilir ama "Masayı Kapat" (zorla kapatma) yok
    const waiterDrawer = await openTableDrawer(waiter, 2);
    await expect(waiterDrawer.getByText('Gül Garson girdi')).toBeVisible();
    await expect(waiterDrawer.getByRole('heading', { name: 'Ödeme Al' })).toBeVisible();
    await expect(waiterDrawer.getByRole('button', { name: 'Masayı Kapat' })).toHaveCount(0);

    // --- Kasiyer: aynı durumda "Masayı Kapat" görünür ve ödenmemiş tutar uyarısıyla zorla kapatma açılır
    const cashier = await openActor({ user: users.cashier });
    const cashierDrawer = await openTableDrawer(cashier, 2);
    await expect(cashierDrawer.getByText('Gül Garson girdi')).toBeVisible();
    await cashierDrawer.getByRole('button', { name: 'Masayı Kapat' }).click();
    const confirm = cashier.getByRole('dialog', { name: 'Ödenmemiş tutar var' });
    await expect(confirm).toBeVisible();
    await expect(confirm.getByText('120,00 ₺')).toBeVisible();
    await expect(confirm.getByLabel('Kapatma nedeni')).toBeVisible();
    await expect(confirm.getByRole('button', { name: 'Yine de Kapat' })).toBeVisible();
    await confirm.getByRole('button', { name: 'Vazgeç' }).click();
    await expect(confirm).toHaveCount(0);
  });
});
