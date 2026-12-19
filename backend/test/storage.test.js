import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { clearDb, connectTestDb, createFixture, disconnectTestDb } from './helpers/db.js';
import app from '../src/app.js';
import { Product, User } from '../src/models/index.js';
import { signToken } from '../src/utils/jwt.js';
import { createLocalStorage } from '../src/storage/local.js';
import { createS3Storage } from '../src/storage/s3.js';
import { matchesImageSignature, setStorageForTests } from '../src/storage/index.js';

// En küçük geçerli imzalar: içerik görsel olarak açılmasa da imza denetimi geçer.
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(24, 2)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(16, 3)]);

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'qr-storage-'));
}

/** S3 istemcisini taklit eder: nesneleri bellekte tutar, çağrıları kaydeder. */
function fakeS3Client({ failDelete = false } = {}) {
  const objects = new Map();
  const calls = [];
  return {
    objects,
    calls,
    async putObject(params) {
      calls.push(['put', params]);
      objects.set(params.Key, params);
    },
    async deleteObject(params) {
      calls.push(['delete', params]);
      if (failDelete) throw new Error('ağ hatası');
      objects.delete(params.Key);
    },
  };
}

describe('Yerel disk sürücüsü', () => {
  test('kaydeder, adres verir, siler; olmayan dosyayı silmek hata vermez', async () => {
    const root = tmpDir();
    const storage = createLocalStorage({ rootDir: root });
    await storage.init();

    const stored = await storage.save({ name: 'a.png', body: PNG, contentType: 'image/png' });
    assert.deepEqual(stored, { id: 'a.png', url: '/uploads/products/a.png' });
    assert.ok(fs.existsSync(path.join(root, 'products', 'a.png')));

    await storage.remove('a.png');
    assert.ok(!fs.existsSync(path.join(root, 'products', 'a.png')));
    await storage.remove('a.png');
    await storage.remove(undefined);
  });

  test('silme klasör dışına çıkamaz', async () => {
    const root = tmpDir();
    fs.writeFileSync(path.join(root, 'gizli.txt'), 'x');
    const storage = createLocalStorage({ rootDir: root });
    await storage.init();
    await storage.remove('../gizli.txt');
    assert.ok(fs.existsSync(path.join(root, 'gizli.txt')));
  });

  test('aynı adla ikinci kez yazmaz', async () => {
    const storage = createLocalStorage({ rootDir: tmpDir() });
    await storage.save({ name: 'b.png', body: PNG });
    await assert.rejects(storage.save({ name: 'b.png', body: PNG }), { code: 'EEXIST' });
  });
});

describe('S3 sürücüsü', () => {
  test('anahtar, içerik türü ve herkese açık adres doğru', async () => {
    const client = fakeS3Client();
    const storage = createS3Storage({ bucket: 'menu', publicUrl: 'https://cdn.example.com/', keyPrefix: '/demo/', client });

    const stored = await storage.save({ name: 'c.webp', body: WEBP, contentType: 'image/webp' });
    assert.deepEqual(stored, { id: 'c.webp', url: 'https://cdn.example.com/demo/products/c.webp' });
    const [kind, params] = client.calls[0];
    assert.equal(kind, 'put');
    assert.equal(params.Bucket, 'menu');
    assert.equal(params.Key, 'demo/products/c.webp');
    assert.equal(params.ContentType, 'image/webp');
    assert.equal(params.Body, WEBP);

    await storage.remove('c.webp');
    assert.deepEqual(client.calls[1], ['delete', { Bucket: 'menu', Key: 'demo/products/c.webp' }]);
    assert.equal(client.objects.size, 0);
  });

  test('silme hatası fırlatılmaz; geçersiz kimlik için istek gitmez', async () => {
    const client = fakeS3Client({ failDelete: true });
    const storage = createS3Storage({ bucket: 'menu', publicUrl: 'https://cdn.example.com', client });
    await storage.remove('d.png');
    await storage.remove('../d.png');
    await storage.remove('');
    assert.equal(client.calls.length, 1);
  });

  test('istemci fonksiyonla tembel yüklenebilir', async () => {
    const client = fakeS3Client();
    let loads = 0;
    const storage = createS3Storage({
      bucket: 'menu',
      publicUrl: 'https://cdn.example.com',
      client: async () => {
        loads += 1;
        return client;
      },
    });
    await storage.init();
    await storage.save({ name: 'e.png', body: PNG, contentType: 'image/png' });
    assert.ok(loads >= 1);
    assert.equal(client.objects.size, 1);
  });
});

test('görsel imzası bildirilen türle uyuşmalı', () => {
  assert.ok(matchesImageSignature(PNG, 'image/png'));
  assert.ok(matchesImageSignature(JPG, 'image/jpeg'));
  assert.ok(matchesImageSignature(WEBP, 'image/webp'));
  assert.ok(!matchesImageSignature(PNG, 'image/jpeg'));
  assert.ok(!matchesImageSignature(Buffer.from('<svg></svg>  '), 'image/png'));
  assert.ok(!matchesImageSignature(Buffer.alloc(3), 'image/png'));
});

