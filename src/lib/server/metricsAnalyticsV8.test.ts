import test from "node:test";
import assert from "node:assert/strict";
import { summarizeCartBalances } from "./cartBalanceMetrics";
import { computeFunnelsAndSeries, type V6EventInput, type V6OrderInput } from "./metricsAnalyticsV6";
import { summarizeLargeCanPricing } from "./largeCanPricingMetrics";
import { CHECKOUT_INTERNAL } from "./checkoutAudience";
import { analyticsQuality } from "./analyticsFilters";
import { trafficScope } from "@/lib/analytics/traffic";

const time = (hour: string) => new Date(`2026-11-29T${hour}:00Z`);
const period = {
  start: new Date("2026-11-07T23:00:00Z"),
  endExclusive: new Date("2026-11-29T23:00:00Z"),
  startISO: "2026-11-08",
  endISO: "2026-11-29",
  now: time("21:00"),
};

const session = { sessionId: "session-1", visitorId: "visitor-1", cartId: "cart-1" };
const event = (type: string, hour: string, props: Partial<V6EventInput> = {}): V6EventInput =>
  ({ ...session, type, createdAt: time(hour), ...props });

function attempt(id: string, hour: string, extra: Partial<V6OrderInput> = {}): V6OrderInput {
  return {
    id, createdAt: time(hour), updatedAt: time("13:00"), paidAt: null, status: "SCADUTO",
    stripeCheckoutSessionId: `cs_live_${id}`, totalCents: 2000, isTest: false, events: [
      { type: "ANALYTICS_CONTEXT", metaJson: JSON.stringify({ ...session, env: "prod" }) },
    ], ...extra,
  };
}

test("commercial is the default scope and all combines production traffic", () => {
  assert.deepEqual(analyticsQuality(trafficScope()), { env: "prod", isInternal: false });
  assert.deepEqual(analyticsQuality(trafficScope("internal")), { env: "prod", isInternal: true });
  assert.deepEqual(analyticsQuality(trafficScope(undefined, "1")), { env: "prod" });
});

test("unpaid retries in one verified cart are one opportunity and stay open while an attempt can still be paid", () => {
  const first = attempt("first", "12:00", { totalCents: 1000 });
  const retry = attempt("retry", "12:30", { totalCents: 1500 });
  const closed = computeFunnelsAndSeries({ ...period, events: [], orders: [retry, first] }).checkoutCohort;
  assert.equal(closed.stripeCheckoutsStarted, 2);
  assert.equal(closed.amountsCents.definitiveClosedUnpaid, 2500);
  assert.equal(closed.opportunities.uniqueStarted, 1);
  assert.equal(closed.opportunities.additionalAttempts, 1);
  assert.equal(closed.opportunities.closedUnpaidCents, 1500);

  const open = computeFunnelsAndSeries({ ...period, events: [], orders: [first, { ...retry, status: "IN_ATTESA" }] }).checkoutCohort;
  assert.equal(open.opportunities.uniqueOpen, 1);
  assert.equal(open.opportunities.uniqueClosedUnpaid, 0);
});

test("a paid quote can share a site session without counting as ecommerce conversion", () => {
  const events = [event("page_view", "10:55", { path: "/shop/" })];
  const quote = attempt("quote-order", "12:00", { quoteId: "quote", paidAt: time("12:01") });
  const internal = attempt("internal-order", "12:10", { events: [{ type: CHECKOUT_INTERNAL, metaJson: null }] });
  const summary = computeFunnelsAndSeries({ ...period, events, orders: [quote, internal] });
  assert.equal(summary.sessionFunnel.purchaseRate, 0);
  assert.equal(summary.checkoutCohort.siteSessionsWithStripeCheckout, 1);
  assert.equal(summary.checkoutCohort.storefrontSessionsWithStripeCheckout, 0);
  assert.equal(summary.checkoutCohort.stripeCheckoutsStarted, 1);
  assert.equal(summary.daily.at(-1)?.paidOrders, 1);
  assert.equal(computeFunnelsAndSeries({ ...period, events, orders: [quote, internal], traffic: "internal" }).checkoutCohort.stripeCheckoutsStarted, 1);
});

test("a cart snapshot uses final quantities and prices and leaves legacy balances unavailable", () => {
  const events = [
    { ...event("add_to_cart", "11:00"), data: { qty: 3, unitPriceCents: 1000 } },
    { ...event("update_cart_quantity", "12:00"), data: { delta: -2 } },
    { ...event("cart_snapshot", "12:01"), data: { lines: [{ productId: "oil", variantId: "3lt", qty: 1, unitPriceCents: 1100 }] } },
    { ...event("add_to_cart", "13:30", { cartId: "legacy" }), data: { qty: 1 } },
  ];
  assert.deepEqual(summarizeCartBalances(events), {
    trackedCarts: 2, cartsWithFinalSnapshot: 1, cartsWithPricedFinalSnapshot: 1, finalObservedUnits: 1,
    finalObservedListValueCents: 1100, addedUnits: 4, removedUnits: 2, unquantifiedMutations: 0,
  });
  assert.equal(summarizeCartBalances([...events, event("clear_cart", "14:30")]).finalObservedListValueCents, null);
});

test("large-can conversion requires selection before an addition of the same variant", () => {
  const can = { productKey: "evo-latta", variantKey: "5lt" };
  const events = [
    event("add_to_cart", "10:00", { ...can, data: { qty: 2, selectionMethod: "default" } }),
    event("select_variant", "10:01", can),
    event("add_to_cart", "10:02", { ...can, variantKey: "3lt", data: { qty: 1, selectionMethod: "direct" } }),
  ];
  const after = summarizeLargeCanPricing(events, [], period.start, period.endExclusive, period.now).periods.find((row) => row.phase === "after");
  assert.equal(after?.selectionThenAddSessions, 0);
  assert.equal(after?.additionsByMethod.default, 1);
});
