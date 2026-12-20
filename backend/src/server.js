import './instrument.js';
import http from 'http';
import { env } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import app from './app.js';
import { initSocket } from './sockets/index.js';
import { flagStuckRefunds } from './services/payment.service.js';
import { getStorage } from './storage/index.js';
import { flushSentry } from './config/sentry.js';

const STUCK_REFUND_SCAN_MS = 5 * 60 * 1000;

/** Takılı iadeleri açılışta ve 5 dakikada bir işaretler (yeniden denemez, yalnızca işaretler ve loglar). */
function scheduleStuckRefundScan() {
  const scan = () =>
    flagStuckRefunds().catch((err) => console.error('[payment] Takılı iade taraması başarısız:', err.message));
  scan();
  return setInterval(scan, STUCK_REFUND_SCAN_MS).unref();
}

async function bootstrap() {
  const pay = env.iyzico.effective;
  console.log(`[payment] Ödeme modu: ${pay.mode} (${pay.reason})`);
  const storage = getStorage();
  await storage.init();
  console.log(`[storage] Görseller: ${storage.describe()}`);
  await connectDB();

  const server = http.createServer(app);
  const io = initSocket(server);
  const stuckRefundTimer = scheduleStuckRefundScan();

  server.listen(env.port, () => {
    console.log(`[server] http://localhost:${env.port} (${env.nodeEnv}) — Socket.IO aktif`);
  });

  const shutdown = (signal) => {
    console.log(`[server] ${signal} alındı, kapatılıyor...`);
    clearInterval(stuckRefundTimer);
    io.close();
    server.close(async () => {
      await disconnectDB();
      await flushSentry();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (err) => {
    console.error('[server] unhandledRejection:', err);
    shutdown('unhandledRejection');
  });
}

bootstrap().catch((err) => {
  console.error('[server] Başlatılamadı:', err);
  process.exit(1);
});
