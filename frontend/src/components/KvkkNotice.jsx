import React from 'react';
import { AlertTriangle } from 'lucide-react';

/**
 * KVKK md. 10 aydınlatma metni TASLAĞI. Hukuki incelemeden geçmemiştir.
 * Köşeli parantezli yerler hukukçu / restoran tarafından doldurulacak.
 * restaurantName verilirse veri sorumlusu olarak o gösterilir.
 */
export default function KvkkNotice({ restaurantName }) {
  const controller = restaurantName || 'ilgili restoran';

  return (
    <div className="space-y-4 text-xs text-ink-soft leading-relaxed">
      <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 rounded-2xl p-3 font-bold">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <p>Taslak: Bu metin hukuki incelemeden geçmemiştir, yayından önce bir hukukçuya onaylatılmalıdır.</p>
      </div>

      <section className="space-y-1">
        <h3 className="text-sm font-extrabold text-ink">1. Veri sorumlusu</h3>
        <p>
          Kişisel verileriniz, 6698 sayılı Kişisel Verilerin Korunması Kanunu (KVKK) kapsamında veri sorumlusu
          sıfatıyla <strong className="text-ink">{controller}</strong> tarafından işlenir.
        </p>
      </section>

      <section className="space-y-1">
        <h3 className="text-sm font-extrabold text-ink">2. İşlenen kişisel veriler</h3>
        <ul className="list-disc pl-4 space-y-0.5">
          <li>Kartla (online) ödemede ad, soyad, e-posta adresi ve cep telefonu numarası</li>
          <li>Sipariş bilgileri (masa, ürünler, tutarlar, sipariş zamanı)</li>
          <li>Ödeme bilgileri (tutar, bahşiş, ödeme yöntemi ve durumu)</li>
          <li>Ödeme sırasında ödeme kuruluşuna iletilen IP adresi</li>
        </ul>
        <p>
          Ad, soyad, e-posta ve telefon kartla ödemede zorunludur: ödeme kuruluşu iyzico, ödemeyi alabilmek için
          alıcı bilgisini istemektedir; bu bilgiler olmadan ödeme sözleşmesi kurulamaz ve ifa edilemez. Bu bilgiler
          yalnızca ödemenin gerçekleştirilmesi için iyzico'ya iletilir, ödeme kaydında ayrıca saklanmaz. Nakit ya da
          masada fiziksel POS ile ödemede bu bilgiler istenmez.
        </p>
        <p>
          Ödeme ekranında &quot;Bilgilerimi bu cihazda hatırla&quot; kutucuğunu işaretlerseniz bu bilgiler yalnızca
          kullandığınız cihazın tarayıcısında saklanır, sunucularımıza ayrıca kaydedilmez. Kutucuğu kaldırdığınızda
          cihazdaki kayıt silinir. Kutucuk varsayılan olarak işaretsizdir.
        </p>
        <p>
          Kart numaranızın tamamı, son kullanma tarihi ve güvenlik kodu sistemimizde saklanmaz; kart bilgileri ödeme
          kuruluşunun formuna girilir ve ödeme kuruluşu tarafından işlenir. Ödeme kaydında yalnızca kartın markası,
          kart ailesi ve son dört hanesi tutulur.
        </p>
      </section>

      <section className="space-y-1">
        <h3 className="text-sm font-extrabold text-ink">3. İşleme amaçları</h3>
        <p>Siparişinizin alınması ve hazırlanması, ödemenizin gerçekleştirilmesi ve makbuz düzenlenmesi.</p>
      </section>

      <section className="space-y-1">
        <h3 className="text-sm font-extrabold text-ink">4. Aktarım</h3>
        <p>
          Online ödemenin gerçekleştirilmesi için gerekli veriler (ad, soyad, e-posta, telefon, IP adresi, tutar ve
          sipariş kalemleri) ödeme hizmeti sağlayıcısı iyzico'ya aktarılır.
        </p>
      </section>

      <section className="space-y-1">
        <h3 className="text-sm font-extrabold text-ink">5. Toplama yöntemi ve hukuki sebep</h3>
        <p>Verileriniz, masadaki QR kod ile açılan menü ve ödeme ekranları üzerinden elektronik ortamda toplanır.</p>
        <p className="font-semibold text-ink">[Hukuki sebep: hukukçu tarafından belirlenecek]</p>
      </section>

      <section className="space-y-1">
        <h3 className="text-sm font-extrabold text-ink">6. Saklama süresi</h3>
        <p className="font-semibold text-ink">[belirlenecek]</p>
      </section>

      <section className="space-y-1">
        <h3 className="text-sm font-extrabold text-ink">7. Haklarınız</h3>
        <p>
          KVKK'nın 11. maddesi uyarınca kişisel verilerinizin işlenip işlenmediğini öğrenme, bilgi talep etme,
          düzeltilmesini veya silinmesini isteme gibi haklara sahipsiniz. Başvurularınızı{' '}
          <span className="font-semibold text-ink">[iletişim adresi]</span> üzerinden iletebilirsiniz.
        </p>
      </section>
    </div>
  );
}
