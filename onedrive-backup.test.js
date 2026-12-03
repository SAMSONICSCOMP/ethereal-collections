"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createBackupName,
  createBackupPayload,
  getBackupsToPrune,
  getLatestBackup,
  mergeBackupStates,
  MAX_BACKUPS
} = require("./onedrive-backup-core");

test("creates OneDrive backup files compatible with the app's restore format", () => {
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

test("creates sortable, safe OneDrive backup names", () => {
  assert.equal(createBackupName(new Date("2026-12-03T08:12:34.123Z")), "EtherealCollections-20261203T081234123Z.json");
});

test("prunes only app backups beyond the five newest", () => {
  const files = Array.from({ length: 7 }, (_, index) => ({
    id: `id-${index}`,
    name: `EtherealCollections-20261203T08123412${index}Z.json`
  }));
  files.push({ id: "unrelated", name: "personal-file.json" });

  assert.deepEqual(getBackupsToPrune(files).map((file) => file.name), [
    "EtherealCollections-20261203T081234120Z.json",
    "EtherealCollections-20261203T081234121Z.json"
  ]);
  assert.equal(MAX_BACKUPS, 5);
});

test("selects the latest valid OneDrive backup", () => {
  const files = [
    { id: "older", name: "EtherealCollections-20261202T081234123Z.json" },
    { id: "latest", name: "EtherealCollections-20261203T081234123Z.json" },
    { id: "unrelated", name: "notes.json" }
  ];

  assert.equal(getLatestBackup(files).id, "latest");
  assert.equal(getLatestBackup([{ id: "unrelated", name: "notes.json" }]), null);
});

test("merges records by ID with local records winning collisions", () => {
  const merged = mergeBackupStates(
    {
      customers: [{ id: "same", name: "Local edit" }, { id: "local" }],
      purchases: [],
      activities: [{ id: "local-activity" }],
      recycleBin: []
    },
    {
      customers: [{ id: "same", name: "Cloud edit" }, { id: "cloud" }],
      purchases: [{ id: "cloud-purchase" }],
      activities: [{ id: "cloud-activity" }],
      recycleBin: []
    }
  );

  assert.deepEqual(merged.customers, [
    { id: "same", name: "Local edit" },
    { id: "cloud" },
    { id: "local" }
  ]);
  assert.deepEqual(merged.purchases, [{ id: "cloud-purchase" }]);
  assert.deepEqual(merged.activities, [{ id: "cloud-activity" }, { id: "local-activity" }]);
});
