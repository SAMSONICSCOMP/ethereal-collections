"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { chooseNewestDocument, validateDocument, verifyCredentials } = require("./local-server");

const document = (modifiedAt, customers = []) => ({
  version: 1,
  modifiedAt,
  state: { customers, purchases: [], activities: [], recycleBin: [] }
});

test("chooses the newest version across local and cloud copies", () => {
  const winner = chooseNewestDocument(document(10), [
    { provider: "google", document: document(20) },
    { provider: "microsoft", document: document(15) }
  ]);
  assert.equal(winner.source, "google");
  assert.equal(winner.document.modifiedAt, 20);
});

test("uses cloud data when a fresh local install has no records", () => {
  const winner = chooseNewestDocument(document(0), [
    { provider: "google", document: document(10, [{ id: "customer-1" }]) }
  ]);
  assert.equal(winner.source, "google");
});

test("keeps a newer intentional empty local version", () => {
  const winner = chooseNewestDocument(document(20), [
    { provider: "google", document: document(10, [{ id: "customer-1" }]) }
  ]);
  assert.equal(winner.source, "local");
});

test("validates sync shape and ignores unrelated fields", () => {
  assert.deepEqual(validateDocument({
    ...document(10),
    state: { ...document(10).state, extra: true }
  }), document(10));
  assert.throws(() => validateDocument({ modifiedAt: 10, state: {} }), /missing required/);
});

test("rejects incorrect or malformed sign-in credentials", () => {
  assert.equal(verifyCredentials("incorrect-user", "incorrect-password"), false);
  assert.equal(verifyCredentials(null, "incorrect-password"), false);
});
