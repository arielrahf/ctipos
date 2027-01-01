import assert from "node:assert/strict";
import { test } from "node:test";
import { claimPreparationOrderNotice } from "../src/domain/preparationOrders.js";

test("preparation order notice is shown once per ticket for its station role", () => {
  const seenTicketIds = new Set();
  const notice = {
    page: "orders",
    preparation_order_id: "ticket-123"
  };

  assert.equal(claimPreparationOrderNotice(seenTicketIds, "barista", notice), "ticket-123");
  assert.equal(claimPreparationOrderNotice(seenTicketIds, "barista", notice), null);
  assert.equal(claimPreparationOrderNotice(seenTicketIds, "kitchen", {
    ...notice,
    preparation_order_id: "ticket-456"
  }), "ticket-456");
  assert.equal(claimPreparationOrderNotice(seenTicketIds, "waiter", {
    ...notice,
    preparation_order_id: "ticket-789"
  }), null);
  assert.equal(seenTicketIds.size, 2);
});
