import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearDb, connectTestDb, createFixture, disconnectTestDb } from './helpers/db.js';
import { Product, User } from '../src/models/index.js';
import { createOrder, listOrders } from '../src/services/order.service.js';

before(connectTestDb);
after(disconnectTestDb);
beforeEach(clearDb);

describe('Mutfak listesi (Kanban)', () => {
  test('yalnız sipariş kartının kullandığı alanları döner', async () => {
    const fx = await createFixture();
    await Product.updateOne(
      { _id: fx.product._id },
      { optionGroups: [{ name: 'Boyut', type: 'single', choices: [{ name: 'Büyük', priceDelta: 500 }] }] }
    );
    const product = await Product.findById(fx.product._id);
    const [group] = product.optionGroups;
    const waiter = await User.create({
      restaurant: fx.restaurant._id, name: 'Can Garson', email: 'liste@example.com', password: 'test-sifre-123', role: 'waiter',
    });
    await createOrder({
      restaurant: fx.restaurant,
      table: fx.table,
      items: [{
        product: product.id, quantity: 2, note: 'Şekersiz',
        selectedOptions: [{ groupId: group.id, choiceIds: [group.choices[0].id] }],
      }],
      customerNote: 'Acele değil',
      source: 'waiter',
      createdBy: waiter,
    });

    const [order] = await listOrders({ restaurantId: fx.restaurant._id });

    // OrderCard.jsx ve KanbanBoard.jsx'in okuduğu alanlar. Karta yeni alan eklenirse ikisi birlikte değişir.
    assert.deepEqual(Object.keys(order).sort(), [
      '_id', 'createdAt', 'createdBy', 'customerNote', 'items', 'kanbanPosition',
      'orderNumber', 'paymentStatus', 'source', 'status', 'table', 'totalAmount',
    ]);
    assert.deepEqual(Object.keys(order.items[0]).sort(), ['_id', 'name', 'note', 'quantity', 'selectedOptions']);
    assert.deepEqual(order.items[0].selectedOptions, [{ groupName: 'Boyut', choiceName: 'Büyük' }]);
    assert.equal(order.items[0].quantity, 2);
    assert.equal(order.items[0].note, 'Şekersiz');
    assert.equal(order.table.number, 1);
    assert.equal(order.createdBy.name, 'Can Garson');
    assert.equal(order.totalAmount, 21000);
  });
});
