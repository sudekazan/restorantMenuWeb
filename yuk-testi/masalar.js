/**
 * k6 yük testi: 50 masa menüyü açar, sipariş verir, hesabına bakar; iki mutfak ekranı siparişleri ilerletir.
 * Önce veriyi kurun ve backend'i o veritabanıyla açın (bkz. yuk-testi/README.md).
 */
import http from 'k6/http';
import exec from 'k6/execution';
import { check, sleep } from 'k6';

const API = `${__ENV.API_URL || 'http://127.0.0.1:5050'}/api/v1`;
const PASSWORD = 'yuk-testi-123';
const TABLES = 50; // aynı anda açık masa
const KITCHENS = 2;
const STEPS = ['masa', 'menu', 'siparis', 'hesap', 'mutfak-liste', 'mutfak-durum'];

const phase = (name, startTime, duration) => ({
  [`masalar_${name}`]: { executor: 'constant-vus', exec: 'table', vus: TABLES, startTime, duration, gracefulStop: '5s', tags: { faz: name } },
  ...Object.fromEntries(
    Array.from({ length: KITCHENS }, (_, i) => [
      `mutfak${i}_${name}`,
      { executor: 'constant-vus', exec: 'kitchen', vus: 1, env: { MUTFAK: String(i) }, startTime, duration, gracefulStop: '5s', tags: { faz: name } },
    ])
  ),
});

export const options = {
  // İlk 10 saniye ısınmadır, sonuca katılmaz
  scenarios: { ...phase('isinma', '0s', '10s'), ...phase('olcum', '15s', '45s') },
  summaryTrendStats: ['med', 'p(95)', 'max', 'count'],
  thresholds: {
    checks: ['rate>0.99'],
    'http_req_duration{faz:olcum}': ['p(95)<500'],
    ...Object.fromEntries(STEPS.map((s) => [`http_req_duration{faz:olcum,name:${s}}`, ['max>=0']])),
  },
};

const json = { 'Content-Type': 'application/json' };

function login(email) {
  const res = http.post(`${API}/auth/login`, JSON.stringify({ email, password: PASSWORD }), { headers: json });
  if (res.status !== 200) throw new Error(`Giriş olmadı (${res.status}). Yük verisi kuruldu mu, backend o veritabanında mı?`);
  return res.json('data.token');
}

export function setup() {
  const admin = { headers: { Authorization: `Bearer ${login('yonetici1@yuk.test')}` } };
  return {
    kitchenToken: login('mutfak1@yuk.test'),
    qrTokens: http.get(`${API}/admin/tables`, admin).json('data.#.qrToken'),
    products: http.get(`${API}/admin/products`, admin).json('data.#._id'),
  };
}

let tableIndex; // her sanal kullanıcı kendi masasında kalır
const pick = (list) => list[Math.floor(Math.random() * list.length)];

export function table({ qrTokens, products }) {
  const isFirst = exec.vu.iterationInScenario === 0;
  if (isFirst) tableIndex = exec.scenario.iterationInTest % TABLES;
  const base = `${API}/public/t/${qrTokens[tableIndex]}`;
  // Her masa kendi telefonundan bağlanır: istek sınırı IP başına olduğu için ayrı adres gönderilir
  const headers = { ...json, 'X-Forwarded-For': `10.1.0.${tableIndex + 1}` };
  const params = (name) => ({ headers, tags: { name } });

  if (isFirst) sleep(Math.random() * 8); // masalar aynı saniyede başlamasın
  check(http.get(base, params('masa')), { 'masa 200': (r) => r.status === 200 });
  check(http.get(`${base}/menu`, params('menu')), { 'menü 200': (r) => r.status === 200 });
  sleep(4);
  const items = [{ product: pick(products), quantity: 1 }, { product: pick(products), quantity: 2 }];
  check(http.post(`${base}/orders`, JSON.stringify({ items }), params('siparis')), { 'sipariş 201': (r) => r.status === 201 });
  check(http.get(`${base}/session`, params('hesap')), { 'hesap 200': (r) => r.status === 200 });
  sleep(4);
}

const NEXT = { new: 'preparing', preparing: 'delivered' };

export function kitchen({ kitchenToken }) {
  const headers = { ...json, Authorization: `Bearer ${kitchenToken}` };
  const list = http.get(`${API}/staff/orders`, { headers, tags: { name: 'mutfak-liste' } });
  check(list, { 'mutfak listesi 200': (r) => r.status === 200 });
  // İki mutfak ekranı siparişleri paylaşır, aynı karta dokunmaz
  const mine = list.json('data').filter((o) => NEXT[o.status] && o.orderNumber % KITCHENS === Number(__ENV.MUTFAK));
  for (const order of mine.slice(0, 20)) {
    const res = http.patch(`${API}/staff/orders/${order._id}/status`, JSON.stringify({ status: NEXT[order.status] }), {
      headers, tags: { name: 'mutfak-durum' },
    });
    check(res, { 'durum 200': (r) => r.status === 200 });
  }
  sleep(2);
}

export function handleSummary(data) {
  const row = (label, key) => {
    const v = data.metrics[key]?.values;
    if (!v) return `${label.padEnd(14)} veri yok`;
    const ms = (x) => `${x.toFixed(1)} ms`.padStart(11);
    return `${label.padEnd(14)}${ms(v.med)}${ms(v['p(95)'])}${ms(v.max)}${String(v.count).padStart(8)}`;
  };
  const lines = [
    `${'adım'.padEnd(14)}${'ortanca'.padStart(11)}${'p95'.padStart(11)}${'en yavaş'.padStart(11)}${'istek'.padStart(8)}`,
    ...STEPS.map((s) => row(s, `http_req_duration{faz:olcum,name:${s}}`)),
    row('TOPLAM', 'http_req_duration{faz:olcum}'),
    `Başarılı kontrol: %${(data.metrics.checks.values.rate * 100).toFixed(2)}`,
  ];
  return { stdout: `\n${lines.join('\n')}\n` };
}
