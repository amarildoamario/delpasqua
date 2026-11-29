import { toRomeDateISO, type V6EventInput } from "./metricsAnalyticsV6";
import { metricsPeriod } from "./salesMetrics";

export const LARGE_CAN_PRICING_INTRODUCTION_DATE = "2026-11-28";

export type LargeCanOfferDef = {
  productKey: string;
  variantKey: string;
  label: string;
  liters: number;
  priceCents: number;
  compareAtPriceCents: number;
};

export const LARGE_CAN_OFFERS: readonly LargeCanOfferDef[] = [
  { productKey: "evo-latta", variantKey: "3lt", label: "Olio EVO Latta 3 L", liters: 3, priceCents: 7200, compareAtPriceCents: 8400 },
  { productKey: "evo-latta", variantKey: "5lt", label: "Olio EVO Latta 5 L", liters: 5, priceCents: 11000, compareAtPriceCents: 14000 },
  { productKey: "fruttato-leggero-latta", variantKey: "3lt", label: "La Dama Latta 3 L", liters: 3, priceCents: 5400, compareAtPriceCents: 6000 },
  { productKey: "fruttato-leggero-latta", variantKey: "5lt", label: "La Dama Latta 5 L", liters: 5, priceCents: 8500, compareAtPriceCents: 10000 },
  { productKey: "fruttato-medio-latta", variantKey: "3lt", label: "Il Musico Latta 3 L", liters: 3, priceCents: 5400, compareAtPriceCents: 6000 },
  { productKey: "fruttato-medio-latta", variantKey: "5lt", label: "Il Musico Latta 5 L", liters: 5, priceCents: 8500, compareAtPriceCents: 10000 },
  { productKey: "fruttato-intenso-latta", variantKey: "3lt", label: "Il Cavaliere Latta 3 L", liters: 3, priceCents: 5400, compareAtPriceCents: 6000 },
  { productKey: "fruttato-intenso-latta", variantKey: "5lt", label: "Il Cavaliere Latta 5 L", liters: 5, priceCents: 8500, compareAtPriceCents: 10000 },
] as const;

const OFFER_BY_KEY = new Map<string, LargeCanOfferDef>(
  LARGE_CAN_OFFERS.map((offer) => [`${offer.productKey}:${offer.variantKey}`, offer])
);

const CAN_PRODUCT_KEYS = new Set([
  "evo-latta",
  "fruttato-leggero-latta",
  "fruttato-medio-latta",
  "fruttato-intenso-latta",
]);

const trackingStart = metricsPeriod(
  LARGE_CAN_PRICING_INTRODUCTION_DATE,
  LARGE_CAN_PRICING_INTRODUCTION_DATE
).start;

export type LargeCanOrderInput = {
  id: string;
  isTest?: boolean;
  paidAt: Date | null;
  channel?: "storefront" | "quote" | "voucher" | "tasting";
  items?: ReadonlyArray<{
    productId: string;
    variantId: string;
    qty: number;
    unitPriceCents?: number;
    lineTotalCents?: number;
  }>;
};

function normalizeKey(value: string | null | undefined): string {
  return String(value ?? "").trim().toLowerCase();
}

function eventQuantity(data: unknown): number {
  if (!data || typeof data !== "object") return 1;
  const qty = Number((data as { qty?: unknown }).qty);
  return Number.isFinite(qty) && qty > 0 ? Math.round(qty) : 1;
}

