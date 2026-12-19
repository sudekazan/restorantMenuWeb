/**
 * Uçtan uca testlerin ortak ayarları. playwright.config.js ve yardımcılar buradan okur.
 * Geliştirme sunucularıyla (5050 / 5173) çakışmasın diye ayrı portlar kullanılır.
 */
export const BACKEND_PORT = Number(process.env.E2E_BACKEND_PORT) || 5151;
export const FRONTEND_PORT = Number(process.env.E2E_FRONTEND_PORT) || 5174;

export const BACKEND_URL = `http://localhost:${BACKEND_PORT}`;
export const FRONTEND_URL = `http://localhost:${FRONTEND_PORT}`;

export const MONGODB_URI = process.env.E2E_MONGODB_URI || 'mongodb://127.0.0.1:27017/qr_restaurant_e2e_test';

// Yalnız testte kullanılan sırlar; gerçek .env okunmaz.
export const JWT_SECRET = 'e2e_jwt_secret_en_az_otuz_iki_karakter_uzunlukta_0001';
export const ENCRYPTION_SECRET = 'e2e_encryption_secret_otuz_iki_karakter_uzun_0002';

/** Test kullanıcılarının ortak şifresi. */
export const TEST_PASSWORD = 'Deneme123!';

/** Veritabanı adı "_test" ile bitmiyorsa durur: geliştirme verisini silmemek için. */
export function assertTestDatabase(uri = MONGODB_URI) {
  const dbName = new URL(uri).pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`Uçtan uca test veritabanının adı "_test" ile bitmeli (şu an: "${dbName || '(boş)'}").`);
  }
  return dbName;
}
