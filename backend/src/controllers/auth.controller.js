import crypto from 'crypto';
import { env } from '../config/env.js';
import { Restaurant, User } from '../models/index.js';
import { mailService } from '../services/mail.service.js';
import { AppError } from '../utils/AppError.js';
import { signToken } from '../utils/jwt.js';
import { ok } from '../utils/response.js';

export async function login(req, res) {
  const { email, password } = req.body;
  const user = await User.findOne({ email }).select('+password');
  if (!user || !(await user.comparePassword(password))) {
    throw AppError.unauthorized('E-posta veya şifre hatalı.', 'INVALID_CREDENTIALS');
  }
  if (!user.isActive) throw AppError.forbidden('Hesabınız pasif durumda.', 'USER_INACTIVE');

  let restaurant = null;
  if (user.restaurant) {
    restaurant = await Restaurant.findById(user.restaurant);
    if (!restaurant?.isActive) throw AppError.forbidden('Restoran hesabı pasif durumda.', 'RESTAURANT_INACTIVE');
  }

  user.lastLoginAt = new Date();
  await user.save({ validateBeforeSave: false });

  ok(res, { token: signToken(user), user, restaurant });
}

export async function me(req, res) {
  const restaurant = req.restaurantId ? await Restaurant.findById(req.restaurantId) : null;
  ok(res, { user: req.user, restaurant });
}

export async function changePassword(req, res) {
  const user = await User.findById(req.user._id).select('+password');
  if (!(await user.comparePassword(req.body.currentPassword))) {
    throw AppError.badRequest('Mevcut şifre hatalı.', 'INVALID_PASSWORD');
  }
  user.password = req.body.newPassword;
  await user.save();
  ok(res, { token: signToken(user) }); // eski token'lar geçersiz, yenisi döner
}

export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

const hashResetToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

/** Hesap girişe açık mı: aktif kullanıcı ve (varsa) askıda olmayan restoran. */
async function canSignIn(user) {
  if (!user?.isActive) return false;
  if (!user.restaurant) return true;
  const restaurant = await Restaurant.findById(user.restaurant).select('isActive');
  return !!restaurant?.isActive;
}

/**
 * "Şifremi unuttum": hesabın var olup olmadığı belli olmasın diye yanıt her zaman aynıdır.
 * Veritabanında yalnız token'ın sha256 özeti ve 30 dakikalık son geçerlilik zamanı tutulur.
 */
export async function forgotPassword(req, res) {
  const user = await User.findOne({ email: req.body.email });
  if (await canSignIn(user)) {
    const token = crypto.randomBytes(32).toString('hex');
    user.passwordResetTokenHash = hashResetToken(token);
    user.passwordResetExpiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);
    await user.save({ validateBeforeSave: false });

    const link = `${env.clientUrls[0]}/reset-password?token=${token}`;
    // Beklenmez: gönderim süresi yanıttan hesabın varlığını belli etmesin
    mailService
      .send({
        to: user.email,
        subject: 'Şifre sıfırlama bağlantınız',
        text: [
          `Merhaba ${user.name},`,
          '',
          'Şifrenizi sıfırlamak için aşağıdaki bağlantıyı açın. Bağlantı 30 dakika geçerlidir ve bir kez kullanılabilir.',
          '',
          link,
          '',
          'Bu isteği siz yapmadıysanız bu e-postayı yok sayabilirsiniz; şifreniz değişmez.',
        ].join('\n'),
      })
      .catch((err) => console.error('[mail] Şifre sıfırlama e-postası gönderilemedi:', err.message));
  }
  ok(res, { message: 'Bu e-postaya kayıtlı bir hesap varsa şifre sıfırlama bağlantısı gönderdik.' });
}

/** Bağlantıdaki token ile yeni şifre konur; token tek kullanımlıktır ve eski oturumlar kapanır. */
export async function resetPassword(req, res) {
  const user = await User.findOne({
    passwordResetTokenHash: hashResetToken(req.body.token),
    passwordResetExpiresAt: { $gt: new Date() },
  }).select('+password');
  if (!user || !(await canSignIn(user))) {
    throw AppError.badRequest(
      'Şifre sıfırlama bağlantısı geçersiz ya da süresi dolmuş. Lütfen yeni bir bağlantı isteyin.',
      'INVALID_RESET_TOKEN'
    );
  }
  user.password = req.body.password;
  await user.save(); // pre-save: passwordChangedAt güncellenir, token alanları temizlenir
  ok(res, { message: 'Şifreniz değiştirildi. Yeni şifrenizle giriş yapabilirsiniz.' });
}
