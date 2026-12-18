import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { appError, clearDb, connectTestDb, createFixture, disconnectTestDb, placeOrder } from './helpers/db.js';
import { Order, TableSession } from '../src/models/index.js';
import { ORDER_STATUSES, ORDER_TRANSITIONS, SUPERVISOR_ROLES } from '../src/models/Order.js';
import { assertTransition, updateOrderStatus } from '../src/services/order.service.js';
import { recordManualPayment } from '../src/services/payment.service.js';
import { closeSession } from '../src/services/session.service.js';

before(connectTestDb);
after(disconnectTestDb);
beforeEach(clearDb);

const ALL_ROLES = ['super_admin', 'admin', 'manager', 'waiter', 'kitchen', 'cashier'];

describe('Sipariş durum geçiş tablosu', () => {
  test('tablodaki her geçiş yetkili rolle kabul, tabloda olmayan her geçiş INVALID_TRANSITION', () => {
    for (const from of ORDER_STATUSES) {
      for (const to of ORDER_STATUSES) {
        if (from === to) continue;
        if (ORDER_TRANSITIONS[from].includes(to)) {
          assert.doesNotThrow(() => assertTransition(from, to, 'admin'), `${from} -> ${to}`);
        } else {
          assert.throws(() => assertTransition(from, to, 'admin'), appError('INVALID_TRANSITION', 409), `${from} -> ${to}`);
        }
      }
    }
  });

  test('iptal ve teslimi geri alma yalnız admin/manager/cashier (ve super_admin)', () => {
    for (const role of ALL_ROLES) {
      const allowed = SUPERVISOR_ROLES.includes(role);
      for (const [from, to] of [['new', 'cancelled'], ['ready', 'cancelled'], ['delivered', 'ready']]) {
        if (allowed) assert.doesNotThrow(() => assertTransition(from, to, role), `${role}: ${from} -> ${to}`);
        else assert.throws(() => assertTransition(from, to, role), appError('TRANSITION_FORBIDDEN', 403), `${role}: ${from} -> ${to}`);
      }
      // Normal ilerleme herkese açık
      assert.doesNotThrow(() => assertTransition('new', 'preparing', role));
    }
    assert.deepEqual([...SUPERVISOR_ROLES].sort(), ['admin', 'cashier', 'manager', 'super_admin']);
  });

  test('veritabanında izinli geçiş uygulanır, geçmişe yazılır; izinsiz geçiş değişiklik yapmaz', async () => {
    const fx = await createFixture();
    const { order } = await placeOrder(fx);
    const base = { orderId: order._id, restaurantId: fx.restaurant._id, role: 'kitchen' };

    const prep = await updateOrderStatus({ ...base, status: 'preparing' });
    assert.equal(prep.status, 'preparing');
    const delivered = await updateOrderStatus({ ...base, status: 'delivered', role: 'waiter' });
    assert.equal(delivered.status, 'delivered');
    assert.ok(delivered.deliveredAt);

    await assert.rejects(updateOrderStatus({ ...base, status: 'new' }), appError('INVALID_TRANSITION'));
    await assert.rejects(updateOrderStatus({ ...base, status: 'ready', role: 'waiter' }), appError('TRANSITION_FORBIDDEN'));

    const undone = await updateOrderStatus({ ...base, status: 'ready', role: 'cashier' });
    assert.equal(undone.status, 'ready');
    assert.equal(undone.deliveredAt, undefined);
    assert.deepEqual(undone.statusHistory.map((h) => h.status), ['new', 'preparing', 'delivered', 'ready']);
  });

  test('iptal edilen sipariş oturum tutarından düşer, sonra güncellenemez', async () => {
    const fx = await createFixture({ price: 10000 });
    const { order, session } = await placeOrder(fx);
    await placeOrder(fx);
    assert.equal((await TableSession.findById(session._id)).totalAmount, 20000);

    await assert.rejects(
      updateOrderStatus({ orderId: order._id, restaurantId: fx.restaurant._id, status: 'cancelled', role: 'waiter' }),
      appError('TRANSITION_FORBIDDEN', 403)
    );
    const cancelled = await updateOrderStatus({
      orderId: order._id, restaurantId: fx.restaurant._id, status: 'cancelled', role: 'manager', cancelReason: 'Müşteri vazgeçti',
    });
    assert.equal(cancelled.status, 'cancelled');
    assert.equal((await TableSession.findById(session._id)).totalAmount, 10000);

    await assert.rejects(
      updateOrderStatus({ orderId: order._id, restaurantId: fx.restaurant._id, status: 'new', role: 'admin' }),
      (err) => err.statusCode === 409
    );
  });

  test('ödemesi alınmış sipariş iptal edilemez (ORDER_PAID)', async () => {
    const fx = await createFixture({ price: 10000 });
    const { order, session } = await placeOrder(fx);
    await recordManualPayment({ restaurantId: fx.restaurant._id, sessionId: session._id, method: 'cash' });

    await assert.rejects(
      updateOrderStatus({ orderId: order._id, restaurantId: fx.restaurant._id, status: 'cancelled', role: 'admin' }),
      appError('ORDER_PAID', 409)
    );
    assert.equal((await Order.findById(order._id)).status, 'new');
  });

  test('aynı anda iki farklı geçiş: yalnız biri kazanır, diğeri ORDER_STATE_CHANGED', async () => {
    const fx = await createFixture();
    const { order } = await placeOrder(fx);
    const base = { orderId: order._id, restaurantId: fx.restaurant._id, role: 'admin' };

    const results = await Promise.allSettled([
      updateOrderStatus({ ...base, status: 'preparing' }),
      updateOrderStatus({ ...base, status: 'cancelled', cancelReason: 'test' }),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.equal(ok.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason.code, 'ORDER_STATE_CHANGED');

    const fresh = await Order.findById(order._id);
    assert.equal(fresh.status, ok[0].value.status);
    assert.equal(fresh.statusHistory.length, 2); // new + kazanan
  });

  test('ödenmemiş masayı zorla kapatma yalnız yetkili rollerde ve nedenle', async () => {
    const fx = await createFixture({ price: 10000 });
    const { session } = await placeOrder(fx);
    const base = { sessionId: session._id, restaurantId: fx.restaurant._id };

    await assert.rejects(closeSession({ ...base, role: 'admin' }), appError('UNPAID_BALANCE', 409));
    for (const role of ['waiter', 'kitchen']) {
      await assert.rejects(
        closeSession({ ...base, force: true, reason: 'Müşteri kaçtı', role }),
        appError('FORCE_CLOSE_FORBIDDEN', 403)
      );
    }
    await assert.rejects(closeSession({ ...base, force: true, reason: 'yok', role: 'cashier' }), appError('FORCE_CLOSE_REASON_REQUIRED'));

    const closed = await closeSession({ ...base, force: true, reason: 'Müşteri kaçtı', role: 'cashier' });
    assert.equal(closed.status, 'closed');
    assert.equal(closed.forceCloseReason, 'Müşteri kaçtı');
  });
});
