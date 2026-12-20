import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/env.js';
import { env } from '../src/config/env.js';
import { captureUnexpected, flushSentry, initSentry, isSentryEnabled, maskString, scrubEvent } from '../src/config/sentry.js';
import { errorHandler } from '../src/middlewares/errorHandler.js';

function fakeRes() {
  return {
    statusCode: 0,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

describe('Sentry: DSN yokken', () => {
  test('başlatılmaz, yakalama ve flush sessizce hiçbir şey yapmaz', async () => {
    assert.equal(env.sentry.dsn, '');
    assert.equal(await initSentry(env.sentry), false);
    assert.equal(await initSentry({ dsn: '' }), false);
    assert.equal(isSentryEnabled(), false);
    assert.doesNotThrow(() => captureUnexpected(new Error('x'), { user: { _id: 'u1', role: 'admin' } }));
    await flushSentry();
  });

  test('errorHandler 500 yanıtını eskisi gibi verir', (t) => {
    t.mock.method(console, 'error', () => {});
    const res = fakeRes();
    errorHandler(new Error('patladı'), { method: 'GET' }, res, () => {});
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error.code, 'INTERNAL_ERROR');
  });
});

describe('Sentry: beforeSend temizleyicisi', () => {
  test('başlıkları, çerezleri, gövdeyi ve kullanıcı ayrıntılarını siler', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc_DEF-123';
    const event = scrubEvent({
      request: {
        url: 'https://menu.ornek.com/api/v1/public/t/QRTOKEN123/orders?token=abc&page=2',
        method: 'POST',
        headers: { Authorization: `Bearer ${jwt}`, Cookie: 'sid=1', 'user-agent': 'UA', 'x-forwarded-for': '1.2.3.4' },
        cookies: { sid: '1' },
        data: { password: 'Gizli123!', email: 'a@b.com', cardNumber: '5528790000000008' },
        query_string: 'token=abc&page=2',
      },
      user: { id: 'u1', email: 'a@b.com', username: 'Ayşe', ip_address: '1.2.3.4' },
      exception: { values: [{ type: 'Error', value: `jwt bozuk: ${jwt}` }] },
      breadcrumbs: [
        { category: 'console', message: 'Kime: a@b.com /reset-password?token=xyz' },
        { category: 'http', data: { url: 'https://x.com/m/QRTOKEN123?token=xyz' } },
      ],
    });

    const text = JSON.stringify(event);
    for (const secret of [jwt, 'Gizli123!', 'a@b.com', 'Ayşe', '5528790000000008', 'QRTOKEN123', 'sid=1', 'xyz', '1.2.3.4']) {
      assert.ok(!text.includes(secret), `gönderilmemeli: ${secret}`);
    }
    assert.equal(event.request.data, undefined);
    assert.equal(event.request.cookies, undefined);
    assert.deepEqual(Object.keys(event.request.headers), ['user-agent']);
    assert.equal(event.request.url, 'https://menu.ornek.com/api/v1/public/t/[gizli]/orders?token=[gizli]&page=2');
    assert.equal(event.request.query_string, 'token=[gizli]&page=2');
    assert.deepEqual(event.user, { id: 'u1' });
    assert.equal(event.breadcrumbs.length, 1);
  });

  test('müşteri menüsü ve sıfırlama bağlantısındaki token maskelenir', () => {
    assert.equal(maskString('/m/abcDEF123'), '/m/[gizli]');
    assert.equal(maskString('https://site/reset-password?token=t0k&x=1'), 'https://site/reset-password?token=[gizli]&x=1');
    assert.equal(maskString('/admin/menu?page=3'), '/admin/menu?page=3');
  });
});
