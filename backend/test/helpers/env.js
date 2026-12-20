/**
 * Test ortamı değişkenleri. Uygulama modüllerinden (env.js) ÖNCE içe aktarılmalı.
 * backend/.env okunmaz: testler CI'da da aynı değerlerle çalışır.
 */
import { fileURLToPath } from 'url';

const DEFAULT_TEST_URI = 'mongodb://127.0.0.1:27017/qr_restaurant_test';

// dotenv/config bu yoldaki (var olmayan) dosyayı okumaya çalışır; böylece backend/.env yüklenmez.
process.env.DOTENV_CONFIG_PATH = fileURLToPath(new URL('./.env.test-yok', import.meta.url));
process.env.NODE_ENV = 'test';
process.env.IYZICO_MODE = 'mock';
process.env.MONGODB_TEST_URI = process.env.MONGODB_TEST_URI || DEFAULT_TEST_URI;
process.env.MONGODB_URI = process.env.MONGODB_TEST_URI;
process.env.JWT_SECRET = 'test_jwt_secret_en_az_otuz_iki_karakter_uzunlukta_0001';
process.env.ENCRYPTION_SECRET = 'test_encryption_secret_otuz_iki_karakter_uzun_0002';
process.env.PUBLIC_MENU_URL = 'http://localhost:5173/m';
process.env.API_BASE_URL = 'http://localhost:5050';
process.env.CLIENT_URLS = 'http://localhost:5173';
delete process.env.IYZICO_API_KEY;
delete process.env.IYZICO_SECRET_KEY;
delete process.env.SENTRY_DSN; // testler hiçbir zaman Sentry'ye olay göndermez
