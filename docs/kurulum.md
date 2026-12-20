# Kurulum rehberi

Bu rehber sistemi Docker ile bir Linux sunucuya kurmayı, güncellemeyi, geri almayı ve yedeklemeyi anlatır. Yayından önce en alttaki kontrol listesini bitirin.

Sistem üç kaptan oluşur (kap: Docker'da ayrı çalışan küçük bir sunucu):

| Kap | Görevi |
|---|---|
| `frontend` | nginx. Derlenmiş React uygulamasını sunar; `/api`, `/uploads` ve `/socket.io` isteklerini backend'e yönlendirir. |
| `backend` | Node 24, Express ve Socket.IO. |
| `mongo` | MongoDB 8. Dışarıya port açmaz. |

Kalıcı veriler iki Docker biriminde durur (birim: kap silinse de kalan disk alanı): `mongo-data` (veritabanı) ve `uploads` (ürün görselleri). Yedekler proje kökündeki `backups/` klasörüne yazılır.

---

## 1. Yerelde deneme (Mac)

Docker Desktop kurulu olmalı.

```bash
cp .env.example .env
```

`.env` içinde şunları değiştirin:

```dotenv
JWT_SECRET=<openssl rand -hex 32 çıktısı>
ENCRYPTION_SECRET=<ikinci, farklı bir openssl rand -hex 32 çıktısı>
API_BASE_URL=http://localhost:8080
CLIENT_URLS=http://localhost:8080
PUBLIC_MENU_URL=http://localhost:8080/m
TRUST_PROXY=1
```

```bash
docker compose up -d --build
docker compose logs -f backend
```

Site `http://localhost:8080` adresinde açılır. Veritabanı boş olduğu için önce platform yöneticisini oluşturun (bkz. [4. İlk platform yöneticisi](#4-ilk-platform-yöneticisi-super_admin)), sonra `/platform` ekranından bir restoran açın.

### Ödeme modunu seçme

| Amaç | `.env` ayarı | Sonuç |
|---|---|---|
| Yayındaki gibi denemek | `NODE_ENV=production`, `IYZICO_MODE=auto` | Açılış kontrolleri çalışır. Nakit ve kartla kasada ödeme çalışır. iyzico anahtarı girilmemiş restoranda online ödeme hata verir. |
| Sahte online ödemeyle denemek | `NODE_ENV=development`, `IYZICO_MODE=mock` | Ödeme simüle edilir. Açılış kontrolleri yalnız uyarı verir. |
| iyzico sandbox ile denemek | `NODE_ENV=development`, `IYZICO_MODE=auto`, `IYZICO_BASE_URL=https://sandbox-api.iyzipay.com` | Restoranın panelden girilen sandbox anahtarları kullanılır. Bkz. `docs/iyzico-sandbox.md`. |

`NODE_ENV=production` iken şunlar sunucuyu **açmaz** (bunu görmek de bir denemedir):

- `JWT_SECRET` ya da `ENCRYPTION_SECRET` boş, 32 karakterden kısa, örnek değerde ya da birbirinin aynısı,
- `API_BASE_URL`, `CLIENT_URLS`, `PUBLIC_MENU_URL` boş,
- `IYZICO_MODE=mock`,
- `STORAGE_DRIVER=s3` seçilip S3 ayarları eksik.

Hata `docker compose logs backend` çıktısında görünür. `.env`'i düzeltip `docker compose up -d` çalıştırın.

Kapatmak için `docker compose down` kullanın. Veriler birimlerde kalır. `docker compose down -v` birimleri de **siler**; yalnız deneme verisini bilerek silmek için kullanın.

---

## 2. Sunucuya kurulum (Linux)

Örnekler Ubuntu 24.04 içindir. Alan adı olarak `menu.ornek.com` kullanıldı; kendi adınızla değiştirin.

### 2.1 Sunucu ve alan adı

1. 2 GB RAM'li bir sunucu yeterli. 22 (SSH), 80 ve 443 numaralı portları açın; başka port açmayın.
2. Alan adı sağlayıcınızda bir **A kaydı** ekleyin: `menu.ornek.com` → sunucunun IP adresi. Kaydın yayılmasını `dig +short menu.ornek.com` ile kontrol edin.

### 2.2 Docker

Docker'ın resmî kurulum adımlarını izleyin: <https://docs.docker.com/engine/install/ubuntu/>. Ardından:

```bash
docker --version
docker compose version
```

### 2.3 Projeyi indirme ve ayarlar

Depo özel (private) olduğu için sunucuya bir GitHub erişim anahtarı (deploy key) eklemeniz gerekir.

```bash
git clone git@github.com:sudekazan/restorantMenuWeb.git /opt/qr-restoran
cd /opt/qr-restoran
cp .env.example .env
chmod 600 .env
nano .env
```

`.env`'de doldurulacaklar:

| Değişken | Değer |
|---|---|
| `NODE_ENV` | `production` |
| `JWT_SECRET`, `ENCRYPTION_SECRET` | İki ayrı `openssl rand -hex 32` çıktısı. `ENCRYPTION_SECRET`'ı bir yere güvenle not edin: kaybolursa ya da değişirse restoranların veritabanında şifreli duran iyzico anahtarları okunamaz. |
| `API_BASE_URL` | `https://menu.ornek.com` (iyzico dönüş adresi bununla kurulur) |
| `CLIENT_URLS` | `https://menu.ornek.com` (CORS izinli adresler; birden fazlaysa virgülle) |
| `PUBLIC_MENU_URL` | `https://menu.ornek.com/m` (QR kodlar buraya yönlenir) |
| `TRUST_PROXY` | `2` (önde Caddy ve frontend nginx olmak üzere iki proxy var) |
| `IYZICO_MODE` | `auto` ya da `live` |
| `IYZICO_BASE_URL` | Canlıda `https://api.iyzipay.com` |
| `HTTP_BIND`, `HTTP_PORT` | `127.0.0.1` ve `8080` olarak kalsın; dışarıya Caddy açılır. |

### 2.4 HTTPS: Caddy

Caddy, Let's Encrypt sertifikasını kendisi alır ve yeniler. Kurulum: <https://caddyserver.com/docs/install#debian-ubuntu-raspbian>.

`/etc/caddy/Caddyfile`:

```caddyfile
menu.ornek.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:8080
}
```

```bash
sudo systemctl reload caddy
```

Caddy WebSocket'i (Socket.IO) ek ayar gerektirmeden iletir.

**Seçenek, nginx ve Let's Encrypt:** Caddy yerine sunucuda nginx kullanacaksanız `proxy_pass http://127.0.0.1:8080;` ile bir site tanımlayın. WebSocket için `proxy_http_version 1.1`, `Upgrade` ve `Connection "upgrade"` başlıklarını ekleyin, sertifikayı `certbot --nginx -d menu.ornek.com` ile alın. `TRUST_PROXY` yine `2` olur.

### 2.5 Başlatma

```bash
docker compose up -d --build
docker compose ps
docker compose logs --tail=50 backend
```

Logda şunlar görünmeli: `[payment] Ödeme modu: live (...)`, `[storage] Görseller: ...`, `[db] MongoDB bağlandı`. `https://menu.ornek.com` adresini açıp giriş ekranını görün.

---

## 3. Ortam değişkenleri

Tam liste ve açıklamalar iki örnek dosyada:

- `.env.example` (kökte): Docker ile kurulum için.
- `backend/.env.example`: Docker'sız, yerel geliştirme için.

`MONGODB_URI`'yi Docker'da vermeyin; compose bunu `mongodb://mongo:27017/<MONGO_DB_NAME>` olarak kurar.

### Görsel depolama

| `STORAGE_DRIVER` | Görseller nerede | Not |
|---|---|---|
| `local` (varsayılan) | `uploads` Docker birimi, `/uploads/products/...` adresinden sunulur | Yedekleme betikleri bu klasörü de alır. |
| `s3` | S3 uyumlu bir kova (Cloudflare R2, AWS S3, MinIO) | Paket (`@aws-sdk/client-s3`) projede kurulu, yalnız bu modda yüklenir. Ürünün adres alanına kovanın tam adresi yazılır. |

S3 için gerekenler: `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_URL`; isteğe bağlı olarak `S3_ENDPOINT`, `S3_REGION` (varsayılan `auto`), `S3_KEY_PREFIX`, `S3_FORCE_PATH_STYLE`.

- **Cloudflare R2:** `S3_ENDPOINT=https://<hesap-kimliği>.r2.cloudflarestorage.com`, `S3_REGION=auto`. `S3_PUBLIC_URL` olarak kovaya bağladığınız herkese açık alan adını yazın (ör. `https://gorsel.ornek.com`).
- **AWS S3:** `S3_ENDPOINT` boş kalır, `S3_REGION=eu-central-1` gibi. Kovanın `products/` yolunu herkese okumaya açın ya da önüne CloudFront koyun.
- **MinIO:** `S3_FORCE_PATH_STYLE=true`.

**Yerelde S3 denemesi (SeaweedFS):** Gerçek bir depo hesabı olmadan S3 modunu denemek için `docker-compose.s3-deneme.yml` dosyası var. Bu dosya S3 uyumlu bir deneme sunucusu (SeaweedFS) ekler ve backend'i ona bağlar:

```bash
docker compose -f docker-compose.yml -f docker-compose.s3-deneme.yml up -d
echo "s3.bucket.access -name menu -user anonymous -access Read,List" | docker compose -f docker-compose.yml -f docker-compose.s3-deneme.yml exec -T s3 weed shell
```

İkinci komut kovayı herkese okumaya açar; bu yapılmazsa görseller 403 verir. Yayında kullanmayın. Normal düzene dönmek için `docker compose up -d --remove-orphans` çalıştırın.

Sürücü değiştirince eski görseller taşınmaz. Önceden yüklenmiş görseller eski adresten sunulmaya devam eder; yeni yüklenenler yeni depoya gider. Eski görseli silme ya da değiştirme işlemi o anda etkin olan depoda yapılır.

### E-posta (SMTP)

"Şifremi unuttum" bağlantısı e-postayla gider (nodemailer). Giriş ekranındaki bağlantıdan e-posta yazılır; hesap varsa, aktifse ve restoranı askıda değilse 30 dakika geçerli, tek kullanımlık bir bağlantı gönderilir. Yanıt her durumda aynıdır, hesabın var olup olmadığı belli olmaz. Yeni şifre konunca o hesabın diğer cihazlardaki oturumları kapanır.

| Değişken | Not |
|---|---|
| `SMTP_HOST` | SMTP sunucusu (ör. `smtp.gmail.com`, `smtp.yandex.com`, Brevo/Mailgun adresi). Boşsa e-posta gönderilmez. |
| `SMTP_PORT` | Varsayılan `587`. |
| `SMTP_SECURE` | `465` portunda `true`, `587` (STARTTLS) portunda `false`. |
| `SMTP_USER`, `SMTP_PASS` | SMTP kullanıcı adı ve şifresi (Gmail'de uygulama şifresi). |
| `MAIL_FROM` | Gönderen, ör. `Restoran Menü <bildirim@ornek.com>`. Boşsa `SMTP_USER`. |

Bağlantının adresi `CLIENT_URLS`'teki ilk adresle kurulur (`<adres>/reset-password?token=...`); bu yüzden ilk adres sitenin gerçek `https://` adresi olmalı.

`SMTP_HOST` boşken yayın dışında (`NODE_ENV` production değilse) e-posta gönderilmez, içeriği bağlantıyla birlikte backend loguna yazılır; yerelde böyle denenebilir. Yayında (`production`) bağlantı loga yazılmaz, yalnız uyarı çıkar. Docker'da değişkenler kök `.env`'den backend'e geçer; değiştirdikten sonra `docker compose up -d`.

### Hata takibi (Sentry)

İsteğe bağlıdır. DSN girilmezse tamamen kapalıdır: Sentry paketi yüklenmez, hiçbir yere istek gitmez.

1. [sentry.io](https://sentry.io)'da hesap açın; biri Node.js (backend), biri React (frontend) olmak üzere iki proje oluşturun (tek proje de olur).
2. Her projenin "Client Keys (DSN)" adresini kopyalayın.
3. Docker'da kök `.env`'e `SENTRY_DSN` (backend) ve `VITE_SENTRY_DSN` (frontend) yazın, isteğe bağlı `SENTRY_ENVIRONMENT` (ör. `production`). Frontend DSN'i imaja derlenirken gömüldüğü için `docker compose up -d --build` çalıştırın. Docker'sız: `backend/.env`'e `SENTRY_DSN`, frontend için derlemeden önce `frontend/.env.local`'a `VITE_SENTRY_DSN`.

Ne gider, ne gitmez:

- Backend'den yalnız beklenmeyen hatalar (5xx) gider; doğrulama, yetki, bulunamadı gibi 4xx hatalar gitmez. Çökme (`uncaughtException`) ve yakalanmamış söz (`unhandledRejection`) hataları da gider.
- Kişisel veri gönderilmez: istek başlıkları (oturum anahtarı, çerez), istek gövdesi (şifre, kart, ad, e-posta, telefon) ve konsol logları silinir; URL'deki QR token'ı ve `?token=` gibi değerler `[gizli]` olarak maskelenir. Kullanıcıdan yalnız kullanıcı id'si, rol ve restoran id'si eklenir.
- Performans izleme ve oturum kaydı (replay) kapalıdır.

---

## 4. İlk platform yöneticisi (super_admin)

Yalnız veritabanında hiç super_admin yoksa çalışır; varsa hiçbir şey yapmaz.

1. `.env`'e geçici olarak `SUPER_ADMIN_EMAIL` ve `SUPER_ADMIN_PASSWORD` (en az 8 karakter) yazın.
2. Backend'i yeni değerlerle başlatıp betiği çalıştırın:

   ```bash
   docker compose up -d backend
   docker compose exec backend npm run create-super-admin
   ```

3. İki değeri `.env`'den silin ve `docker compose up -d backend` çalıştırın.
4. `https://menu.ornek.com/login` adresinden girin. `/platform` ekranından restoran açın ve restoranın yöneticisini ekleyin.

Docker'sız kurulumda aynı iş `npm --prefix backend run create-super-admin` ile yapılır (değerler `backend/.env`'den okunur).

---

## 5. Yedekleme

Betikler: `backend/scripts/backup.sh` ve `backend/scripts/restore.sh`. Yedek, veritabanını (`mongodump`) ve görsel klasörünü tek bir tarihli dosyaya koyar: `yedek-<veritabanı>-<YYYYMMDD-HHMMSS>.tar`.

### Docker ile

```bash
mkdir -p backups
docker compose run --rm backup /scripts/backup.sh
ls -lh backups/
```

Geri yükleme hedef veritabanını yedektekiyle **değiştirir**. Betik önce şunları yapar:

- Adı `_test` ile bitmeyen bir veritabanına `--yes` olmadan yüklemez.
- Terminalden çalıştırıldığında, onay için veritabanının adını yazmanızı ister.
- Yüklemeden önce o anki hâli `...-geri-yukleme-oncesi.tar` adıyla yedekler.
- Mevcut görselleri silmez, `backups/gorseller-onceki-<tarih>/` içine taşır.

```bash
docker compose stop backend
docker compose run --rm -it backup /scripts/restore.sh /backups/yedek-qr_restaurant-20261219-030000.tar --yes
docker compose start backend
```

Yedekte olmayan bir koleksiyon (sonradan oluşmuş) silinmez, olduğu gibi kalır.

### Docker'sız (yerelde)

MongoDB Database Tools (`mongodump`, `mongorestore`) kurulu olmalı. Komutlar `backend/` klasörüne göre çalışır, yedekler `backend/backups/` altına yazılır.

```bash
MONGODB_URI=mongodb://127.0.0.1:27017/qr_restaurant npm --prefix backend run backup
MONGODB_URI=mongodb://127.0.0.1:27017/qr_restaurant_yedek_test npm --prefix backend run restore -- backups/yedek-....tar
```

### Otomatik gece yedeği

`crontab -e` ile her gece 03:00'te yedek alıp 14 günden eski yedekleri silmek için:

```cron
0 3 * * * cd /opt/qr-restoran && docker compose run --rm backup /scripts/backup.sh >> backups/yedek.log 2>&1 && find backups -name 'yedek-*.tar' -mtime +14 -delete
```

Yedekleri ayrıca sunucunun dışına da kopyalayın (ör. başka bir bilgisayara `rsync` ya da bir S3 kovasına). Sunucu kaybolursa yalnız oradaki yedek işe yaramaz.

---

## 6. Güncelleme

```bash
cd /opt/qr-restoran
docker compose run --rm backup /scripts/backup.sh
git rev-parse --short HEAD > backups/onceki-surum.txt
git pull
docker compose up -d --build
docker compose logs --tail=50 backend
```

Açıldıktan sonra giriş, müşteri menüsü ve bir test siparişi deneyin.

## 7. Geri alma

Yeni sürüm sorun çıkarırsa önceki koda dönün:

```bash
cd /opt/qr-restoran
git checkout "$(cat backups/onceki-surum.txt)"
docker compose up -d --build
```

Yeni sürüm veritabanında bir değişiklik yaptıysa (ör. yeni alanlar) eski kod genelde yine çalışır. Veri bozulduysa güncellemeden önce alınan yedeği geri yükleyin (bkz. [5. Yedekleme](#5-yedekleme)). Sorun çözülünce `git checkout main` ile ana dala dönün.

---

## 8. Yayından önce kontrol listesi

- [ ] **KVKK metni:** `frontend/src/components/KvkkNotice.jsx` içindeki boşluklar doldurulmalı: hukuki sebep (`[Hukuki sebep: hukukçu tarafından belirlenecek]`), saklama süresi (`[belirlenecek]`), iletişim adresi (`[iletişim adresi]`). Metin bir hukukçuya onaylatılmalı, ardından "Taslak" uyarısı kaldırılmalı.
- [ ] **iyzico canlı anahtarları:** Her restoranın canlı API ve gizli anahtarı yönetici panelinden (Ayarlar → İyzico) girilmeli. `.env`'de `IYZICO_BASE_URL=https://api.iyzipay.com` olmalı. Canlı ve sandbox anahtarları farklıdır; sandbox anahtarı canlıda çalışmaz.
- [ ] **Sabit TC kimlik numarası:** `backend/src/services/payment.service.js:401` iyzico'ya her ödemede `identityNumber: '11111111110'` gönderiyor. iyzico bu alanı zorunlu tutuyor. Canlıdan önce iyzico'ya bu değerin kabul edilip edilmediği sorulmalı ya da müşteriden alınmalı (KVKK metnine de girer).
- [ ] **fraudStatus:** iyzico belgesi ödemenin yalnız `fraudStatus: 1` ise onaylanmış sayılmasını öneriyor. Uygulama şu an yalnız `status` ve `paymentStatus` alanlarına bakıyor (`payment.service.js:510` ve `:660`). Canlıdan önce ele alınmalı.
- [ ] **`TRUST_PROXY`:** Caddy (ya da nginx) ve frontend kabı varsa `2`. Yanlış olursa hız sınırı (rate limit) tüm müşterileri tek IP gibi görür ya da sahte IP'ye kanar.
- [ ] **`CLIENT_URLS`, `API_BASE_URL`, `PUBLIC_MENU_URL`:** Gerçek `https://` alan adıyla, sonunda `/` olmadan. QR kodlar `PUBLIC_MENU_URL` ile basılır; sonradan değişirse masa QR'larının yeniden basılması gerekir.
- [ ] **E-posta:** `SMTP_*` ve `MAIL_FROM` dolu; "Şifremi unuttum" bir kez denendi, e-posta geldi (istenmeyen klasörüne de bakın).
- [ ] **Hata takibi (isteğe bağlı):** `SENTRY_DSN` ve `VITE_SENTRY_DSN` girildiyse Sentry'de ilk hatanın geldiği görüldü.
- [ ] **Gizli anahtarlar:** `JWT_SECRET` ve `ENCRYPTION_SECRET` rastgele, farklı ve güvenli bir yerde saklanıyor. `.env` dosyasının izni `600`.
- [ ] **super_admin:** Hesap oluşturuldu, `SUPER_ADMIN_*` değerleri `.env`'den silindi.
- [ ] **Yedek:** Gece yedeği kuruldu, bir kez geri yükleme denendi (`_test` ile biten bir veritabanına), yedekler sunucu dışına da kopyalanıyor.
- [ ] **Sunucu:** Yalnız 22, 80 ve 443 açık. MongoDB dışarıya açık değil (compose'ta portu yok).
- [ ] **Deneme verisi yok:** `npm run seed` yayın veritabanında **çalıştırılmamalı**; `demo-kafe` restoranını silip yeniden kurar.
