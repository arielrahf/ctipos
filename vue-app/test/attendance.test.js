import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getAttendanceDisplayName,
  getAttendanceCompletion,
  getJakartaDate,
  getNextAttendanceSession,
  isAttendanceActive
} from "../src/domain/attendance.js";
import {
  getDistanceBetweenCoordinatesMeters,
  isWithinAttendanceGeofence
} from "../src/domain/attendanceGeofence.js";

test("attendance date uses Asia/Jakarta across UTC midnight", () => {
  assert.equal(getJakartaDate("2026-11-21T17:00:00.000Z"), "2026-11-22");
});

test("attendance completion tracks clock-in and clock-out independently", () => {
  assert.deepEqual(
    getAttendanceCompletion({ clock_in_at: "2026-11-22T01:00:00.000Z", clock_out_at: null }),
    { clockIn: true, clockOut: false }
  );
  assert.deepEqual(
    getAttendanceCompletion({ clock_in_at: "2026-11-22T01:00:00.000Z", clock_out_at: "2026-11-22T09:00:00.000Z" }),
    { clockIn: true, clockOut: true }
  );
  assert.deepEqual(getAttendanceCompletion(null), { clockIn: false, clockOut: false });
});

test("attendance history resolves generic names from the linked account", () => {
  const accounts = new Map([
    ["user-1", { display_name: "Hanif", email: "hanif@example.com" }],
    ["user-2", { display_name: "", email: "riki@example.com" }]
  ]);
  assert.equal(getAttendanceDisplayName({
    user_id: "user-1",
    employee_name: "Pengguna"
  }, accounts), "Hanif");
  assert.equal(getAttendanceDisplayName({
    user_id: "user-2",
    employee_name: "PENGGUNA"
  }, accounts), "riki");
  assert.equal(getAttendanceDisplayName({
    user_id: "user-3",
    employee_name: "Hani"
  }, accounts), "Hani");
});

test("attendance is active only after Clock In and before Clock Out", () => {
  assert.equal(isAttendanceActive(null), false);
  assert.equal(isAttendanceActive({ clock_in_at: null, clock_out_at: null }), false);
  assert.equal(isAttendanceActive({
    clock_in_at: "2026-11-22T01:00:00.000Z",
    clock_out_at: null
  }), true);
  assert.equal(isAttendanceActive({
    clock_in_at: "2026-11-22T01:00:00.000Z",
    clock_out_at: "2026-11-22T09:00:00.000Z"
  }), false);
});

test("attendance selects the scheduled session from its clock time", () => {
  const sessions = [
    { number: 1, start_at: "2026-11-22T02:30:00.000Z", end_at: "2026-11-22T06:30:00.000Z" },
    { number: 2, start_at: "2026-11-22T13:00:00.000Z", end_at: "2026-11-22T17:00:00.000Z" }
  ];
  assert.equal(
    getNextAttendanceSession(sessions, [], Date.parse("2026-11-22T01:00:00.000Z")).number,
    1
  );
  assert.equal(
    getNextAttendanceSession(
      sessions,
      [{ session_number: 1, clock_out_at: "2026-11-22T06:30:00.000Z" }],
      Date.parse("2026-11-22T07:00:00.000Z")
    ).number,
    2
  );
  assert.equal(
    getNextAttendanceSession(
      sessions,
      [
        { session_number: 1, clock_out_at: "2026-11-22T06:30:00.000Z" },
        { session_number: 2, clock_out_at: "2026-11-22T17:00:00.000Z" }
      ],
      Date.parse("2026-11-22T17:00:00.000Z")
    ),
    null
  );
});

test("attendance without a scheduled split keeps one clock-in and clock-out pair per day", () => {
  const session = { number: 1, start_at: null, end_at: null };
  assert.equal(getNextAttendanceSession([session], []), session);
  assert.equal(getNextAttendanceSession([session], [{
    session_number: 1,
    clock_out_at: "2026-11-22T09:00:00.000Z"
  }]), null);
});

test("attendance keeps an overnight session open past midnight", () => {
  const session = {
    number: 2,
    start_at: "2026-11-22T13:00:00.000Z",
    end_at: "2026-11-22T17:00:00.000Z"
  };
  assert.equal(
    getNextAttendanceSession([session], [], Date.parse("2026-11-22T16:59:00.000Z")),
    session
  );
  assert.equal(
    getNextAttendanceSession([session], [], Date.parse("2026-11-22T17:00:00.000Z")),
    session
  );
});

test("attendance geofence accepts coordinates inside 100 meters and rejects those outside", () => {
  const workLocation = { latitude: -7.7, longitude: 110.4, radius_m: 100 };
  assert.equal(isWithinAttendanceGeofence({
    latitude: -7.7,
    longitude: 110.4008
  }, workLocation), true);
  assert.equal(isWithinAttendanceGeofence({
    latitude: -7.7,
    longitude: 110.4012
  }, workLocation), false);
  assert.equal(isWithinAttendanceGeofence({ latitude: -7.7, longitude: 110.4 }, null), false);
});

test("attendance geofence rejects invalid coordinates", () => {
  assert.throws(() => getDistanceBetweenCoordinatesMeters(
    { latitude: 91, longitude: 110 },
    { latitude: -7, longitude: 110 }
  ), /Koordinat lokasi tidak valid/);
});
