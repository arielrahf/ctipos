import assert from "node:assert/strict";
import { test } from "node:test";
import { isScheduleEmployeeRow } from "../src/domain/scheduleExcel.js";

const columns = {
  number: 0,
  name: 1,
  division: 2,
  days: [3, 4, 5, 6, 7, 8, 9]
};
const allowedCodes = new Set(["M", "E", "MD", "MS", "OFF"]);

test("numbered schedule rows are kept while workbook legends and notes are ignored", () => {
  assert.equal(isScheduleEmployeeRow(
    [1, "Risky", "Barista", "E", "M", "MD", "E", "M", "MD", "OFF"],
    columns,
    allowedCodes
  ), true);
  assert.equal(isScheduleEmployeeRow(
    [2, "Candra", "Server", "INVALID", "M", "E", "M", "E", "M", "OFF"],
    columns,
    allowedCodes
  ), true);
  assert.equal(isScheduleEmployeeRow(
    ["M : Morning Shift", null, null, "Seragam", "Senin", "Kamis"],
    columns,
    allowedCodes
  ), false);
  assert.equal(isScheduleEmployeeRow(
    ["20.00 - 00.00", "20.00 - 00.00", "20.00 - 00.00", "Kitchen", "Kaos Hijau"],
    columns,
    allowedCodes
  ), false);
});

test("sheets without a numbering column still recognize valid employee rows", () => {
  const unnumberedColumns = { ...columns, number: -1, name: 0, division: 1, days: [2, 3, 4, 5, 6, 7, 8] };
  assert.equal(isScheduleEmployeeRow(
    ["Gina", "Server", "M", "E", "MD", "M", "MD", "MD", "OFF"],
    unnumberedColumns,
    allowedCodes
  ), true);
  assert.equal(isScheduleEmployeeRow(
    ["Catatan", "Catatan", "", "", "", "", "", "", ""],
    unnumberedColumns,
    allowedCodes
  ), false);
  assert.equal(isScheduleEmployeeRow(
    ["Catatan seragam", "Divisi", "", "", "", "", "", "", ""],
    unnumberedColumns,
    allowedCodes
  ), false);
});

test("configured outlet codes are accepted by the same Excel row detector", () => {
  const allowedCodes = new Set(["DAY1", "NIGHT", "OFF", "IZIN"]);
  const unnumberedColumns = {
    ...columns,
    number: -1,
    name: 0,
    division: 1,
    days: [2, 3, 4, 5, 6, 7, 8]
  };

  assert.equal(isScheduleEmployeeRow(
    ["Miaw", "Server", "DAY1", "NIGHT", "DAY1", "", "OFF", "IZIN", "NIGHT"],
    unnumberedColumns,
    allowedCodes
  ), true);
});
