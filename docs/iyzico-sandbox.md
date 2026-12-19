# iyzico sandbox rehberi

Sandbox, iyzico'nun gerçek para çekmeyen deneme ortamıdır. Bu rehberle bir restorana sandbox anahtarı girip online ödemeyi, ödeme iptalini ve iadeyi uçtan uca denersiniz.

Hesap açma ve anahtar girme sizin işiniz. Anahtarları sohbete, koda ya da git'e yazmayın.

Kaynaklar (iyzico'nun resmî belgeleri, 19 Aralık 2026'da okundu):

- Sandbox: <https://docs.iyzico.com/en/getting-started/preliminaries/sandbox>
- Canlı ve sandbox farkı: <https://docs.iyzico.com/en/getting-started/preliminaries/live-vs-sandbox>
- Test ve doğrulama: <https://docs.iyzico.com/en/getting-started/preliminaries/testing-and-validation>
- Test kartları: <https://docs.iyzico.com/en/add-ons/test-cards> (Türkçe: <https://docs.iyzico.com/ek-bilgiler/test-kartlari>)
- Checkout Form başlatma ve sonuç sorgulama: <https://docs.iyzico.com/en/payment-methods/checkoutform/cf-implementation/cf-initialize>, <https://docs.iyzico.com/en/payment-methods/checkoutform/cf-implementation/cf-retrieve>
- İade ve iptal: <https://docs.iyzico.com/en/advanced/refund-and-cancel>

---

## 1. Sandbox hesabı ve anahtarlar

1. <https://sandbox-merchant.iyzipay.com/auth/register> adresinden sandbox üye işyeri hesabı açın. Giriş adresi: <https://sandbox-merchant.iyzipay.com/auth/login>.
2. Panelde API anahtarlarını bulun. Belgenin iki sayfası menüyü farklı adlandırıyor: "Settings → Merchant Settings → API Keys → Show detail" ve "Settings → Company Settings → API Keys". Panelde hangisi varsa onu kullanın.
3. **API anahtarı** ve **gizli anahtar (secret key)** değerlerini alın. Sandbox anahtarları `sandbox-` ile başlar. Canlı anahtarlar farklıdır; sandbox anahtarı canlıda, canlı anahtar sandbox'ta çalışmaz.

## 2. Uygulamayı sandbox'a bağlama

Sandbox ile canlı arasındaki tek fark API adresidir:

| Ortam | `IYZICO_BASE_URL` |
|---|---|
| Sandbox | `https://sandbox-api.iyzipay.com` |
| Canlı | `https://api.iyzipay.com` |

### Docker'sız yerel geliştirme

`backend/.env`'de şunlar olmalı (dosyayı siz düzenleyin):

```dotenv
NODE_ENV=development
IYZICO_MODE=auto
IYZICO_BASE_URL=https://sandbox-api.iyzipay.com
```

`IYZICO_MODE=auto` iken anahtarı girilmiş restoran gerçek (burada sandbox) API'yi kullanır; anahtarı olmayan restoranlar sahte ödemede kalır. `IYZICO_MODE=mock` ise anahtar olsa bile her şeyi simüle eder, sandbox'ı **denemez**.

Backend'i ve frontend'i `.claude/launch.json`'daki ayarlarla başlatın. Açılış logunda `[payment] Ödeme modu: ...` satırını kontrol edin.

### Docker ile

Kökteki `.env`'de `NODE_ENV=development`, `IYZICO_MODE=auto`, `IYZICO_BASE_URL=https://sandbox-api.iyzipay.com` verin ve `docker compose up -d` çalıştırın. Adres `http://localhost:8080` olduğu için `API_BASE_URL=http://localhost:8080` olmalı.

### Anahtarları restorana girme

1. Restoranın yönetici hesabıyla girin: **Ayarlar → İyzico**.
2. "API anahtarı" ve "Gizli anahtar (secret key)" alanlarına sandbox değerlerini yapıştırın, "İyzico etkin" düğmesini açıp kaydedin. Alt üye işyeri anahtarı boş kalabilir.
3. Aynı ekranda **Online ödeme** açık olmalı ("Müşteriler QR menüden kartla ödeyebilir").

Anahtarlar veritabanında `ENCRYPTION_SECRET` ile şifrelenir. Bu değer değişirse anahtarları yeniden girmeniz gerekir.

## 3. Dönüş (callback) adresi

Uygulama iyzico'ya her ödemede şu dönüş adresini gönderir:

```
<API_BASE_URL>/api/v1/public/payments/iyzico/callback
```

