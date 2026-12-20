// server.js'in İLK importu olmalı: Sentry, Express ve diğer modüller yüklenmeden başlar.
// SENTRY_DSN boşsa hiçbir şey yapmaz (paket de yüklenmez).
import { env } from './config/env.js';
import { initSentry } from './config/sentry.js';

await initSentry(env.sentry);
