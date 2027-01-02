import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { testRom } from "./test-rom.mjs";

test("the test ROM is the one earlier measurements used", () => {
  const rom = testRom();
  assert.equal(rom.length, 16 + 16_384 + 8192);
  assert.equal(createHash("md5").update(rom).digest("hex"), "44fe00d80ec63805b7791945ac4a96cf");
});
