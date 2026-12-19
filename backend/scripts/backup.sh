#!/usr/bin/env bash
# MongoDB veritabanını ve ürün görsellerini tek, tarihli bir dosyaya yedekler.
#
# Kullanım:
#   MONGODB_URI=mongodb://127.0.0.1:27017/qr_restaurant bash scripts/backup.sh
#   bash scripts/backup.sh --uri mongodb://... --out ./backups --uploads ./uploads
#
# Ayarlar (bayrak ya da ortam değişkeni):
#   --uri      / MONGODB_URI   yedeklenecek veritabanı (adres veritabanı adını içermeli)
#   --out      / BACKUP_DIR    yedeklerin yazılacağı klasör (varsayılan: ./backups)
#   --uploads  / UPLOAD_DIR    görsel klasörü (varsayılan: ./uploads); yoksa görsel yedeği atlanır
#   --label    / BACKUP_LABEL  dosya adına eklenecek kısa etiket (ör. geri-yukleme-oncesi)
#
# Çıktı: <out>/yedek-<veritabanı>-<YYYYMMDD-HHMMSS>[-etiket].tar
#   içinde: db.archive.gz (mongodump --archive --gzip), uploads.tar.gz, bilgi.txt
# Gerekenler: mongodump (MongoDB Database Tools), tar, gzip.
set -euo pipefail

URI="${MONGODB_URI:-}"
OUT="${BACKUP_DIR:-./backups}"
UPLOADS="${UPLOAD_DIR:-./uploads}"
LABEL="${BACKUP_LABEL:-}"

while [ $# -gt 0 ]; do
  case "$1" in
    --uri) URI="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --uploads) UPLOADS="$2"; shift 2 ;;
    --label) LABEL="$2"; shift 2 ;;
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
    *) echo "Bilinmeyen seçenek: $1" >&2; exit 2 ;;
  esac
done

if [ -z "$URI" ]; then
  echo "Hata: MONGODB_URI ya da --uri verilmeli." >&2
  exit 2
fi
command -v mongodump >/dev/null || { echo "Hata: mongodump bulunamadı (MongoDB Database Tools kurulu olmalı)." >&2; exit 2; }

# Adresten veritabanı adını çıkar: mongodb://kullanici:sifre@host:27017/ad?secenek
DB_NAME="$(printf '%s' "$URI" | sed -E 's#^[a-z+]+://[^/]*/?##; s#[?].*$##')"
if [ -z "$DB_NAME" ]; then
  echo "Hata: adreste veritabanı adı yok (ör. .../qr_restaurant)." >&2
  exit 2
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
NAME="yedek-${DB_NAME}-${STAMP}${LABEL:+-$LABEL}"
mkdir -p "$OUT"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/qr-yedek.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

echo "[yedek] Veritabanı: $DB_NAME"
mongodump --uri="$URI" --archive="$WORK/db.archive.gz" --gzip --quiet

if [ -d "$UPLOADS" ]; then
  echo "[yedek] Görseller: $UPLOADS"
  COPYFILE_DISABLE=1 tar --no-xattrs -czf "$WORK/uploads.tar.gz" -C "$UPLOADS" .
  HAS_UPLOADS=evet
else
  echo "[yedek] Uyarı: görsel klasörü yok ($UPLOADS), yalnız veritabanı yedeklendi."
  HAS_UPLOADS=hayir
fi

{
  echo "veritabani=$DB_NAME"
  echo "tarih=$STAMP"
  echo "gorseller=$HAS_UPLOADS"
} > "$WORK/bilgi.txt"

COPYFILE_DISABLE=1 tar --no-xattrs -cf "$OUT/$NAME.tar.part" -C "$WORK" .
mv "$OUT/$NAME.tar.part" "$OUT/$NAME.tar"
echo "[yedek] Hazır: $OUT/$NAME.tar ($(du -h "$OUT/$NAME.tar" | cut -f1))"
