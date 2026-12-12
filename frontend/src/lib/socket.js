import { io } from 'socket.io-client';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || undefined;

// reconnectionAttempts bilerek verilmiyor (varsayılanı sınırsız). Sınır dolunca socket.io-client
// denemeyi bırakıyor ama socket.active true kaldığı için ekran bağlantının öldüğünü anlayamıyordu.

/**
 * Müşteri (QR) ekranı için Socket.IO bağlantısı oluşturur.
 */
export function createCustomerSocket({ qrToken, sessionKey }) {
  return io(SOCKET_URL, {
    auth: { qrToken, ...(sessionKey && { sessionKey }) },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
  });
}

/**
 * Personel / Mutfak ekranı için JWT doğrulamalı Socket.IO bağlantısı oluşturur.
 */
export function createStaffSocket(token) {
  return io(SOCKET_URL, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
  });
}

/**
 * Sekme yeniden öne gelince ya da internet geri gelince kopuk bağlantıyı beklemeden yeniden kurar.
 * Socket bağlıyken sekme öne gelirse yalnızca `onVisible` çağrılır (ör. veriyi tazelemek için);
 * kopuksa yeniden bağlanınca socket'in kendi `connect` olayı çalışır.
 * Dinleyicileri kaldıran bir fonksiyon döndürür.
 */
export function reconnectOnResume(socket, { onVisible } = {}) {
  const reconnect = () => {
    // disconnect() bekleyen deneme zamanlayıcısını iptal eder; sunucu reddettiği için duran
    // socket'i de sıfırlar. Ardından connect() hemen yeni bir deneme başlatır.
    socket.disconnect();
    socket.connect();
  };
  const handleOnline = () => {
    if (!socket.connected) reconnect();
  };
  const handleVisibility = () => {
    if (document.visibilityState !== 'visible') return;
    if (socket.connected) onVisible?.();
    else reconnect();
  };

  window.addEventListener('online', handleOnline);
  document.addEventListener('visibilitychange', handleVisibility);
  return () => {
    window.removeEventListener('online', handleOnline);
    document.removeEventListener('visibilitychange', handleVisibility);
  };
}

/** Socket.IO ack callback'ini Promise'e dönüştürür. */
export function emitWithAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    if (!socket || !socket.connected) {
      reject(new Error('Anlık bağlantı kurulamadı.'));
      return;
    }
    socket.timeout(8000).emit(event, payload, ( timeoutErr, response ) => {
      if (timeoutErr) {
        reject(new Error('Sunucu yanıt vermedi, lütfen tekrar deneyin.'));
        return;
      }
      if (!response?.success) {
        const err = new Error(response?.error?.message || 'İşlem başarısız.');
        err.code = response?.error?.code;
        reject(err);
        return;
      }
      resolve(response.data);
    });
  });
}
