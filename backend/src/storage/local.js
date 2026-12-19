import fs from 'fs';
import path from 'path';

/**
 * Yerel disk sürücüsü (varsayılan). Görseller <rootDir>/products/<ad> olarak yazılır,
 * app.js'teki /uploads statik yolu üzerinden sunulur.
 */
export function createLocalStorage({ rootDir, publicPath = '/uploads' }) {
  const dir = path.resolve(rootDir, 'products');
  const base = publicPath.replace(/\/+$/, '');

  return {
    driver: 'local',
    describe: () => `yerel disk (${dir})`,

    async init() {
      await fs.promises.mkdir(dir, { recursive: true });
    },

    /** @returns {{ id: string, url: string }} id ürünün imagePublicId alanına yazılır. */
    async save({ name, body }) {
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(path.join(dir, name), body, { flag: 'wx' });
      return { id: name, url: `${base}/products/${name}` };
    },

    /** Dosya yoksa sessiz geçer; başka hatada yalnız uyarı yazar (silme hiçbir akışı bozmaz). */
    async remove(id) {
      if (!id) return;
      try {
        await fs.promises.unlink(path.join(dir, path.basename(id)));
      } catch (err) {
        if (err.code !== 'ENOENT') console.warn(`[storage] Görsel silinemedi (${id}): ${err.message}`);
      }
    },
  };
}
