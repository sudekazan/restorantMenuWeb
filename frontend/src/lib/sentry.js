/**
 * Hata takibi (Sentry). VITE_SENTRY_DSN derleme sırasında verilmediyse @sentry/react hiç indirilmez:
 * paket dinamik import ile ayrı bir parçadadır ve yalnız DSN varken yüklenir.
 * Kişisel veri gönderilmez: URL'deki QR token'ı ve sorgu token'ları maskelenir, başlıklar ve konsol iz kayıtları gitmez.
 */

const DSN = import.meta.env.VITE_SENTRY_DSN;
const ENVIRONMENT = import.meta.env.VITE_SENTRY_ENVIRONMENT || import.meta.env.MODE;
const MASK = '[gizli]';
const SENSITIVE_PARAM = /token|code|key|secret|pass|sig|auth|session|email|phone/i;

/** Metindeki QR token'larını (/m/…, /t/…), hassas sorgu parametrelerini ve JWT'leri maskeler. */
export function maskString(value) {
  if (typeof value !== 'string' || !value) return value;
  return value
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, MASK)
    .replace(/(\/(?:m|t)\/)[^/?#\s"']+/g, `$1${MASK}`)
    .replace(/([?&;]([^=&#\s]+)=)([^&#\s"']*)/g, (all, prefix, name) => (SENSITIVE_PARAM.test(name) ? `${prefix}${MASK}` : all));
}

function scrubBreadcrumb(crumb) {
  if (crumb.category === 'console') return null; // konsol logları kişisel veri içerebilir
  if (crumb.message) crumb.message = maskString(crumb.message);
  if (crumb.data) {
    for (const key of ['url', 'from', 'to']) {
      if (crumb.data[key]) crumb.data[key] = maskString(crumb.data[key]);
    }
  }
  return crumb;
}

function scrubEvent(event) {
  if (event.request) {
    if (event.request.url) event.request.url = maskString(event.request.url);
    const ua = event.request.headers?.['User-Agent'];
    event.request.headers = ua ? { 'User-Agent': ua } : undefined; // Referer token içerebilir
    delete event.request.query_string;
    delete event.request.cookies;
    delete event.request.data;
  }
  if (event.user) event.user = event.user.id ? { id: String(event.user.id) } : undefined;
  if (event.message) event.message = maskString(event.message);
  for (const ex of event.exception?.values || []) {
    if (ex.value) ex.value = maskString(ex.value);
  }
  if (Array.isArray(event.breadcrumbs)) event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb).filter(Boolean);
  return event;
}

/** DSN varsa Sentry'yi arka planda yükleyip başlatır; yoksa hiçbir şey yapmaz. */
export function initSentry() {
  if (!DSN) return;
  import('@sentry/react')
    .then(({ init }) => {
      // Yalnız init kullanılır; böylece paketin kullanılmayan kısımları (replay vb.) parçaya girmez.
      init({
        dsn: DSN,
        environment: ENVIRONMENT,
        sendDefaultPii: false,
        tracesSampleRate: 0,
        // Yalnız hatalar: oturum (release health) bilgisi gönderilmez; replay eklenmedi.
        integrations: (defaults) => defaults.filter((i) => i.name !== 'BrowserSession'),
        beforeSend: scrubEvent,
        beforeBreadcrumb: scrubBreadcrumb,
      });
    })
    .catch(() => {
      // Sentry yüklenemezse uygulama etkilenmez
    });
}
