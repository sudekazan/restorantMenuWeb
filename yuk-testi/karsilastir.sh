#!/usr/bin/env bash
# İki kod sürümünü aynı makinede dönüşümlü ölçer: karsilastir.sh <önceki proje klasörü> <sonraki proje klasörü> [tur]
# Her ölçümden önce veri yeniden kurulur. Çalışan bir MongoDB, k6 ve iki klasörde de kurulu backend paketleri gerekir.
set -euo pipefail

BEFORE=$(cd "$1" && pwd)
AFTER=$(cd "$2" && pwd)
ROUNDS=${3:-3}
HERE=$(cd "$(dirname "$0")" && pwd)
export LOAD_MONGODB_URI=${LOAD_MONGODB_URI:-mongodb://127.0.0.1:27017/qr_restaurant_yuk_test}
PORT=5055
SERVER_PID=
trap '[ -z "$SERVER_PID" ] || kill "$SERVER_PID" 2>/dev/null || true' EXIT

measure() { # <ad> <proje klasörü>
  echo "### $1"
  # Veriyi iki sürüm için de aynı betik kurar
  npm --prefix "$HERE/../backend" run -s load-seed
  (
    cd "$2/backend"
    # .env okunmaz: iki sürüm de aynı ayarlarla açılır
    exec env DOTENV_CONFIG_PATH=/yok NODE_ENV=development IYZICO_MODE=mock PORT=$PORT MONGODB_URI="$LOAD_MONGODB_URI" \
      JWT_SECRET=yuk_testi_icin_sahte_jwt_anahtari_0001 ENCRYPTION_SECRET=yuk_testi_icin_sahte_sifre_anahtari_02 \
      node src/server.js
  ) > /dev/null 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 60); do curl -sf -m 1 "http://127.0.0.1:$PORT/health" > /dev/null && break; sleep 0.5; done
  # Eşik aşılırsa k6 hata koduyla çıkar; karşılaştırma yine de tamamlansın
  API_URL="http://127.0.0.1:$PORT" k6 run -q "$HERE/masalar.js" || echo "(k6 eşiği aşıldı)"
  kill "$SERVER_PID"
  wait "$SERVER_PID" || true
  SERVER_PID=
}

for round in $(seq 1 "$ROUNDS"); do
  measure "ÖNCE $round" "$BEFORE"
  measure "SONRA $round" "$AFTER"
done