Yerelde `http://localhost:5050/api/v1/public/payments/iyzico/callback` (Docker'da `http://localhost:8080/...`), yayında `https://menu.ornek.com/api/v1/public/payments/iyzico/callback`.

iyzico belgesine göre ödeme bitince iyzico müşteriyi bu adrese yönlendirir ve `token` değerini POST eder. Uygulama bu token ile sonucu sorgular (`/payment/iyzipos/checkoutform/auth/ecom/detail`) ve müşteriyi menüye `?payment=success` ya da `?payment=failed` ile geri gönderir.

Belge, dönüş adresinin geçerli bir SSL sertifikası taşıması gerektiğini söylüyor. `localhost` adresinin sandbox'ta kabul edilip edilmediği belgede yazmıyor:

- Önce `localhost` ile deneyin. Dönüş müşterinin tarayıcısı üzerinden yapıldığı için çalışabilir.
- iyzico adresi reddederse ya da dönüş gelmezse `API_BASE_URL`'i bir HTTPS tünel adresiyle değiştirmeniz gerekir. Bunun için ayrı bir araç kurmak gerekir (ör. Cloudflare Tunnel), bu yüzden kurmadan önce karar verin.

## 4. Test kartları

Son kullanma tarihi ve CVC rastgele girilebilir. Biçimi geçerli olmalı ve tarih gelecekte olmalı (ör. `12/30`, `123`). Gerçek kartlar sandbox'ta çalışmaz. Kart sahibi adı serbesttir.

**Başarılı ödeme:**

| Kart numarası | Banka / tür |
|---|---|
| 5528790000000008 | Halkbank, Mastercard kredi |
| 5890040000000016 | Akbank, Mastercard banka kartı |
| 4603450000000000 | Denizbank, Visa kredi |
| 9792030000000000 | QNB, Troy kredi |
| 5400010000000004 | Yabancı kredi kartı |

**Hata veren kartlar:**

| Kart numarası | Beklenen hata |
|---|---|
| 4111111111111129 | Yetersiz bakiye (10051) |
| 4129111111111111 | İşlem onaylanmadı, do not honour (10005) |
| 4124111111111116 | Geçersiz CVC (10084) |
| 4125111111111115 | Kartın süresi dolmuş (10054) |
| 4127111111111113 | Kayıp kart (10041) |
| 4121111111111119 | Dolandırıcılık şüphesi (10034) |
| 5406670000000009 | Ödeme başarılı olur ama **iade ve iptal edilemez** |

**3D Secure doğrulama kodu:** Belgenin iki sayfası farklı kod veriyor: sandbox sayfası `123456`, test ve doğrulama sayfası `283126`. Ekranda kod istenirse önce `283126`, olmazsa `123456` deneyin ve hangisinin çalıştığını not edin.

## 5. Denenecek akışlar

Her denemeden sonra kasa ekranında masanın hesabını ve **Raporlar** ekranındaki "Kontrol gerektiren ödemeler" kutusunu kontrol edin.

### 5.1 Başarılı ödeme

1. Telefonda ya da tarayıcıda bir masanın QR menüsünü açın (`/m/<qrToken>`), sipariş verin.
2. **Ödeme** sekmesinde kartla ödemeyi seçin, ad, soyad, e-posta ve cep telefonunu girin.
3. iyzico formunda `5528790000000008` ile ödeyin.
4. **Beklenen:** Menüye "ödeme başarılı" ile dönülür. Kasa ekranında ödeme "başarılı" görünür, masanın kalan borcu düşer. Ödeme iyzico sandbox panelinde de listelenir.

### 5.2 Başarısız ödeme

1. Aynı adımları `4111111111111129` ile yapın.
2. **Beklenen:** Menüye "ödeme başarısız" ve iyzico'nun hata açıklamasıyla dönülür. Masanın borcu değişmez, yeniden ödeme düğmesi çıkar.

### 5.3 Ödemeyi yarıda iptal etme (uygulamanın kendi iptali)

Bu adım iyzico'nun iptal (cancel) servisini değil, müşterinin bekleyen ödemesini uygulamada iptal etmesini dener.

1. Kartla ödemeyi başlatın, iyzico formu açılınca kartı girmeden formu kapatın.
2. Ödeme sekmesinde sarı kutu ve "Ödemeye Dön" ile "Ödemeyi İptal Et" düğmeleri çıkar. Kasa ekranında "Müşteri şu an online ödüyor" uyarısı görünür.
3. "Ödemeyi İptal Et"e basın.
4. **Beklenen:** Uyarı kalkar, masa ödeme alınabilir hâle döner. Canlı modda uygulama iptalden önce iyzico'ya sorar; müşteri bu arada ödemişse ödeme başarılı sayılır.

### 5.4 İade

1. Başarılı bir sandbox ödemesi yapın (5.1).
2. Yönetici, müdür ya da kasiyer hesabıyla kasa ekranında masayı açın, ödeme satırındaki **İade Et**'e basın ve onaylayın.
3. **Beklenen:** Ödeme "iade edildi" olur, masanın ödenen tutarı düşer. Sandbox panelinde işlem iade olarak görünür.
4. `5406670000000009` ile ödenmiş bir ödemeyi iade etmeyi deneyin. **Beklenen:** iyzico reddeder, kasada hata mesajı çıkar, ödeme iade edilmemiş kalır.

iyzico'ya göre:

- Uygulama iadeyi `/payment/refund` ile, sepetteki her kalem için `paymentTransactionId` ve tutar göndererek yapar. İade ödemeden sonra 365 gün içinde yapılabilir; tutar ödenen tutarı aşamaz.
- **İptal (cancel)**, ödemenin yapıldığı gün ve yalnız tam tutar için kullanılan ayrı bir servistir (`/payment/cancel`). Kart ekstresinde hiç görünmez. Uygulama bu servisi kullanmıyor; her zaman iade yapar.
- Aynı gün iptal yerine iade yapılırsa bazı bankalar `10223` (gün sonu tamamlanmalı) hatası verebilir. Bu hata gelirse kasada hata mesajı çıkar ve ödeme "başarılı" olarak kalır; ertesi gün yeniden deneyin. Sepette birden çok kalem varsa ve yalnız bir kısmı iade edilebildiyse ödeme "iade yarım kaldı" olur ve "Kontrol gerektiren ödemeler"de görünür; yeniden denemede yalnız kalan kalemler iade edilir.

## 6. Canlıya geçerken

- Canlı üye işyeri hesabındaki canlı anahtarları her restoranın **Ayarlar → İyzico** ekranına girin. Sandbox anahtarlarını silin.
- `.env`'de `IYZICO_BASE_URL=https://api.iyzipay.com`, `NODE_ENV=production` olmalı.
- `API_BASE_URL` gerçek `https://` alan adı olmalı.
- `docs/kurulum.md`'deki kontrol listesindeki iyzico maddelerine bakın: sabit TC kimlik numarası ve `fraudStatus`.