describe('Ürün görseli akışı (HTTP)', () => {
  let server;
  let baseUrl;
  let userSeq = 0;

  before(async () => {
    await connectTestDb();
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
  });
  after(async () => {
    setStorageForTests(null);
    await new Promise((resolve) => server.close(resolve));
    await disconnectTestDb();
  });
  beforeEach(clearDb);
  afterEach(() => setStorageForTests(null));

  async function tokenFor(restaurant) {
    userSeq += 1;
    const user = await User.create({
      restaurant: restaurant._id,
      name: 'Test admin',
      email: `storage-admin-${userSeq}@example.com`,
      password: 'test-sifre-123',
      role: 'admin',
    });
    return signToken(user);
  }

  async function upload(productId, token, { body = PNG, type = 'image/png', name = 'urun.png' } = {}) {
    const form = new FormData();
    form.append('image', new Blob([body], { type }), name);
    const res = await fetch(`${baseUrl}/admin/products/${productId}/image`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    return { status: res.status, body: await res.json() };
  }

  async function removeImage(productId, token) {
    const res = await fetch(`${baseUrl}/admin/products/${productId}/image`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    return { status: res.status, body: await res.json() };
  }

  test('yerel diskte yükle, değiştir, kaldır: eski dosyalar silinir', async () => {
    const root = tmpDir();
    const dir = path.join(root, 'products');
    setStorageForTests(createLocalStorage({ rootDir: root }));
    const fx = await createFixture();
    const token = await tokenFor(fx.restaurant);

    const first = await upload(fx.product._id, token);
    assert.equal(first.status, 200);
    const firstId = first.body.data.imagePublicId;
    assert.match(firstId, /^\d+-[0-9a-f]{12}\.png$/);
    assert.equal(first.body.data.imageUrl, `/uploads/products/${firstId}`);
    assert.deepEqual(fs.readdirSync(dir), [firstId]);

    const second = await upload(fx.product._id, token, { body: JPG, type: 'image/jpeg', name: 'yeni.jpg' });
    assert.equal(second.status, 200);
    const secondId = second.body.data.imagePublicId;
    assert.notEqual(secondId, firstId);
    assert.deepEqual(fs.readdirSync(dir), [secondId]);

    const removed = await removeImage(fx.product._id, token);
    assert.equal(removed.status, 200);
    assert.equal(removed.body.data.imageUrl, undefined);
    assert.deepEqual(fs.readdirSync(dir), []);
    const fresh = await Product.findById(fx.product._id).lean();
    assert.equal(fresh.imageUrl, undefined);
    assert.equal(fresh.imagePublicId, undefined);
  });

  test('S3 modunda yükle, değiştir, kaldır: ürün tam adresi tutar, eski nesneler silinir', async () => {
    const client = fakeS3Client();
    setStorageForTests(createS3Storage({ bucket: 'menu', publicUrl: 'https://cdn.example.com', client }));
    const fx = await createFixture();
    const token = await tokenFor(fx.restaurant);

    const first = await upload(fx.product._id, token);
    assert.equal(first.status, 200);
    const firstId = first.body.data.imagePublicId;
    assert.equal(first.body.data.imageUrl, `https://cdn.example.com/products/${firstId}`);
    assert.equal(client.objects.get(`products/${firstId}`).ContentType, 'image/png');

    const second = await upload(fx.product._id, token, { body: WEBP, type: 'image/webp', name: 'yeni.webp' });
    const secondId = second.body.data.imagePublicId;
    assert.deepEqual([...client.objects.keys()], [`products/${secondId}`]);

    await removeImage(fx.product._id, token);
    assert.equal(client.objects.size, 0);
    assert.deepEqual(
      client.calls.map(([kind, p]) => [kind, p.Key]),
      [
        ['put', `products/${firstId}`],
        ['put', `products/${secondId}`],
        ['delete', `products/${firstId}`],
        ['delete', `products/${secondId}`],
      ]
    );
  });

  test('olmayan ürün 404 döner ve depoya hiçbir şey yazılmaz', async () => {
    const client = fakeS3Client();
    setStorageForTests(createS3Storage({ bucket: 'menu', publicUrl: 'https://cdn.example.com', client }));
    const fx = await createFixture();
    const token = await tokenFor(fx.restaurant);

    const res = await upload('64b7f0000000000000000000', token);
    assert.equal(res.status, 404);
    assert.equal(client.calls.length, 0);
  });

  test('türüyle içeriği uyuşmayan dosya reddedilir, eski görsel kalır', async () => {
    const root = tmpDir();
    setStorageForTests(createLocalStorage({ rootDir: root }));
    const fx = await createFixture();
    const token = await tokenFor(fx.restaurant);
    const first = await upload(fx.product._id, token);

    const res = await upload(fx.product._id, token, { body: Buffer.from('<html>kotu dosya</html>'), type: 'image/png' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_FILE_TYPE');
    assert.deepEqual(fs.readdirSync(path.join(root, 'products')), [first.body.data.imagePublicId]);
    const fresh = await Product.findById(fx.product._id).lean();
    assert.equal(fresh.imagePublicId, first.body.data.imagePublicId);
  });

  test('desteklenmeyen tür (ör. SVG) multer aşamasında reddedilir', async () => {
    setStorageForTests(createLocalStorage({ rootDir: tmpDir() }));
    const fx = await createFixture();
    const token = await tokenFor(fx.restaurant);
    const res = await upload(fx.product._id, token, { body: Buffer.from('<svg/>'), type: 'image/svg+xml', name: 'x.svg' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_FILE_TYPE');
  });
});

describe('Depolama ortam ayarları (açılış kontrolü)', () => {
  // env.js içe aktarılırken hata fırlatır; ayrı bir süreçte denenir.
  async function loadEnv(extra) {
    const { execFile } = await import('child_process');
    const base = { ...process.env, STORAGE_DRIVER: '', S3_BUCKET: '', S3_ACCESS_KEY_ID: '', S3_SECRET_ACCESS_KEY: '', S3_PUBLIC_URL: '' };
    return new Promise((resolve) => {
      execFile(
        process.execPath,
        ['--input-type=module', '-e', "await import('./src/config/env.js'); console.log('ACILDI');"],
        { cwd: path.resolve(import.meta.dirname, '..'), env: { ...base, ...extra } },
        (err, stdout, stderr) => resolve({ ok: !err, out: stdout + stderr })
      );
    });
  }

  test('geçersiz sürücü açılışı durdurur', async () => {
    const res = await loadEnv({ STORAGE_DRIVER: 'ftp' });
    assert.equal(res.ok, false);
    assert.match(res.out, /STORAGE_DRIVER geçersiz/);
  });

  test('s3 seçilip ayar eksikse açılış durur, tamsa açılır', async () => {
    const missing = await loadEnv({ STORAGE_DRIVER: 's3', S3_BUCKET: 'menu' });
    assert.equal(missing.ok, false);
    assert.match(missing.out, /S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_PUBLIC_URL/);

    const full = await loadEnv({
      STORAGE_DRIVER: 's3',
      S3_BUCKET: 'menu',
      S3_ACCESS_KEY_ID: 'deneme',
      S3_SECRET_ACCESS_KEY: 'deneme',
      S3_PUBLIC_URL: 'https://cdn.example.com',
    });
    assert.equal(full.ok, true, full.out);
    assert.match(full.out, /ACILDI/);
  });
});

describe('Gerçek @aws-sdk/client-s3 istemcisi (yerel sahte S3 sunucusuna)', () => {
  test('PUT ve DELETE istekleri doğru kova, anahtar, tür ve içerikle gider', async () => {
    const http = await import('http');
    const { createAwsClientLoader } = await import('../src/storage/s3.js');
    const requests = [];
    const fake = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        requests.push({ method: req.method, url: req.url, type: req.headers['content-type'], auth: req.headers.authorization, body: Buffer.concat(chunks) });
        res.writeHead(req.method === 'DELETE' ? 204 : 200, { ETag: '"x"' });
        res.end();
      });
    });
    await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
    try {
      const storage = createS3Storage({
        bucket: 'menu',
        publicUrl: 'http://cdn.local/menu',
        client: createAwsClientLoader({
          region: 'auto',
          endpoint: `http://127.0.0.1:${fake.address().port}`,
          accessKeyId: 'deneme',
          secretAccessKey: 'deneme-gizli',
          forcePathStyle: true,
        }),
      });
      await storage.init();
      const stored = await storage.save({ name: 'f.png', body: PNG, contentType: 'image/png' });
      assert.equal(stored.url, 'http://cdn.local/menu/products/f.png');
      await storage.remove('f.png');

      assert.equal(requests.length, 2);
      const [put, del] = requests;
      assert.equal(put.method, 'PUT');
      assert.match(put.url, /^\/menu\/products\/f\.png(\?|$)/);
      assert.equal(put.type, 'image/png');
      assert.ok(put.body.includes(PNG), 'gövde görselin baytlarını içermeli');
      assert.match(put.auth, /^AWS4-HMAC-SHA256 Credential=deneme\//);
      assert.equal(del.method, 'DELETE');
      assert.match(del.url, /^\/menu\/products\/f\.png(\?|$)/);
    } finally {
      await new Promise((resolve) => fake.close(resolve));
    }
  });
});
