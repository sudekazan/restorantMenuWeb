/**
 * Ortak test nesnesi: veritabanı bağlantısı, her test için ayrı istemci IP'si
 * ve personel olarak giriş yapmış ayrı tarayıcı bağlamları.
 */
import { test as base, expect } from '@playwright/test';
import { connectDb, disconnectDb, tokenFor } from './db.js';

let ipCounter = 0;
/**
 * Her tarayıcı bağlamı ayrı bir cihaz gibi davranır: backend (trust proxy 1) istemci IP'sini
 * X-Forwarded-For'dan okur. Böylece aynı makineden gelen tüm testler tek bir müşterinin
 * dakikalık sipariş sınırını tüketmez.
 */
export function nextClientIp() {
  ipCounter += 1;
  return `10.${process.pid % 250}.${Math.floor(ipCounter / 250) % 250}.${(ipCounter % 250) + 1}`;
}

const DESKTOP = { width: 1280, height: 800 };

export const test = base.extend({
  // eslint-disable-next-line no-empty-pattern
  extraHTTPHeaders: async ({}, use) => {
    await use({ 'X-Forwarded-For': nextClientIp() });
  },

  db: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      await connectDb();
      await use();
      await disconnectDb();
    },
    { scope: 'worker', auto: true },
  ],

  /**
   * Ayrı bir kişi (personel ya da ikinci müşteri) için yeni tarayıcı bağlamı açar.
   * `user` verilirse o kullanıcının oturumu hazır gelir. Test bitince kapanır.
   */
  openActor: async ({ browser, baseURL }, use) => {
    const contexts = [];
    await use(async ({ user, viewport = DESKTOP, isMobile = false } = {}) => {
      const context = await browser.newContext({
        baseURL,
        viewport,
        isMobile,
        hasTouch: isMobile,
        locale: 'tr-TR',
        timezoneId: 'Europe/Istanbul',
        extraHTTPHeaders: { 'X-Forwarded-For': nextClientIp() },
      });
      if (user) await signIn(context, user);
      contexts.push(context);
      return context.newPage();
    });
    await Promise.all(contexts.map((c) => c.close()));
  },
});

/** Giriş ekranını atlayıp bağlama personel oturumu ekler (token localStorage'a yazılır). */
export async function signIn(context, user) {
  const token = tokenFor(user);
  await context.addInitScript((value) => {
    window.localStorage.setItem('qr_staff_token', value);
  }, token);
}

export { expect };
