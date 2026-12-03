"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createBackupPayload
} = require("./backup-core");

test("creates manual backup files compatible with the app's restore format", () => {
  const state = {
    customers: [{ id: "c1" }],
    purchases: [{ id: "p1" }],
    activities: [{ id: "a1" }],
    recycleBin: []
  };

  assert.deepEqual(createBackupPayload(state, "2026-12-03T08:00:00.000Z"), {
    version: 1,
    exportedAt: "2026-12-03T08:00:00.000Z",
    customers: state.customers,
    purchases: state.purchases,
    activities: state.activities,
    recycleBin: []
  });
});
