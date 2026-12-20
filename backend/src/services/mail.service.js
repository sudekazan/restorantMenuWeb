import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

let transporter = null;
function getTransporter() {
  if (!transporter) {
    const { host, port, secure, user, pass } = env.mail;
    transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: user ? { user, pass } : undefined,
    });
  }
  return transporter;
}

/**
 * E-posta gönderir. Testler `mailService.send`'i node:test `mock.method` ile yakalar.
 * SMTP_HOST yoksa: geliştirmede ve testte içerik sunucu loguna yazılır (sahte ödeme gibi);
 * yayında yalnız uyarı loglanır, içerik (bağlantılar) loglanmaz.
 */
export const mailService = {
  async send({ to, subject, text }) {
    if (!env.mail.host) {
      if (env.isProd) {
        console.warn(`[mail] SMTP_HOST tanımlı değil; "${subject}" e-postası gönderilmedi.`);
      } else {
        console.info(`[mail] SMTP yok, e-posta gönderilmedi (yalnız log):\nKime: ${to}\nKonu: ${subject}\n${text}`);
      }
      return;
    }
    await getTransporter().sendMail({ from: env.mail.from, to, subject, text });
  },
};
