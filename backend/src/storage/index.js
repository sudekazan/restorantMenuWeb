import crypto from 'crypto';
import { env } from '../config/env.js';
import { createLocalStorage } from './local.js';
import { createAwsClientLoader, createS3Storage } from './s3.js';

/**
 * Görsel depolama katmanı. Sürücü STORAGE_DRIVER ile seçilir: local (varsayılan) ya da s3.
 * Her sürücü aynı arayüzü verir: init(), save({ name, body, contentType }) → { id, url }, remove(id).
 * remove hiçbir zaman hata fırlatmaz; silinemeyen dosya yalnızca loglanır.
 */
function buildFromEnv() {
  if (env.storage.driver === 's3') {
    const s3 = env.storage.s3;
    return createS3Storage({
      bucket: s3.bucket,
      publicUrl: s3.publicUrl,
      keyPrefix: s3.keyPrefix,
      client: createAwsClientLoader(s3),
    });
  }
  return createLocalStorage({ rootDir: env.uploadDir });
}

let active;

export function getStorage() {
  active ??= buildFromEnv();
  return active;
}

/** Yalnız testler için: etkin sürücüyü değiştirir. null verilirse ortam ayarına döner. */
export function setStorageForTests(storage) {
  active = storage ?? undefined;
}

export const IMAGE_TYPES = Object.freeze({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' });

/** Tahmin edilemez, çakışmayan dosya adı. */
export function newImageName(mimetype) {
  return `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${IMAGE_TYPES[mimetype]}`;
}

/** Dosyanın ilk baytları bildirilen türle uyuşuyor mu (uzantısı değiştirilmiş dosyaları eler). */
export function matchesImageSignature(buffer, mimetype) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
  switch (mimetype) {
    case 'image/jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/png':
      return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/webp':
      return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
    default:
      return false;
  }
}
