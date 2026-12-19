#!/usr/bin/env bash
# backup.sh ile alınmış bir yedeği veritabanına ve görsel klasörüne geri yükler.
# DİKKAT: hedef veritabanındaki koleksiyonlar silinip yedektekilerle değiştirilir.
#
# Kullanım:
#   MONGODB_URI=mongodb://127.0.0.1:27017/qr_restaurant_test bash scripts/restore.sh backups/yedek-....tar
#   bash scripts/restore.sh backups/yedek-....tar --uri mongodb://.../qr_restaurant --yes
#
# Güvenlik:
#   - Adı "_test" ile bitmeyen bir veritabanına --yes bayrağı olmadan yüklemez.
#   - Terminalden çalıştırılınca, onay için hedef veritabanının adını yazmanızı ister.
#   - Yüklemeden önce hedefin o anki hâlini "geri-yukleme-oncesi" etiketiyle yedekler
#     (istemiyorsanız --no-safety-backup).
#   - Mevcut görseller silinmez, "<yedek klasörü>/gorseller-onceki-<tarih>" içine taşınır.
#
# Ayarlar (bayrak ya da ortam değişkeni):
#   --uri / MONGODB_URI, --uploads / UPLOAD_DIR (varsayılan ./uploads), --out / BACKUP_DIR (varsayılan ./backups)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
URI="${MONGODB_URI:-}"
UPLOADS="${UPLOAD_DIR:-./uploads}"
OUT="${BACKUP_DIR:-./backups}"
FILE=""
YES=no
SAFETY=yes

while [ $# -gt 0 ]; do
  case "$1" in
    --uri) URI="$2"; shift 2 ;;
    --uploads) UPLOADS="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --yes) YES=yes; shift ;;
    --no-safety-backup) SAFETY=no; shift ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    -*) echo "Bilinmeyen seçenek: $1" >&2; exit 2 ;;
    *) FILE="$1"; shift ;;
  esac
done

[ -n "$FILE" ] || { echo "Hata: yedek dosyasını verin (ör. backups/yedek-qr_restaurant-20261219-120000.tar)." >&2; exit 2; }
[ -f "$FILE" ] || { echo "Hata: dosya bulunamadı: $FILE" >&2; exit 2; }
[ -n "$URI" ] || { echo "Hata: MONGODB_URI ya da --uri verilmeli." >&2; exit 2; }
command -v mongorestore >/dev/null || { echo "Hata: mongorestore bulunamadı (MongoDB Database Tools kurulu olmalı)." >&2; exit 2; }

TARGET_DB="$(printf '%s' "$URI" | sed -E 's#^[a-z+]+://[^/]*/?##; s#[?].*$##')"
[ -n "$TARGET_DB" ] || { echo "Hata: adreste veritabanı adı yok." >&2; exit 2; }

case "$TARGET_DB" in
  *_test) ;;
  *)
    if [ "$YES" != yes ]; then
      echo "Durduruldu: hedef \"$TARGET_DB\" bir deneme veritabanı değil (adı _test ile bitmiyor)." >&2
      echo "Gerçekten bu veritabanının üzerine yazmak istiyorsanız --yes ekleyin." >&2
      exit 3
    fi
    ;;
esac

WORK="$(mktemp -d "${TMPDIR:-/tmp}/qr-geri.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
tar -xf "$FILE" -C "$WORK"
[ -f "$WORK/db.archive.gz" ] || { echo "Hata: dosya geçerli bir yedek değil (db.archive.gz yok)." >&2; exit 2; }
SOURCE_DB="$(sed -n 's/^veritabani=//p' "$WORK/bilgi.txt")"
SOURCE_DATE="$(sed -n 's/^tarih=//p' "$WORK/bilgi.txt")"

echo "Yedek:  $FILE (veritabanı: $SOURCE_DB, tarih: $SOURCE_DATE)"
echo "Hedef:  $TARGET_DB  (içindeki koleksiyonlar silinip yedektekilerle değiştirilecek)"
echo "Görsel: $UPLOADS"

if [ -t 0 ]; then
  printf 'Onaylamak için hedef veritabanının adını yazın (%s): ' "$TARGET_DB"
  read -r ANSWER
  [ "$ANSWER" = "$TARGET_DB" ] || { echo "Onay verilmedi, hiçbir şey değişmedi."; exit 1; }
elif [ "$YES" != yes ]; then
  echo "Durduruldu: terminal yok, onay alınamadı. Onaylıyorsanız --yes ekleyin." >&2
  exit 3
fi

if [ "$SAFETY" = yes ]; then
  echo "[geri] Önce hedefin şimdiki hâli yedekleniyor..."
  MONGODB_URI="$URI" BACKUP_DIR="$OUT" UPLOAD_DIR="$UPLOADS" BACKUP_LABEL=geri-yukleme-oncesi bash "$SCRIPT_DIR/backup.sh"
fi

echo "[geri] Veritabanı yükleniyor..."
mongorestore --uri="$URI" --archive="$WORK/db.archive.gz" --gzip --drop --quiet \
  --nsInclude="${SOURCE_DB}.*" --nsFrom="${SOURCE_DB}.*" --nsTo="${TARGET_DB}.*"

if [ -f "$WORK/uploads.tar.gz" ]; then
  if [ -d "$UPLOADS" ] && [ -n "$(ls -A "$UPLOADS" 2>/dev/null)" ]; then
    # Klasörün kendisi Docker birimi olabilir, taşınamaz; içeriği kalıcı yedek klasörüne alınır.
    KEEP="${OUT%/}/gorseller-onceki-$(date +%Y%m%d-%H%M%S)"
    mkdir -p "$KEEP"
    find "$UPLOADS" -mindepth 1 -maxdepth 1 -exec mv {} "$KEEP"/ \;
    echo "[geri] Eski görseller taşındı: $KEEP"
  fi
  mkdir -p "$UPLOADS"
  tar -xzf "$WORK/uploads.tar.gz" -C "$UPLOADS"
  echo "[geri] Görseller yüklendi."
fi

echo "[geri] Tamam. Backend'i yeniden başlatmanız önerilir."
