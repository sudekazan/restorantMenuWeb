# Yük testi

50 masa aynı anda menüyü açar, sipariş verir ve hesabına bakar; iki mutfak ekranı siparişleri ilerletir. Ödeme yapılmaz, sunucu sahte ödeme modunda açılır.

[k6](https://k6.io) gerekir (`brew install k6`). Komutlar proje kökünden, Node 24 ile çalışır.

1. Veriyi kurun. Bu komut `qr_restaurant_yuk_test` veritabanını **siler** ve 10 restoran, 100.000 eski siparişle yeniden kurar. Adı `_yuk_test` ile bitmeyen veritabanında çalışmaz.

```bash
npm --prefix backend run load-seed
```

2. Backend'i bu veritabanıyla ayrı bir terminalde açın:

```bash
MONGODB_URI=mongodb://127.0.0.1:27017/qr_restaurant_yuk_test IYZICO_MODE=mock npm --prefix backend run start
```

3. Testi çalıştırın (yaklaşık 65 saniye):

```bash
k6 run -q yuk-testi/masalar.js
```

İlk 10 saniye ısınmadır, sonuca katılmaz. **p95**, isteklerin %95'inin bu süreden kısa sürdüğünü söyler; en yavaş %5 bunun üstündedir. Her ölçümden önce veriyi yeniden kurun; yoksa siparişler birikir ve sonuçlar karşılaştırılamaz.

## Önce / sonra karşılaştırması

`karsilastir.sh`, iki kod sürümünü aynı makinede dönüşümlü üçer kez ölçer. Başka programların çalıştığı bir bilgisayarda aynı kod çok farklı sonuçlar verebildiği için karşılaştırma GitHub Actions'ta yapılır ("Yük testi" iş akışı): bu klasörü değiştiren PR'larda kendiliğinden, Actions sekmesindeki "Run workflow" ile elle çalışır.
