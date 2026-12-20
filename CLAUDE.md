# QR Restoran Sipariş Sistemi

Müşteri masadaki QR'ı okutur, menüden sipariş verir, garson çağırır ve öder. Personel siparişleri Kanban ekranında izler; yönetici menü, masa, kullanıcı, ayar ve raporları yönetir. Birden çok restoran (tenant) aynı sistemde çalışır.

## Yapı
- `backend/`: Node 24 (`.nvmrc`; `nvm use`), Express 5, MongoDB (Mongoose 9), Socket.IO, iyzico (paket yok; `src/config/iyzico.js`'teki kendi HTTP istemcisi). Giriş: `src/server.js`, `src/app.js`.
  - `src/routes/`: `/api/v1/auth`, `/api/v1/public` (QR ile müşteri), `/api/v1/staff`, `/api/v1/admin`, `/api/v1/platform` (yalnız super_admin).
  - `src/controllers`, `src/services` (sipariş, oturum, ödeme, QR, rapor), `src/models`, `src/validators` (zod 4).
  - `scripts/seed.js`: `demo-kafe` restoranını silip yeniden kurar.
- `frontend/`: React 18, Vite 6, Tailwind 3, React Router 7 (importlar `react-router`'dan; `/admin/*` ve `/staff/*` içindeki bağlantılar mutlak yolla yazılır), lucide-react.
  - `/m/:qrToken` müşteri menüsü (`pages/CustomerMenu`), `/staff/*` personel (`pages/Staff`), `/admin/*` yönetici (`pages/Admin`), `/platform/*` platform yöneticisi (`pages/Platform`), `/login`.
  - Vite `/api`, `/uploads` ve `/socket.io` isteklerini backend'e yönlendirir (`VITE_BACKEND_URL`).

## Çalıştırma
- Önizleme ayarları `.claude/launch.json` içinde: backend 5050, frontend 5173 portunda.
- Demo veri: `npm --prefix backend run seed`.
- Ortam değişkenleri için `backend/.env.example`'a bak. `backend/.env` dosyasına dokunma, içeriğini yazma.
- Backend testleri `node:test` ile, `backend/test/` altında: `npm --prefix backend test`. Gerçek MongoDB ister; adres `MONGODB_TEST_URI` (varsayılan `mongodb://127.0.0.1:27017/qr_restaurant_test`, adı `_test` ile bitmeyen veritabanında çalışmaz).
- Lint: `npm --prefix backend run lint`, `npm --prefix frontend run lint`. CI (`.github/workflows/ci.yml`) her push'ta lint, backend testleri, frontend build'i ve uçtan uca testleri (yalnız Chromium) çalıştırır.
- Frontend'de birim testi yok; değişiklikten sonra `npm --prefix frontend run build` ile derlendiğini doğrula, sonra tarayıcıda dene.
- Uçtan uca testler (Playwright, `e2e/`): ilk sefer `npm --prefix e2e install` ve `npm --prefix e2e run install-browsers`, sonra `npm --prefix e2e test`. Backend'i (5151) ve frontend'i (5174) kendisi başlatır; `qr_restaurant_e2e_test` veritabanını boşaltıp her testte kendi verisini kurar, sahte ödeme kullanır, `backend/.env`'i okumaz. Telefon görünümü (375 px) yalnız adında `@telefon` olan testlerde çalışır. Başarısız testin ekran görüntüsü ve izi `e2e/test-results/`, rapor `npm --prefix e2e run report`.
- Docker: `cp .env.example .env`, sonra `docker compose up -d --build` (site `http://localhost:8080`). Kök `.env` compose içindir, `backend/.env`'den ayrıdır. Sunucu kurulumu, güncelleme ve geri alma: `docs/kurulum.md`.
- Yedek: `MONGODB_URI=... npm --prefix backend run backup` (Docker'da `docker compose run --rm backup /scripts/backup.sh`); geri yükleme `npm --prefix backend run restore -- <dosya.tar>`. Adı `_test` ile bitmeyen veritabanına `--yes` olmadan yüklemez; geliştirme veritabanına deneme amaçlı geri yükleme yapma.
- Görsel depolama `STORAGE_DRIVER` ile seçilir: `local` (varsayılan) ya da `s3` (`src/storage/`). iyzico sandbox denemesi: `docs/iyzico-sandbox.md`.

- Git deposu: `https://github.com/sudekazan/restorantMenuWeb.git`, ana dal `main`.

## Kurallar
- Para tutarları kuruş olarak (tam sayı) saklanır.
- Roller: `super_admin`, `admin`, `manager`, `waiter`, `kitchen`, `cashier`.
- iyzico `IYZICO_MODE`: `auto` (anahtar yoksa geliştirmede sahte ödeme), `live`, `mock`. Restoranların iyzico anahtarları veritabanında şifreli durur.
- Arayüz metinleri şimdilik Türkçe ve koda yazılı; çeviri dosyası yok.

## Açık sorular
- iyzico'ya her ödemede sabit TC kimlik numarası (`11111111110`) gidiyor (`backend/src/services/payment.service.js`). iyzico `identityNumber`'ı MASAK gereği zorunlu tutuyor; sabit değerin canlıda kabul edilip edilmediği iyzico'ya sorulacak, edilmiyorsa müşteriden TC kimlik numarası istenecek.

## Son kararlar
- 2026-11-15: Yönetici paneli (menü, masalar ve QR, kullanıcılar, ayarlar, raporlar) bitti ve arayüzden denendi.
- 2026-11-16: Gerçek kullanıcı olmadığı için iyzico'ya bağlanmayacak ve yayına alınmayacak; proje kullanılacağı zaman yayınlanacak. O zamana kadar sahte ödeme yeterli. Karanlık mod şimdilik yapılmayacak.
- 2026-12-13: Sipariş iptali, teslim edilmiş siparişi geri alma ve ödenmemiş masayı zorla kapatma yalnız admin, manager ve cashier rollerinde; zorla kapatmada neden zorunlu.
- 2026-12-18: Testler node:test ile ve gerçek MongoDB'de; lint ESLint ile; Node 24; KVKK metni taslak, yayından önce hukukçuya onaylatılacak.
- 2026-12-19: Müşteri bekleyen online ödemeyi iptal edebilir; kasada bekleyen online ödeme varken uyarı çıkar, kayıt engellenmez; yarım kalan iadede iade edilen kısım düşülerek sayılır; takılı iade yalnız işaretlenir, otomatik yeniden denenmez; sipariş aşama atlama serbest.
- 2026-12-19: mongoose 9, zod 4 ve React Router 7'ye geçildi; zod mesajları Türkçe. Herkese açık kayıt kapatıldı; restoranları super_admin `/platform`'dan açar ve askıya alır, askıdaki restoranın girişi, soketleri ve QR menüsü kapanır; ilk super_admin `npm run create-super-admin` ile ortam değişkeninden oluşur. Açık hesabı olan masada QR yenilenmez. Kontrol gerektiren ödeme notla çözülür, para durumu değişmez. Online ödemede ad, soyad, e-posta ve cep telefonu zorunlu; isteğe bağlı olarak yalnız tarayıcıda hatırlanır.
- 2026-12-19: Telefonu olmayan müşteri için masaya siparişi admin, manager, waiter ve cashier girer (`/staff/new-order`, masa çekmecesinde "Sipariş ekle"); giren kişinin adı Kanban kartında ve masa hesabında görünür, müşteri ekranında görünmez. Pasif kategorideki ürün sipariş edilemez.
- 2026-12-19: Uçtan uca testler Playwright ile `e2e/` klasöründe ve ayrı `_test` veritabanında, sahte ödemeyle çalışır; CI'da yalnız Chromium. Telefon (375 px) görünümünde yalnız müşteri akışları denenir.
- 2026-12-19: Ana düğmeler kontrast için `brand-700` (üzerine gelince `brand-800`); grafik çubukları `brand-600` kalır. Karanlık mod yapılmayacak, `darkMode` ayarı kaldırıldı. Askıya alırken neden isteğe bağlı yazılır; askıya alınan restoranın açık personel ekranı hemen giriş sayfasına düşer.
- 2026-12-19: Herkes kendi şifresini üst çubuktaki "Şifremi değiştir"den değiştirir; diğer cihazlardaki oturumlar kapanır, bu cihazda açık kalır. super_admin restoran yöneticisinin şifresini `/platform`'dan sıfırlar. Metin rengi de `brand-700`. Restoran askıya alınınca açık müşteri menüsü de yenilenmeden kapanır.
- 2026-12-20: "Şifremi unuttum" e-postayla (nodemailer, `SMTP_*`); bağlantı 30 dk geçerli ve tek kullanımlık, adresi `CLIENT_URLS`'in ilki; SMTP yoksa yayın dışında bağlantı sunucu loguna yazılır. Hata takibi Sentry ile (`SENTRY_DSN`, `VITE_SENTRY_DSN`); DSN yoksa kapalı, yalnız 5xx ve çökmeler gider, kişisel veri gönderilmez, performans izleme ve replay yok. Deneme platform yöneticisinin şifre dosyası geliştirme için tutulur.