export function summarizeLargeCanPricing(
  events: ReadonlyArray<V6EventInput>,
  orders: ReadonlyArray<LargeCanOrderInput>,
  start: Date,
  endExclusive: Date,
  now: Date
) {
  const observedUntil = Math.min(+endExclusive, +now + 1);
  const ranges = [
    { phase: "before" as const, from: +start, until: Math.min(observedUntil, +trackingStart) },
    { phase: "after" as const, from: Math.max(+start, +trackingStart), until: observedUntil },
  ];

  const afterVariantStats = new Map(
    LARGE_CAN_OFFERS.map((offer) => [
      `${offer.productKey}:${offer.variantKey}`,
      {
        ...offer,
        selectionSessions: new Set<string>(),
        addToCartSessions: new Set<string>(),
        addedUnits: 0,
        paidUnits: 0,
        paidRevenueCents: 0,
        estimatedDiscountCents: 0,
      },
    ])
  );

  const periods = ranges
    .filter(({ from, until }) => from < until)
    .map(({ phase, from, until }) => {
      const selectionSessions = new Set<string>();
      const addToCartSessions = new Set<string>();
      const firstSelection = new Map<string, number>();
      const additions: { key: string; at: number; sessionId: string }[] = [];
      const additionsByMethod = { explicit: 0, default: 0, direct: 0, unknown: 0 };
      let largeCanAddedUnits = 0;
      let allCanAddedUnits = 0;

      for (const event of events) {
        const at = event.createdAt.getTime();
        if (at < from || at >= until) continue;
        if (event.type !== "select_variant" && event.type !== "add_to_cart") continue;

        const productKey = normalizeKey(event.productKey);
        const variantKey = normalizeKey(event.variantKey);
        if (!CAN_PRODUCT_KEYS.has(productKey)) continue;

        const offerKey = `${productKey}:${variantKey}`;
        const isLargeCan = OFFER_BY_KEY.has(offerKey);

        if (event.type === "select_variant" && isLargeCan && event.sessionId) {
          selectionSessions.add(event.sessionId);
          const key = JSON.stringify([event.sessionId, offerKey]);
          firstSelection.set(key, Math.min(firstSelection.get(key) ?? Infinity, at));
          if (phase === "after") {
            afterVariantStats.get(offerKey)?.selectionSessions.add(event.sessionId);
          }
        } else if (event.type === "add_to_cart") {
          const qty = eventQuantity(event.data);
          allCanAddedUnits += qty;
          if (isLargeCan) {
            largeCanAddedUnits += qty;
            const method = (event.data as { selectionMethod?: unknown } | null)?.selectionMethod;
            additionsByMethod[isCartSelectionMethod(method) ? method : "unknown"]++;
            if (event.sessionId) {
              addToCartSessions.add(event.sessionId);
              additions.push({ key: JSON.stringify([event.sessionId, offerKey]), at, sessionId: event.sessionId });
            }
            if (phase === "after") {
              const row = afterVariantStats.get(offerKey);
              if (row) {
                row.addedUnits += qty;
                if (event.sessionId) row.addToCartSessions.add(event.sessionId);
              }
            }
          }
        }
      }

      const selectionThenAddSessions = new Set(additions.filter(({ key, at }) => (firstSelection.get(key) ?? Infinity) <= at)
        .map(({ sessionId }) => sessionId)).size;

      const paidOrderIds = new Set<string>();
      let paidLargeCanUnits = 0;
      let paidLargeCanLiters = 0;
      let paidLargeCanRevenueCents = 0;
      let estimatedVolumeDiscountCents = 0;

      for (const order of orders) {
        if (order.isTest || !order.paidAt) continue;
        if (order.channel === "voucher" || order.channel === "tasting") continue;
        const paidAt = order.paidAt.getTime();
        if (paidAt < from || paidAt >= until) continue;

        for (const item of order.items ?? []) {
          const offerKey = `${normalizeKey(item.productId)}:${normalizeKey(item.variantId)}`;
          const offer = OFFER_BY_KEY.get(offerKey);
          if (!offer) continue;

          const unitPrice = item.unitPriceCents ?? offer.priceCents;
          const lineTotal = item.lineTotalCents ?? unitPrice * item.qty;

          paidOrderIds.add(order.id);
          paidLargeCanUnits += item.qty;
          paidLargeCanLiters += item.qty * offer.liters;
          paidLargeCanRevenueCents += lineTotal;

          const discountPerUnit = Math.max(0, offer.compareAtPriceCents - unitPrice);
          const lineDiscount = phase === "after" ? discountPerUnit * item.qty : 0;
          estimatedVolumeDiscountCents += lineDiscount;

          if (phase === "after") {
            const row = afterVariantStats.get(offerKey);
            if (row) {
              row.paidUnits += item.qty;
              row.paidRevenueCents += lineTotal;
              row.estimatedDiscountCents += lineDiscount;
            }
          }
        }
      }

      return {
        phase,
        startDate: toRomeDateISO(new Date(from)),
        endDate: toRomeDateISO(new Date(until - 1)),
        selectionSessions: selectionSessions.size,
        addToCartSessions: addToCartSessions.size,
        selectionThenAddSessions,
        additionsByMethod,
        selectionToCartRate: selectionSessions.size ? selectionThenAddSessions / selectionSessions.size : null,
        largeCanAddedUnits,
        allCanAddedUnits,
        largeCanShareOfCans: allCanAddedUnits ? largeCanAddedUnits / allCanAddedUnits : null,
        paidLargeCanOrders: paidOrderIds.size,
        paidLargeCanUnits,
        paidLargeCanLiters,
        paidLargeCanRevenueCents,
        estimatedVolumeDiscountCents,
      };
    });

  const before = periods.find((p) => p.phase === "before");
  const after = periods.find((p) => p.phase === "after");

  return {
    introductionDate: LARGE_CAN_PRICING_INTRODUCTION_DATE,
    trackingStartsAt: trackingStart.toISOString(),
    periods,
    changeSelectionToCartPercentagePoints:
      before?.selectionToCartRate != null && after?.selectionToCartRate != null
        ? (after.selectionToCartRate - before.selectionToCartRate) * 100
        : null,
    changeLargeCanSharePercentagePoints:
      before?.largeCanShareOfCans != null && after?.largeCanShareOfCans != null
        ? (after.largeCanShareOfCans - before.largeCanShareOfCans) * 100
        : null,
    variantsAfter: [...afterVariantStats.values()].map((row) => ({
      productKey: row.productKey,
      variantKey: row.variantKey,
      label: row.label,
      liters: row.liters,
      priceCents: row.priceCents,
      compareAtPriceCents: row.compareAtPriceCents,
      selectionSessions: row.selectionSessions.size,
      addToCartSessions: row.addToCartSessions.size,
      addedUnits: row.addedUnits,
      paidUnits: row.paidUnits,
      paidRevenueCents: row.paidRevenueCents,
      estimatedDiscountCents: row.estimatedDiscountCents,
    })),
  };
}
import { isCartSelectionMethod } from "@/lib/analytics/cartSnapshot";
