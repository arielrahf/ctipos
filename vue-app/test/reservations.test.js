import test from "node:test";
import assert from "node:assert/strict";
import {
  getReservationPaymentAllocation,
  getReservationProgress,
  removePendingReservationCartItems
} from "../src/domain/reservations.js";

test("releasing a reservation removes loaded saved bill items but keeps unsaved cart items", () => {
  const cartItems = [
    { id: 1, pendingOrderId: "saved-order-1" },
    { id: 2 },
    { id: 3, pendingOrderId: "saved-order-2" }
  ];

  assert.deepEqual(removePendingReservationCartItems(cartItems), [{ id: 2 }]);
  assert.equal(cartItems.length, 3);
});

test("reservation target combines DP received with checked-out sales", () => {
  const depositOnlyProgress = getReservationProgress({
    minimum_order: 500_000,
    deposit_received_total: 100_000
  });
  assert.equal(depositOnlyProgress.orderValue, 100_000);
  assert.equal(depositOnlyProgress.remaining, 400_000);

  const progress = getReservationProgress(
    {
      minimum_order: 500_000,
      deposit_received_total: 100_000,
      deposit_balance: 100_000
    },
    [{ total: 250_000, deposit_applied: 0 }]
  );

  assert.deepEqual(progress, {
    minimumOrder: 500_000,
    orderValue: 350_000,
    remaining: 150_000,
    percent: 70
  });
});

test("reservation order value is reduced by item refunds", () => {
  const progress = getReservationProgress(
    { minimum_order: 200_000 },
    [{
      total: 200_000,
      order_items: [
        { order_item_refunds: [{ amount: 25_000 }] },
        { order_item_refunds: [{ amount: 5_000 }] }
      ]
    }]
  );

  assert.equal(progress.orderValue, 170_000);
  assert.equal(progress.remaining, 30_000);
});

test("reservation target counts the payment portion after applying DP", () => {
  const progress = getReservationProgress(
    { minimum_order: 500_000, deposit_received_total: 100_000 },
    [{ total: 400_000, deposit_applied: 100_000 }]
  );

  assert.equal(progress.orderValue, 400_000);
  assert.equal(progress.remaining, 100_000);
});

test("open bill progress includes saved orders and applies remaining deposit once", () => {
  const progress = getReservationProgress(
    {
      minimum_order: 500_000,
      deposit_received_total: 100_000,
      deposit_balance: 60_000
    },
    [],
    [{ total: 250_000 }, { total: 150_000 }]
  );

  assert.equal(progress.orderValue, 440_000);
  assert.equal(progress.remaining, 60_000);
  const afterCheckout = getReservationProgress(
    {
      minimum_order: 500_000,
      deposit_received_total: 100_000,
      deposit_balance: 0
    },
    [{ total: 400_000, deposit_applied: 60_000 }]
  );
  assert.equal(afterCheckout.orderValue, progress.orderValue);
});

test("reservation target restores refunded legacy DP credit without double counting", () => {
  const progress = getReservationProgress(
    { minimum_order: 500_000, deposit_received_total: 100_000 },
    [{
      total: 400_000,
      deposit_applied: 100_000,
      order_items: [{
        order_item_refunds: [{
          amount: 100_000,
          reservation_deposit_refund: 25_000
        }]
      }]
    }]
  );

  assert.equal(progress.orderValue, 325_000);
  assert.equal(progress.remaining, 175_000);
});

test("reservation deposit reduces the amount due and remaining deposit balance", () => {
  assert.deepEqual(getReservationPaymentAllocation(150_000, 100_000), {
    depositApplied: 100_000,
    amountDue: 50_000,
    depositRemaining: 0
  });
  assert.deepEqual(getReservationPaymentAllocation(75_000, 100_000), {
    depositApplied: 75_000,
    amountDue: 0,
    depositRemaining: 25_000
  });
});
