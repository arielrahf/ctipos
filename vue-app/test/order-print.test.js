import assert from "node:assert/strict";
import { test } from "node:test";
import { getOrderItemsForCrewPrint } from "../src/domain/orderPrint.js";

test("unsaved orders can print all cart items on every attempt", () => {
  const cart = [
    { cartItemId: "a", id: 1, name: "Kopi", quantity: 2 },
    { cartItemId: "b", id: 2, name: "Teh", quantity: 1 }
  ];

  assert.deepEqual(getOrderItemsForCrewPrint(cart), cart);
  assert.deepEqual(getOrderItemsForCrewPrint(cart), cart);
});

test("saved orders print only new lines and quantity increases", () => {
  const savedItems = [
    { cartItemId: "a", id: 1, name: "Kopi", quantity: 2 },
    { cartItemId: "b", id: 2, name: "Teh", quantity: 1 }
  ];
  const currentItems = [
    { ...savedItems[0], quantity: 3 },
    savedItems[1],
    { cartItemId: "c", id: 3, name: "Cokelat", quantity: 2 }
  ];

  assert.deepEqual(
    getOrderItemsForCrewPrint(currentItems, savedItems).map(item => [item.name, item.quantity]),
    [["Kopi", 1], ["Cokelat", 2]]
  );
});

test("saved items do not print again until the saved order changes", () => {
  const savedItems = [
    { cartItemId: "a", id: 1, name: "Kopi", quantity: 2 }
  ];

  assert.deepEqual(getOrderItemsForCrewPrint(savedItems, savedItems), []);
});
