import assert from "node:assert/strict";
import test from "node:test";
import { productInformationHtml } from "../public/product-configurator.js";

test("Informasi Produk omits empty and whitespace-only notes", () => {
  for (const product of [{}, { note: null }, { note: "" }, { note: " \n\t\u00a0" }]) {
    assert.equal(productInformationHtml(product, () => assert.fail("Empty notes should not be escaped")), "");
  }
});

test("Informasi Produk passes the entire stored note to the text escaper", () => {
  const note = "  Minimum 1×1 m.\n\nCatatan <contoh> & ukuran 9 × 6 cm.\n";
  const html = productInformationHtml({ note }, value => {
    assert.equal(value, note);
    return "escaped &lt;contoh&gt;";
  });
  assert.match(html, /Informasi Produk/);
  assert.match(html, /escaped &lt;contoh&gt;/);
  assert.doesNotMatch(html, /<contoh>|<textarea|config-step/);
});
