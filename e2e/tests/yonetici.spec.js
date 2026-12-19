import { test, expect } from '../support/test.js';
import { Table, createRestaurant, tokenFor } from '../support/db.js';

const TZ = 'Europe/Istanbul';
const REPORT_MAX_DAYS = 366; // backend/src/validators/admin.validators.js

/** Restoran saat dilimine göre bugünün "YYYY-MM-DD" anahtarı (+/- gün). */
function dayKey(offsetDays = 0) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10);
}

/** Rapor ekranındaki "15 Kas 2026 – 20 Kas 2026" biçimi. */
function rangeLabel(from, to) {
  const full = (key) =>
    new Date(`${key}T00:00:00Z`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return from === to ? full(from) : `${full(from)} – ${full(to)}`;
}

const tableRow = (page, title) =>
  page.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) });

test.describe('Yönetici paneli', () => {
  test('açık hesaplı masada QR yenilenemez; boş masada yenilenince eski adres kapanır, yenisi menüyü açar', async ({
    page,
    request,
    openActor,
  }) => {
    const { restaurant, tables, products, users } = await createRestaurant({ tableCount: 2, roles: ['admin'] });
    const [busyTable, freeTable] = tables;
    const auth = { Authorization: `Bearer ${tokenFor(users.admin)}` };

    // Masa 1'e personel siparişi: açık hesap oluşur
    const orderRes = await request.post('/api/v1/staff/orders', {
      headers: auth,
      data: { tableId: busyTable._id.toString(), items: [{ product: products.coffee._id.toString(), quantity: 1 }] },
    });
    expect(orderRes.status()).toBe(201);

    const admin = await openActor({ user: users.admin });
    await admin.goto('/admin/tables');
    await expect(tableRow(admin, 'Masa 1').getByText('Dolu', { exact: true })).toBeVisible();
    await expect(tableRow(admin, 'Masa 2').getByText('Boş', { exact: true })).toBeVisible();

    // --- Açık hesaplı masa: düğme kapalı, açıklama görünür; API de 409 döner
    await admin.getByRole('button', { name: 'Masa 1 QR kodunu göster' }).click();
    const busyDialog = admin.getByRole('dialog', { name: 'Masa 1' });
    await expect(busyDialog.getByText('Masada açık hesap var. QR kodu yenilemek için önce masanın kapanmasını bekleyin.')).toBeVisible();
    const busyRotate = busyDialog.getByRole('button', { name: "QR'ı Yenile" });
    await expect(busyRotate).toBeDisabled();
    await expect(busyRotate).toHaveAttribute('title', 'Masada açık hesap var; masa kapandıktan sonra QR kodu yenileyebilirsiniz.');
    await busyDialog.getByRole('button', { name: 'Kapat' }).click();
    await expect(busyDialog).toBeHidden();

    const blocked = await request.post(`/api/v1/admin/tables/${busyTable._id}/rotate-qr`, { headers: auth });
    expect(blocked.status()).toBe(409);
    expect((await blocked.json()).error.code).toBe('TABLE_IN_USE');
    expect((await Table.findById(busyTable._id)).qrToken).toBe(busyTable.qrToken);

    // --- Boş masa: QR yenilenir
    const oldToken = freeTable.qrToken;
    await admin.getByRole('button', { name: 'Masa 2 QR kodunu göster' }).click();
    const freeDialog = admin.getByRole('dialog', { name: 'Masa 2' });
    await expect(freeDialog.getByText(`/m/${oldToken}`)).toBeVisible();
    await freeDialog.getByRole('button', { name: "QR'ı Yenile" }).click();

    const confirm = admin.getByRole('dialog', { name: "QR'ı yenile" });
    await expect(confirm).toContainText('eski QR kod hemen çalışmaz hale gelir');
    await confirm.getByRole('button', { name: "QR'ı Yenile" }).click();
    await expect(confirm).toBeHidden();
    await expect(admin.getByText('QR kod yenilendi', { exact: true })).toBeVisible();

    const newToken = (await Table.findById(freeTable._id)).qrToken;
    expect(newToken).not.toBe(oldToken);
    // Önizleme yeni adresi gösterir
    await expect(freeDialog.getByText(`/m/${newToken}`)).toBeVisible();
    await expect(freeDialog.getByText(`/m/${oldToken}`)).toHaveCount(0);

    // Yeni adres menüyü açar
    await page.goto(`/m/${newToken}`);
    await expect(page.getByRole('heading', { name: restaurant.name })).toBeVisible();
    await expect(page.getByText('Masa 2 • Salon')).toBeVisible();

    // Eski adres açılmaz; API 404 döner
    await page.goto(`/m/${oldToken}`);
    await expect(page.getByRole('heading', { name: 'Masa QR Kodu Geçersiz' })).toBeVisible();
    await expect(page.getByText('Masa bulunamadı veya QR kod geçersiz.')).toBeVisible();
    const oldRes = await page.request.get(`/api/v1/public/t/${oldToken}`);
    expect(oldRes.status()).toBe(404);
    expect((await oldRes.json()).error.code).toBe('TABLE_NOT_FOUND');
  });

  test(`rapor tarih aralığı en fazla ${REPORT_MAX_DAYS} gün; sınırı aşınca uyarı çıkar, sınır içinde rapor yüklenir`, async ({
    request,
    openActor,
  }) => {
    const { users } = await createRestaurant({ tableCount: 1, roles: ['admin'] });
    const today = dayKey();
    const tooEarly = dayKey(-REPORT_MAX_DAYS); // bugünle birlikte 367 gün
    const earliest = dayKey(-(REPORT_MAX_DAYS - 1)); // tam 366 gün

    const admin = await openActor({ user: users.admin });
    await admin.goto('/admin/reports');
    const shownRange = admin.getByText(/^Gösterilen aralık:/);
    await expect(shownRange).toHaveText(`Gösterilen aralık: ${rangeLabel(today, today)}`);
    await expect(admin.getByText('Bu aralıkta sipariş veya ödeme yok')).toBeVisible();

    await admin.getByRole('group', { name: 'Tarih aralığı' }).getByRole('button', { name: 'Özel aralık' }).click();
    const from = admin.getByLabel('Başlangıç');
    const to = admin.getByLabel('Bitiş');
    const show = admin.getByRole('button', { name: 'Raporu Göster' });

    // Sınırı aşan aralık: uyarı çıkar, gösterilen rapor değişmez (istek atılmaz)
    let reportRequests = 0;
    admin.on('request', (req) => {
      if (req.url().includes('/api/v1/admin/reports/summary')) reportRequests += 1;
    });
    await from.fill(tooEarly);
    await to.fill(today);
    await show.click();
    await expect(admin.getByText(`Tarih aralığı en fazla ${REPORT_MAX_DAYS} gün olabilir.`)).toBeVisible();
    await expect(shownRange).toHaveText(`Gösterilen aralık: ${rangeLabel(today, today)}`);
    expect(reportRequests).toBe(0);

    // Sınır içinde (tam 366 gün): uyarı kalkar, rapor yeni aralıkla yüklenir
    await from.fill(earliest);
    await show.click();
    await expect(admin.getByText(`Tarih aralığı en fazla ${REPORT_MAX_DAYS} gün olabilir.`)).toBeHidden();
    await expect(shownRange).toHaveText(`Gösterilen aralık: ${rangeLabel(earliest, today)}`);
    await expect(admin.getByText('Bu aralıkta sipariş veya ödeme yok')).toBeVisible();
    expect(reportRequests).toBe(1);

    // Backend de aynı sınırı uygular
    const auth = { Authorization: `Bearer ${tokenFor(users.admin)}` };
    const tooLong = await request.get(`/api/v1/admin/reports/summary?from=${tooEarly}&to=${today}`, { headers: auth });
    expect(tooLong.status()).toBe(422);
    const ok = await request.get(`/api/v1/admin/reports/summary?from=${earliest}&to=${today}`, { headers: auth });
    expect(ok.status()).toBe(200);
  });
});
