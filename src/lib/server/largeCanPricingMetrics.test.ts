import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { summarizeLargeCanPricing } from "./largeCanPricingMetrics";
import { metricsPeriod } from "./salesMetrics";

describe("summarizeLargeCanPricing", () => {
  it("splits before and after 2026-11-28 and computes selection-to-cart rate and volume discount", () => {
    const period = metricsPeriod("2026-11-20", "2026-11-30");
    const events = [
      // Before introduction: selected 5lt, did not add; another session added 1lt
      {
        type: "select_variant",
        createdAt: new Date("2026-11-25T10:00:00.000Z"),
        visitorId: "v1",
        sessionId: "s1",
        cartId: null,
        orderId: null,
        path: "/shop/olio-extra-vergine-di-oliva-fruttato-leggero-latta",
        productKey: "fruttato-leggero-latta",
        variantKey: "5lt",
        referrer: null,
        userAgent: null,
        data: null,
      },
      {
        type: "add_to_cart",
        createdAt: new Date("2026-11-25T10:05:00.000Z"),
        visitorId: "v2",
        sessionId: "s2",
        cartId: "c1",
        orderId: null,
        path: "/shop/olio-extra-vergine-di-oliva-fruttato-leggero-latta",
        productKey: "fruttato-leggero-latta",
        variantKey: "1lt",
        referrer: null,
        userAgent: null,
        data: { qty: 1 },
      },
      // After introduction: selected 5lt and added 5lt
      {
        type: "select_variant",
        createdAt: new Date("2026-11-29T10:00:00.000Z"),
        visitorId: "v3",
        sessionId: "s3",
        cartId: null,
        orderId: null,
        path: "/shop/olio-evo-latta",
        productKey: "evo-latta",
        variantKey: "5lt",
        referrer: null,
        userAgent: null,
        data: null,
      },
      {
        type: "add_to_cart",
        createdAt: new Date("2026-11-29T10:02:00.000Z"),
        visitorId: "v3",
        sessionId: "s3",
        cartId: "c2",
        orderId: null,
        path: "/shop/olio-evo-latta",
        productKey: "evo-latta",
        variantKey: "5lt",
        referrer: null,
        userAgent: null,
        data: { qty: 2 },
      },
    ];

    const orders = [
      {
        id: "ord-after",
        isTest: false,
        paidAt: new Date("2026-11-29T10:10:00.000Z"),
        channel: "storefront" as const,
        items: [
          {
            productId: "evo-latta",
            variantId: "5lt",
            qty: 2,
            unitPriceCents: 11000,
            lineTotalCents: 22000,
          },
        ],
      },
    ];

    const report = summarizeLargeCanPricing(
      events,
      orders,
      period.start,
      period.endExclusive,
      new Date("2026-11-30T23:59:59.000Z")
    );

    const before = report.periods.find((p) => p.phase === "before");
    const after = report.periods.find((p) => p.phase === "after");

    assert.equal(before?.selectionSessions, 1);
    assert.equal(before?.selectionToCartRate, 0);
    assert.equal(before?.largeCanShareOfCans, 0);

    assert.equal(after?.selectionSessions, 1);
    assert.equal(after?.addToCartSessions, 1);
    assert.equal(after?.selectionToCartRate, 1);
    assert.equal(after?.largeCanShareOfCans, 1);
    assert.equal(after?.paidLargeCanUnits, 2);
    assert.equal(after?.paidLargeCanLiters, 10);
    assert.equal(after?.paidLargeCanRevenueCents, 22000);
    assert.equal(after?.estimatedVolumeDiscountCents, 6000);
    assert.equal(report.changeSelectionToCartPercentagePoints, 100);
  });
});
