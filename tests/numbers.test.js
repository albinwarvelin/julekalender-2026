import test from "node:test";
import assert from "node:assert/strict";
import { formatNumber } from "../public/js/numbers.js";

test("tall vises med høyst to desimaler, norsk komma og uten overflødige nuller", () => {
  for (const [value, expected] of [[0, "0"], [1, "1"], [1.2000000000000002, "1,2"], [1.236, "1,24"], [1.005, "1,01"], [-2.5, "−2,5"], [-0, "0"], [-0.001, "0"], [-0.005, "−0,01"], [10000.4, "10000,4"]]) {
    assert.equal(formatNumber(value), expected, String(value));
  }
});
