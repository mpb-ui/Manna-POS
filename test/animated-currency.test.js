import assert from "node:assert/strict";
import test from "node:test";
import { currencyParts } from "../public/animated-currency.js";

const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const changedPlaces = (before, after) => {
  const oldDigits = new Map(currencyParts(rupiah, before).filter(part => part.digit).map(part => [part.key, part.text]));
  const newDigits = new Map(currencyParts(rupiah, after).filter(part => part.digit).map(part => [part.key, part.text]));
  return [...new Set([...oldDigits.keys(), ...newDigits.keys()])]
    .filter(place => oldDigits.get(place) !== newDigits.get(place)).sort((a, b) => b - a);
};

test("digit Rupiah diidentifikasi dari satuan dengan grouping dan prefix formatter existing", () => {
  for (const [before, after, expected] of [
    [275000, 290000, [4, 3]],
    [299000, 300000, [5, 4, 3]],
    [95000, 110000, [5, 4, 3]],
    [990000, 1005000, [6, 5, 4, 3]],
    [0, 15000, [4, 3, 2, 1]],
    [1500000, 1500000, []]
  ]) {
    assert.deepEqual(changedPlaces(before, after), expected);
    assert.deepEqual(changedPlaces(after, before), expected);
    for (const value of [before, after]) {
      assert.equal(currencyParts(rupiah, value).map(part => part.text).join(""), rupiah.format(value));
    }
  }
  const grouped = currencyParts(rupiah, 1005000);
  assert.deepEqual(grouped.filter(part => part.separator).map(part => [part.key, part.text]), [["group:6", "."], ["group:3", "."]]);
  assert.equal(grouped.find(part => part.key === 0).text, "0");
});

test("formatter yang memakai angka pecahan dan suffix mata uang mempertahankan formatnya", () => {
  const formatter = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
  const parts = currencyParts(formatter, -9320.46);
  assert.equal(parts.map(part => part.text).join(""), formatter.format(-9320.46));
  assert.deepEqual(parts.filter(part => part.digit).map(part => part.key), [3, 2, 1, 0, -1, -2]);
  assert.equal(parts.find(part => part.key === "currency:0").text, "€");
});
