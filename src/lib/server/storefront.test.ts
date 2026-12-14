import test from "node:test";
import assert from "node:assert/strict";
import { italyShippingRule, italyShippingCost, isActiveMarketCountry } from "../shippingConfig";
import { applyProductMerchDiscount, isActiveWithinWindow } from "./merchPricing";

test("Italian shipping follows store overrides and the exclusive threshold", () => {
  const rates = italyShippingRule({ shippingFlatCents: 725, freeShippingThresholdCents: 5200 });
  assert.equal(italyShippingCost(rates, 5199), 725);
  assert.equal(italyShippingCost(rates, 5200), 725);
  assert.equal(italyShippingCost(rates, 5201), 0);
  assert.equal(italyShippingCost(rates, 1200, true), 0);
  assert.equal(isActiveMarketCountry("it"), true);
  assert.equal(isActiveMarketCountry("US"), false);
});

test("merch discounts apply percent before fixed cents and never go negative", () => {
  const promo = { discountPercent: 15, discountCents: 300 };
  assert.equal(applyProductMerchDiscount(1801, promo), 1231);
  assert.equal(applyProductMerchDiscount(120, promo), 0);
  assert.equal(applyProductMerchDiscount(1801, null), 1801);
});

test("scheduled prices include both boundaries and exclude the following millisecond", () => {
  const window = { startsAt: new Date(500), endsAt: new Date(700) };
  for (const ms of [499, 500, 700, 701]) {
    assert.equal(isActiveWithinWindow({ ...window, now: new Date(ms) }), ms >= 500 && ms <= 700);
  }
});
