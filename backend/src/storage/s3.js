/**
 * S3 uyumlu depo sürücüsü (AWS S3, Cloudflare R2, MinIO...).
 * Görseller <keyPrefix>products/<ad> anahtarıyla yazılır; adres <publicUrl>/<anahtar> olur.
 *
 * `client` iki yöntemli bir nesne ya da onu döndüren (async) bir fonksiyondur:
 *   putObject({ Bucket, Key, Body, ContentType, CacheControl }), deleteObject({ Bucket, Key })
 * Gerçek istemci createAwsClientLoader ile @aws-sdk/client-s3'ten kurulur; testler sahte istemci verir.
 */
const SAFE_ID = /^[A-Za-z0-9._-]+$/;

export function createS3Storage({ bucket, publicUrl, keyPrefix = '', client }) {
  const base = publicUrl.replace(/\/+$/, '');
  const prefix = keyPrefix ? `${keyPrefix.replace(/^\/+|\/+$/g, '')}/` : '';
  const getClient = typeof client === 'function' ? client : async () => client;
  const keyFor = (id) => `${prefix}products/${id}`;

  return {
    driver: 's3',
    describe: () => `S3 uyumlu depo (kova: ${bucket}, adres: ${base})`,

    async init() {
      await getClient(); // paket eksikse açılışta hata versin
    },

    async save({ name, body, contentType }) {
      const key = keyFor(name);
      const c = await getClient();
      await c.putObject({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: 'public, max-age=604800',
      });
      return { id: name, url: `${base}/${key}` };
    },

    async remove(id) {
      if (!id) return;
      if (!SAFE_ID.test(id)) {
        console.warn(`[storage] Geçersiz görsel kimliği, silinmedi: ${id}`);
        return;
      }
      try {
        const c = await getClient();
        await c.deleteObject({ Bucket: bucket, Key: keyFor(id) });
      } catch (err) {
        console.warn(`[storage] Görsel silinemedi (${id}): ${err.message}`);
      }
    },
  };
}

/** @aws-sdk/client-s3'ü ilk kullanımda yükler. Paket kurulu değilse anlaşılır bir hata verir. */
export function createAwsClientLoader({ region, endpoint, accessKeyId, secretAccessKey, forcePathStyle }) {
  let loading;
  return () => {
    loading ??= import('@aws-sdk/client-s3')
      .then(({ S3Client, PutObjectCommand, DeleteObjectCommand }) => {
        const s3 = new S3Client({
          region,
          ...(endpoint ? { endpoint } : {}),
          forcePathStyle,
          credentials: { accessKeyId, secretAccessKey },
        });
        return {
          putObject: (params) => s3.send(new PutObjectCommand(params)),
          deleteObject: (params) => s3.send(new DeleteObjectCommand(params)),
        };
      })
      .catch((err) => {
        loading = undefined;
        if (err.code === 'ERR_MODULE_NOT_FOUND') {
          throw new Error('STORAGE_DRIVER=s3 için @aws-sdk/client-s3 paketi gerekli: npm --prefix backend install @aws-sdk/client-s3');
        }
        throw err;
      });
    return loading;
  };
}
