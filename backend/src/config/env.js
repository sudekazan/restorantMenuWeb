import 'dotenv/config';
import { fileURLToPath } from 'url';

// Türkçe karakterli PDF'ler için projeyle gelen font (SIL OFL lisanslı Noto Sans).
const DEFAULT_PDF_FONT = fileURLToPath(new URL('../../assets/fonts/NotoSans-Regular.ttf', import.meta.url));

// .env.example'daki örnek değerler: yayında bunlarla açılmasına izin verilmez.
const EXAMPLE_JWT_SECRET = 'degistir_beni_cok_gizli_bir_anahtar';
const EXAMPLE_ENCRYPTION_SECRET = 'degistir_beni_32_karakterlik_sifreleme_anahtari';
const MIN_SECRET_LENGTH = 32;
const IYZICO_MODES = ['auto', 'live', 'mock'];

const required = ['MONGODB_URI', 'JWT_SECRET'];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  throw new Error(`Eksik ortam değişkenleri: ${missing.join(', ')} (.env dosyasını kontrol edin)`);
}

const rawNodeEnv = process.env.NODE_ENV;
const isProd = rawNodeEnv === 'production';
const isDev = rawNodeEnv === 'development'; // yalnızca açıkça "development" yazılmışsa

const port = Number(process.env.PORT) || 5050;
const jwtSecret = process.env.JWT_SECRET;
const iyzicoMode = (process.env.IYZICO_MODE || 'auto').trim().toLowerCase();
const iyzicoApiKey = process.env.IYZICO_API_KEY || '';
const iyzicoSecretKey = process.env.IYZICO_SECRET_KEY || '';

// Yayında açılışı durduran hatalar; geliştirmede aynı sorunlar yalnızca uyarı olur.
const errors = [];
const warnings = [];
const problem = (message) => (isProd ? errors : warnings).push(message);

// --- Gizli anahtarlar ---
if (jwtSecret.length < MIN_SECRET_LENGTH) {
  problem(`JWT_SECRET en az ${MIN_SECRET_LENGTH} karakter olmalı (şu an ${jwtSecret.length}). Üretmek için: openssl rand -hex 32`);
}
if (jwtSecret === EXAMPLE_JWT_SECRET) {
  problem('JWT_SECRET hâlâ .env.example\'daki örnek değer; kendi rastgele değerinizi verin.');
}

const rawEncryptionSecret = process.env.ENCRYPTION_SECRET;
if (!rawEncryptionSecret) {
  // Geliştirmede eski davranış korunur (JWT_SECRET'a düşer); değiştirmek veritabanındaki şifreli anahtarları bozar.
  problem('ENCRYPTION_SECRET tanımlı değil; JWT_SECRET kullanılıyor. Yayında ayrı bir ENCRYPTION_SECRET zorunlu.');
} else {
  if (rawEncryptionSecret === jwtSecret) {
    problem('ENCRYPTION_SECRET, JWT_SECRET ile aynı olmamalı; ayrı bir değer verin.');
  }
  if (rawEncryptionSecret === EXAMPLE_ENCRYPTION_SECRET) {
    problem('ENCRYPTION_SECRET hâlâ .env.example\'daki örnek değer; kendi rastgele değerinizi verin.');
  }
  if (isProd && rawEncryptionSecret.length < MIN_SECRET_LENGTH) {
    errors.push(`ENCRYPTION_SECRET en az ${MIN_SECRET_LENGTH} karakter olmalı (şu an ${rawEncryptionSecret.length}).`);
  }
}
const encryptionSecret = rawEncryptionSecret || jwtSecret;

// --- Dış adresler ---
for (const key of ['PUBLIC_MENU_URL', 'API_BASE_URL', 'CLIENT_URLS']) {
  if (!process.env[key]?.trim()) {
    problem(`${key} tanımlı değil (geliştirmede localhost varsayılanı kullanılır, yayında zorunlu).`);
  }
}

// --- Ödeme modu ---
let paymentMode; // { mode: 'live' | 'mock' | 'auto', reason }
if (!IYZICO_MODES.includes(iyzicoMode)) {
  errors.push(`IYZICO_MODE geçersiz: "${iyzicoMode}". Geçerli değerler: ${IYZICO_MODES.join(', ')}.`);
} else if (iyzicoMode === 'mock') {
  if (isProd) errors.push('Yayında (NODE_ENV=production) IYZICO_MODE=mock kullanılamaz; "live" ya da "auto" seçin.');
  paymentMode = { mode: 'mock', reason: 'IYZICO_MODE=mock' };
} else if (iyzicoMode === 'live') {
  paymentMode = { mode: 'live', reason: 'IYZICO_MODE=live' };
} else if (iyzicoApiKey && iyzicoSecretKey) {
  paymentMode = { mode: 'live', reason: 'IYZICO_MODE=auto, platform İyzico anahtarları tanımlı' };
} else if (isDev) {
  paymentMode = {
    mode: 'mock',
    reason: 'IYZICO_MODE=auto, NODE_ENV=development ve platform anahtarı yok (anahtarı girilmiş restoranlar gerçek API kullanır)',
  };
} else {
  paymentMode = {
    mode: 'live',
    reason: `IYZICO_MODE=auto, NODE_ENV=${rawNodeEnv || '(boş)'}; sahte ödeme yalnızca NODE_ENV=development iken açılır, anahtarı olmayan restoranda ödeme hata verir`,
  };
}

