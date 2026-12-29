# QR Restoran Sipariş Sistemi

Müşterinin masadaki QR kodu okutup sipariş verdiği, garson çağırdığı ve hesabı ödediği; restoranın da siparişleri canlı izlediği, çok restoranlı bir web uygulaması.

**Durum:** Yayında değil, canlı adresi yok. Yerelde demo veri ve sahte ödemeyle çalışır. [![CI](https://github.com/sudekazan/restorantMenuWeb/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sudekazan/restorantMenuWeb/actions/workflows/ci.yml)

| Müşteri menüsü | Personel ekranı |
|---|---|
| <img src="docs/gorseller/musteri-menu.png" alt="Telefonda müşteri menüsü" width="220"> | <img src="docs/gorseller/mutfak-kanban.png" alt="Siparişlerin aşamalarına göre dizildiği personel ekranı" width="560"> |

## Mimari

```mermaid
flowchart LR
  M["Müşteri (QR)"] --> F
  P["Personel, yönetici, platform"] --> F
  F["React 18 + Vite"] -->|"REST /api/v1"| B["Express 5"]
  F <-->|"Socket.IO"| B
  B --> D[("MongoDB")]
  B --> I["iyzico ya da sahte ödeme"]
  B --> G["Görseller: yerel disk ya da S3"]
```

## Üç zor karar

**1. İki kişi aynı hesabı aynı anda öderse ne olur?**
Kasada alınan ödemede "kalan borç yetiyor mu" kontrolü ile ödenen tutarı artırma, MongoDB'de tek bir atomik güncellemedir. Araya başka ödeme giremez; geç kalan istek reddedilir. Online ödemede tekil indeks, masa hesabı başına tek bekleyen ödemeye izin verir. Müşteri online öderken kasada da ödeme alınırsa kayıt engellenmez: kasiyer uyarılır, fazla tahsilat işaretlenir ve yöneticinin listesine düşer.

**2. İade yarıda kalırsa ne olur?**
Ödeme önce "iade sürüyor" durumuna alınır, böylece aynı anda ikinci iade başlayamaz. Sunucu bu sırada çökerse iyzico'nun parayı iade edip etmediği bilinemez. Bu yüzden 10 dakikadan uzun süren iade otomatik olarak yeniden denenmez, yalnızca işaretlenir ve yönetici elle kontrol eder. Sebep: çift iade, geciken iadeden daha kötüdür.

**3. Restoranların verisi nasıl ayrılıyor?**
Bütün restoranlar aynı veritabanındadır. Personel isteklerinde restoran kimliği istemciden alınmaz; sunucu onu giriş yapan kullanıcının kaydından okur ve sorguları onunla süzer. Canlı bildirimler de restorana özel Socket.IO odalarına gider. Bedeli: her yeni sorguda bu süzgeci unutmamak gerekir. Bu yüzden bir test, yönetici ve personel uçlarının tamamını başka restoranın kayıt kimliğiyle dener; denenmeyen yeni bir uç eklenirse başarısız olur.

Kod: [`payment.service.js`](backend/src/services/payment.service.js), [`auth.js`](backend/src/middlewares/auth.js), [`emitter.js`](backend/src/sockets/emitter.js), [`tenant.isolation.test.js`](backend/test/tenant.isolation.test.js)

## Kurulum

Node 24 ve `127.0.0.1:27017` adresinde çalışan bir MongoDB gerekir.

```bash
git clone https://github.com/sudekazan/restorantMenuWeb.git
cd restorantMenuWeb
npm ci --prefix backend
npm ci --prefix frontend
cp backend/.env.example backend/.env
npm --prefix backend run seed
```

`seed`, `demo-kafe` restoranını silip yeniden kurar; demo giriş bilgilerini ve örnek masa adreslerini ekrana yazar. Sonra iki ayrı terminalde:

```bash
npm --prefix backend run dev
```

```bash
npm --prefix frontend run dev
```

Personel girişi <http://localhost:5173/login> adresindedir. Müşteri menüsü için `seed` çıktısındaki masa adresini açın. Docker ve sunucu kurulumu: [`docs/kurulum.md`](docs/kurulum.md).

## Testler

| Ne | Komut |
|---|---|
| 166 backend testi, gerçek MongoDB'de | `npm --prefix backend test` |
| 10 uçtan uca test (Playwright, Chromium; ikisi telefon görünümünde de çalışır) | `npm ci --prefix e2e`, `npm --prefix e2e run install-browsers`, `npm --prefix e2e test` |

Testler adı `_test` ile biten ayrı veritabanlarını kullanır. CI her push'ta lint, backend testleri, frontend derlemesi ve uçtan uca testleri çalıştırır.

## Bilinen sınırlar

- Gerçek müşteriyle ve canlı iyzico hesabıyla kullanılmadı.
- Yük testi yapılmadı; kaç masayı kaldırdığı ölçülmedi.
- Tek backend süreci için tasarlandı: canlı bildirim odaları ve istek sınırları süreç belleğinde tutulur.
- Arayüz yalnızca Türkçe. KVKK metni taslaktır, hukukçu onayından geçmedi.

## Yapay zekâ kullanımı

Kod, testler ve bu README, Claude Code ile yazıldı; commit'lerdeki `Co-Authored-By` satırları bunu gösterir. Ürün kararları [`CLAUDE.md`](CLAUDE.md) dosyasındaki "Son kararlar" bölümünde tarihleriyle durur.
