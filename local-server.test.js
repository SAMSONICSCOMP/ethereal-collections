"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { verifyCredentials } = require("./local-server");

test("rejects incorrect or malformed sign-in credentials", () => {
  assert.equal(verifyCredentials("incorrect-user", "incorrect-password"), false);
  assert.equal(verifyCredentials(null, "incorrect-password"), false);
});

test("accepts the configured existing sign-in credentials", () => {
  assert.equal(verifyCredentials("lolapeju", "BIGSAM"), true);
});