// --- Proxy güveni (Express "trust proxy") ---
// Sayı (atlanacak proxy sayısı), true/false ya da virgülle ayrılmış IP/alt ağ listesi kabul edilir.
function parseTrustProxy(raw) {
  if (raw === undefined || raw.trim() === '') return 1; // mevcut davranış: önde tek bir proxy (Nginx / Vite)
  const value = raw.trim();
  if (/^(true|false)$/i.test(value)) return value.toLowerCase() === 'true';
  if (/^\d+$/.test(value)) return Number(value);
  return value; // ör. "loopback" ya da "10.0.0.1, 10.0.0.0/8"
}
const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
if (isProd && process.env.TRUST_PROXY === undefined) {
  warnings.push('TRUST_PROXY tanımlı değil; varsayılan 1 (önde tek proxy) kullanılıyor. Sunucu düzeninize göre açıkça ayarlayın.');
}

if (!isProd && !isDev) {
  warnings.push(`NODE_ENV "${rawNodeEnv || '(boş)'}"; yerel geliştirme için NODE_ENV=development verin.`);
}

// --- Görsel depolama ---
const STORAGE_DRIVERS = ['local', 's3'];
const storageDriver = (process.env.STORAGE_DRIVER || 'local').trim().toLowerCase();
const s3Config = {
  bucket: process.env.S3_BUCKET?.trim() || '',
  region: process.env.S3_REGION?.trim() || 'auto',
  endpoint: process.env.S3_ENDPOINT?.trim() || '',
  accessKeyId: process.env.S3_ACCESS_KEY_ID?.trim() || '',
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY?.trim() || '',
  publicUrl: (process.env.S3_PUBLIC_URL?.trim() || '').replace(/\/+$/, ''),
  keyPrefix: process.env.S3_KEY_PREFIX?.trim() || '',
  forcePathStyle: /^true$/i.test(process.env.S3_FORCE_PATH_STYLE?.trim() || ''),
};
if (!STORAGE_DRIVERS.includes(storageDriver)) {
  errors.push(`STORAGE_DRIVER geçersiz: "${storageDriver}". Geçerli değerler: ${STORAGE_DRIVERS.join(', ')}.`);
} else if (storageDriver === 's3') {
  const s3Missing = [
    ['S3_BUCKET', s3Config.bucket],
    ['S3_ACCESS_KEY_ID', s3Config.accessKeyId],
    ['S3_SECRET_ACCESS_KEY', s3Config.secretAccessKey],
    ['S3_PUBLIC_URL', s3Config.publicUrl],
  ].filter(([, value]) => !value).map(([key]) => key);
  if (s3Missing.length) errors.push(`STORAGE_DRIVER=s3 için eksik ayarlar: ${s3Missing.join(', ')}.`);
}

// --- E-posta (SMTP) ---
const smtpConfig = {
  host: process.env.SMTP_HOST?.trim() || '',
  port: Number(process.env.SMTP_PORT) || 587,
  secure: /^true$/i.test(process.env.SMTP_SECURE?.trim() || ''),
  user: process.env.SMTP_USER?.trim() || '',
  pass: process.env.SMTP_PASS || '',
  from: process.env.MAIL_FROM?.trim() || '',
};
if (isProd && !smtpConfig.host) {
  warnings.push('SMTP_HOST tanımlı değil; "Şifremi unuttum" e-postaları gönderilemez.');
}
if (smtpConfig.host && !smtpConfig.from) {
  warnings.push('MAIL_FROM tanımlı değil; gönderen adresi olarak SMTP_USER kullanılır.');
}

// --- Hata takibi (Sentry) ---
// SENTRY_DSN boşsa Sentry hiç yüklenmez, hiçbir yere istek gitmez.
const sentryConfig = {
  dsn: process.env.SENTRY_DSN?.trim() || '',
  environment: process.env.SENTRY_ENVIRONMENT?.trim() || rawNodeEnv || 'development',
};

for (const message of warnings) console.warn(`[env] Uyarı: ${message}`);
if (errors.length) {
  throw new Error(`Ortam ayarları hatalı (NODE_ENV=${rawNodeEnv || '(boş)'}):\n- ${errors.join('\n- ')}`);
}

export const env = Object.freeze({
  nodeEnv: rawNodeEnv || 'development',
  isProd,
  isDev,
  port,
  mongoUri: process.env.MONGODB_URI,
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  encryptionSecret,
  apiBaseUrl: (process.env.API_BASE_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
  clientUrls: (process.env.CLIENT_URLS || 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  publicMenuUrl: (process.env.PUBLIC_MENU_URL || 'http://localhost:5173/m').replace(/\/+$/, ''),
  trustProxy,
  iyzico: Object.freeze({
    mode: iyzicoMode, // 'auto' | 'live' | 'mock'
    effective: Object.freeze(paymentMode), // açılışta loglanan etkin mod ve nedeni
    baseUrl: (process.env.IYZICO_BASE_URL || 'https://sandbox-api.iyzipay.com').replace(/\/+$/, ''),
    apiKey: iyzicoApiKey,
    secretKey: iyzicoSecretKey,
  }),
  uploadDir: process.env.UPLOAD_DIR || 'uploads',
  mail: Object.freeze({ ...smtpConfig, from: smtpConfig.from || smtpConfig.user }),
  sentry: Object.freeze(sentryConfig),
  storage: Object.freeze({ driver: storageDriver, s3: Object.freeze(s3Config) }),
  timezone: process.env.APP_TIMEZONE || 'Europe/Istanbul',
  pdfFontPath: process.env.PDF_FONT_PATH || DEFAULT_PDF_FONT,
});
