/**
 * Hata takibi (Sentry). SENTRY_DSN boşsa @sentry/node hiç yüklenmez; aşağıdaki işlevler sessizce hiçbir şey yapmaz.
 * Kişisel veri gönderilmez: başlıklar, çerezler, istek gövdesi silinir; URL'deki QR token'ı ve sorgu token'ları maskelenir.
 * Kullanıcı olarak yalnız id gider; rol ve restoran id'si etiket olarak eklenir.
 */

let Sentry = null; // yalnız initSentry DSN ile çağrıldığında dolar

const MASK = '[gizli]';
// Bu adlardaki başlıklar dışında hiçbir başlık gönderilmez.
const SAFE_HEADERS = new Set(['user-agent', 'content-type', 'accept', 'accept-language', 'referer', 'host']);
const SENSITIVE_PARAM = /token|code|key|secret|pass|sig|auth|session|email|phone/i;

/** Metindeki QR token'larını (/m/…, /t/…), hassas sorgu parametrelerini ve JWT'leri maskeler. */
export function maskString(value) {
  if (typeof value !== 'string' || !value) return value;
  return value
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, MASK)
    .replace(/(\/(?:m|t)\/)[^/?#\s"']+/g, `$1${MASK}`)
    .replace(/([?&;]([^=&#\s]+)=)([^&#\s"']*)/g, (all, prefix, name) => (SENSITIVE_PARAM.test(name) ? `${prefix}${MASK}` : all));
}

function maskQuery(query) {
  if (!query) return query;
  if (typeof query === 'string') return maskString(query.startsWith('?') ? query : `?${query}`).replace(/^\?/, '');
  if (Array.isArray(query)) return query.map(([k, v]) => [k, SENSITIVE_PARAM.test(k) ? MASK : v]);
  if (typeof query === 'object') {
    return Object.fromEntries(Object.entries(query).map(([k, v]) => [k, SENSITIVE_PARAM.test(k) ? MASK : v]));
  }
  return query;
}

function scrubRequest(request) {
  if (!request) return request;
  delete request.data;
  delete request.cookies;
  delete request.env;
  if (request.headers) {
    request.headers = Object.fromEntries(
      Object.entries(request.headers).filter(([name]) => SAFE_HEADERS.has(name.toLowerCase())).map(([k, v]) => [k, maskString(v)])
    );
  }
  if (request.url) request.url = maskString(request.url);
  if (request.query_string) request.query_string = maskQuery(request.query_string);
  return request;
}

/** beforeSend: olaydan kişisel veriyi ve gizli anahtarları temizler. Dışarıdan da (testlerde) çağrılır. */
export function scrubEvent(event) {
  if (!event) return event;
  scrubRequest(event.request);
  if (event.user) event.user = event.user.id ? { id: String(event.user.id) } : undefined;
  if (event.message) event.message = maskString(event.message);
  for (const ex of event.exception?.values || []) {
    if (ex.value) ex.value = maskString(ex.value);
  }
  if (Array.isArray(event.breadcrumbs)) {
    event.breadcrumbs = event.breadcrumbs.filter((b) => b.category !== 'console').map(scrubBreadcrumb);
  }
  return event;
}

function scrubBreadcrumb(crumb) {
  if (crumb.message) crumb.message = maskString(crumb.message);
  if (crumb.data?.url) crumb.data.url = maskString(crumb.data.url);
  return crumb;
}

/** SENTRY_DSN varsa Sentry'yi başlatır; yoksa paketi yüklemez. Başladıysa true döner. */
export async function initSentry({ dsn, environment } = {}) {
  if (!dsn || Sentry) return Boolean(Sentry);
  Sentry = await import('@sentry/node');
  Sentry.init({
    dsn,
    environment,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    // Express hataları kendiliğinden yakalanmaz: hangi hatanın beklenmeyen olduğuna errorHandler karar verir.
    integrations: [Sentry.expressIntegration({ shouldHandleError: false })],
    beforeSend: scrubEvent,
    // Konsol logları e-posta adresi ve sıfırlama bağlantısı içerebilir; iz kaydına alınmaz.
    beforeBreadcrumb: (crumb) => (crumb.category === 'console' ? null : scrubBreadcrumb(crumb)),
  });
  console.log(`[sentry] Hata takibi açık (${environment}).`);
  return true;
}

/** Beklenmeyen (5xx) bir hatayı gönderir. Kullanıcıdan yalnız id, rol ve restoran id'si eklenir. */
export function captureUnexpected(err, req) {
  if (!Sentry) return;
  Sentry.withScope((scope) => {
    const user = req?.user;
    if (user?._id) {
      scope.setUser({ id: String(user._id) });
      if (user.role) scope.setTag('role', user.role);
    }
    const restaurantId = req?.restaurantId ?? user?.restaurant;
    if (restaurantId) scope.setTag('restaurant_id', String(restaurantId));
    if (req?.method) scope.setTag('http_method', req.method);
    Sentry.captureException(err);
  });
}

/** Kapanmadan önce bekleyen olayları gönderir (en çok timeoutMs). Sentry kapalıysa hemen döner. */
export async function flushSentry(timeoutMs = 2000) {
  if (!Sentry) return;
  try {
    await Sentry.flush(timeoutMs);
  } catch {
    // gönderilemeyen olay kapanışı engellemesin
  }
}

export function isSentryEnabled() {
  return Boolean(Sentry);
}
