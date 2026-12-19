/**
 * İlk platform yöneticisini (super_admin) oluşturur: npm run create-super-admin
 * E-posta ve şifre ortam değişkeninden okunur (SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD,
 * isteğe bağlı SUPER_ADMIN_NAME); şifre koda yazılmaz, çıktıya basılmaz.
 * Veritabanında zaten bir super_admin varsa hiçbir şey yapmaz.
 */
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { User } from '../src/models/index.js';
import { email as emailSchema, password as passwordSchema } from '../src/validators/common.js';

const inputSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: z.string().trim().min(2).max(80),
});

/**
 * Çekirdek mantık (testlerde de kullanılır). Bağlantı açık olmalı.
 * Dönüş: { status: 'exists', email } | { status: 'created', email }
 */
export async function createSuperAdmin({ email, password, name } = {}) {
  const existing = await User.findOne({ role: 'super_admin' }).select('email').lean();
  if (existing) return { status: 'exists', email: existing.email };

  const parsed = inputSchema.safeParse({ email, password, name: name || 'Platform Yöneticisi' });
  if (!parsed.success) {
    const err = new Error(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    err.code = 'INVALID_INPUT';
    throw err;
  }
  if (await User.exists({ email: parsed.data.email })) {
    const err = new Error(`${parsed.data.email} adresiyle kayıtlı başka bir kullanıcı var.`);
    err.code = 'EMAIL_TAKEN';
    throw err;
  }

  const user = await User.create({ ...parsed.data, role: 'super_admin' });
  return { status: 'created', email: user.email };
}

async function main() {
  // env.js yalnız betik doğrudan çalıştırıldığında yüklenir (testler kendi ortamını kurar)
  const { connectDB, disconnectDB } = await import('../src/config/db.js');
  const { SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD, SUPER_ADMIN_NAME } = process.env;

  await connectDB();
  try {
    const result = await createSuperAdmin({ email: SUPER_ADMIN_EMAIL, password: SUPER_ADMIN_PASSWORD, name: SUPER_ADMIN_NAME });
    if (result.status === 'exists') {
      console.log(`[super-admin] Zaten bir platform yöneticisi var (${result.email}); hiçbir şey yapılmadı.`);
    } else {
      console.log(`[super-admin] Platform yöneticisi oluşturuldu: ${result.email}`);
    }
  } catch (err) {
    if (err.code === 'INVALID_INPUT') {
      console.error(`[super-admin] SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD geçersiz ya da eksik: ${err.message}`);
    } else {
      console.error(`[super-admin] Oluşturulamadı: ${err.message}`);
    }
    process.exitCode = 1;
  } finally {
    await disconnectDB();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
