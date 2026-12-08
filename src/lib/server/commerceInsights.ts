import type { PrismaClient } from "@/generated/prisma";
import { acquisitionSource, ACQUISITION_LABELS, isSitePage } from "@/lib/analytics/acquisition";
import { trafficScope, type TrafficScope } from "@/lib/analytics/traffic";
import { analyticsQuality } from "./analyticsFilters";
import { CART_BALANCE_TYPES, summarizeCartBalances } from "./cartBalanceMetrics";
import { metricsPeriod } from "./salesMetrics";
import { CHECKOUT_AUDIENCE_TYPES, checkoutMatchesScope } from "./checkoutAudience";
import { computeFunnelsAndSeries, toRomeDateISO, type V6OrderInput } from "./metricsAnalyticsV6";
import { summarizeBlogCards } from "./blogCardMetrics";
import { summarizeLargeCanPricing } from "./largeCanPricingMetrics";
import { summarizeCampaignMetrics } from "./campaignMetrics";
import { readVoucherCheckouts } from "./voucherMetrics";
import { readTastingStripeCheckouts } from "./tastingStripeCheckouts";

export type InsightEvent = {
  isInternal?: boolean;
  type: string; createdAt: Date; visitorId: string; sessionId: string;
  cartId: string | null; orderId: string | null; path: string | null;
  productKey?: string | null; variantKey?: string | null;
  referrer: string | null; userAgent: string | null; data: unknown;
};
type InsightOrder = {
  id: string; quoteId?: string | null; userAgent?: string | null;
  channel?: "storefront" | "quote" | "voucher" | "tasting";
  proposalId?: string | null;
  failedAt?: Date | null;
  email?: string | null; totalCents?: number;
  refundCents?: number | null; refundedAt?: Date | null;
  createdAt: Date; paidAt: Date | null; isTest: boolean; stripeCheckoutSessionId: string | null;
  status?: string; updatedAt?: Date;
  internal?: boolean;
  items?: { productId: string; variantId: string; qty: number; unitPriceCents?: number; lineTotalCents?: number }[];
  events: { metaJson: string | null; type?: string; createdAt?: Date; toStatus?: string | null }[];
};

export function readBehaviorEvents(db: Pick<PrismaClient, "analyticsEvent">, start: Date, endExclusive: Date, traffic: TrafficScope) {
  return db.analyticsEvent.findMany({
    where: {
      ...analyticsQuality(traffic),
      createdAt: { gte: start, lt: endExclusive },
      type: { in: ["page_view", ...CART_BALANCE_TYPES, "checkout_canceled", "purchase", "product_view",
        "select_variant", "view_cart", "checkout_click", "begin_checkout", "contact_click", "blog_product_click"] },
    },
    select: { type: true, createdAt: true, visitorId: true, sessionId: true, cartId: true, orderId: true,
      path: true, productKey: true, variantKey: true, referrer: true, userAgent: true, data: true, isInternal: true },
  });
}
const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Rome", weekday: "short", hour: "2-digit", hourCycle: "h23" });
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dayLabels = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"];
const avg = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

function context(order: InsightOrder, includeInternal: boolean) {
  for (const event of order.events) {
    try {
      const value = JSON.parse(event.metaJson ?? "null");
      if (typeof value?.visitorId === "string" && typeof value.sessionId === "string" && (includeInternal || value.env === "prod")) return value as { visitorId: string; sessionId: string };
    } catch { /* Historical orders may have no valid context. */ }
  }
  return null;
}

function classifyDeviceUA(ua?: string | null) {
  if (!ua || /bot|spider|crawl|headless|playwright|puppeteer/i.test(ua)) return "unknown";
  if (/ipad|tablet/i.test(ua)) return "tablet";
  if (/mobi|android|iphone/i.test(ua)) return "mobile";
  return "desktop";
}

export function summarizeCommerceInsights(orders: InsightOrder[], events: InsightEvent[], history: InsightEvent[], start: Date, endExclusive: Date, scope: TrafficScope | boolean = "commercial", additionalStripeCheckouts: V6OrderInput[] = orders.filter((order) => order.channel === "voucher")) {
  const traffic = typeof scope === "boolean" ? trafficScope(undefined, scope) : scope;
  const includeInternal = traffic !== "commercial";
  const inRange = (date: Date) => date >= start && date < endExclusive;
  const dayParts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(endExclusive.getTime() - 1));
  const dayPart = (type: string) => dayParts.find((part) => part.type === type)!.value;
  const hourlyDay = `${dayPart("year")}-${dayPart("month")}-${dayPart("day")}`;
  const dailyPeriod = metricsPeriod(hourlyDay, hourlyDay);
  const inDay = (date: Date) => inRange(date) && date >= dailyPeriod.start && date < dailyPeriod.endExclusive;
  const uniqueOrders = [...new Map(orders.filter((o) => !o.isTest).map((o) => [o.id, o])).values()];
  const paid = uniqueOrders.filter((o) => o.paidAt && inRange(o.paidAt));
  const sessions = new Map<string, InsightEvent>();
  const visits = new Map<string, InsightEvent[]>();
  for (const event of [...history, ...events]) {
    if (event.type !== "page_view" || !isSitePage(event.path) || !event.visitorId || event.createdAt >= endExclusive) continue;
    const list = visits.get(event.visitorId) ?? [];
    list.push(event); visits.set(event.visitorId, list);
    if (inRange(event.createdAt) && event.sessionId) {
      const first = sessions.get(event.sessionId);
      if (!first || event.createdAt < first.createdAt) sessions.set(event.sessionId, event);
    }
  }
  const sourceCounts = new Map<keyof typeof ACQUISITION_LABELS, number>();
  for (const event of sessions.values()) {
    const meta = event.data && typeof event.data === "object" ? (event.data as { meta?: { acquisition?: { source?: string } } }).meta : undefined;
    const stored = meta?.acquisition?.source;
    const source = stored && Object.hasOwn(ACQUISITION_LABELS, stored) ? stored as keyof typeof ACQUISITION_LABELS : acquisitionSource(event.userAgent ?? "", event.referrer).source;
    sourceCounts.set(source, (sourceCounts.get(source) ?? 0) + 1);
  }
  const legacyLinks = new Map(events.filter((e) => e.type === "purchase" && e.orderId).map((e) => [e.orderId!, e]));
  const decisionDays: number[] = [], decisionSessions: number[] = [];
  const sourceOrders = new Map<keyof typeof ACQUISITION_LABELS, number>();
  let unattributedOrders = 0;
  let ordersWithSession = 0;
  let ordersWithDevice = 0;
  let quotePaidOrders = 0;
  let voucherPaidOrders = 0;
  for (const order of paid) {
    if (order.quoteId) quotePaidOrders++;
    if (order.channel === "voucher") voucherPaidOrders++;
    const attributable = checkoutMatchesScope(order, traffic);
    const saved = attributable ? context(order, includeInternal) : null;
    const legacy = attributable ? legacyLinks.get(order.id) : undefined;
    const sessionId = saved?.sessionId;
    const visitorId = saved?.visitorId ?? legacy?.visitorId;
    let orderSource: keyof typeof ACQUISITION_LABELS | null = null;
    let sessionEv: InsightEvent | undefined;
    if (sessionId && sessions.has(sessionId)) {
      const ev = sessions.get(sessionId)!;
      sessionEv = ev;
      const meta = ev.data && typeof ev.data === "object" ? (ev.data as { meta?: { acquisition?: { source?: string } } }).meta : undefined;
      const stored = meta?.acquisition?.source;
      orderSource = stored && Object.hasOwn(ACQUISITION_LABELS, stored) ? stored as keyof typeof ACQUISITION_LABELS : acquisitionSource(ev.userAgent ?? "", ev.referrer).source;
    } else if (visitorId) {
      const userVisits = visits.get(visitorId) ?? [];
      if (userVisits.length > 0) {
        const first = userVisits[0];
        sessionEv = first;
        const meta = first.data && typeof first.data === "object" ? (first.data as { meta?: { acquisition?: { source?: string } } }).meta : undefined;
        const stored = meta?.acquisition?.source;
        orderSource = stored && Object.hasOwn(ACQUISITION_LABELS, stored) ? stored as keyof typeof ACQUISITION_LABELS : acquisitionSource(first.userAgent ?? "", first.referrer).source;
      }
    }
    if (sessionEv) ordersWithSession++;
    if (orderSource) sourceOrders.set(orderSource, (sourceOrders.get(orderSource) ?? 0) + 1);
    else unattributedOrders++;

    const evMeta = sessionEv?.data && typeof sessionEv.data === "object" ? (sessionEv.data as { meta?: { device?: string } }).meta : undefined;
    const dev = (evMeta?.device && evMeta.device !== "unknown" ? evMeta.device : null)
      ?? (classifyDeviceUA(sessionEv?.userAgent) !== "unknown" ? classifyDeviceUA(sessionEv?.userAgent) : classifyDeviceUA(attributable ? order.userAgent : null));
    if (dev !== "unknown") ordersWithDevice++;

    if (!visitorId) continue;
    const before = (visits.get(visitorId) ?? []).filter((e) => e.createdAt <= order.paidAt!);
    if (!before.length) continue;
    const first = before.reduce((min, e) => Math.min(min, e.createdAt.getTime()), Infinity);
    decisionDays.push((order.paidAt!.getTime() - first) / 86_400_000);
    const measured = new Set(before.map((e) => e.sessionId).filter(Boolean));
    if (saved?.sessionId) measured.add(saved.sessionId);
    decisionSessions.push(measured.size);
  }
  const ordersWithSource = paid.length - unattributedOrders;
  const storefrontPaidOrders = paid.length - quotePaidOrders - voucherPaidOrders;

  const buckets = (count: number) => Array.from({ length: count }, () => ({ visits: new Set<string>(), carts: new Set<string>(), orders: new Set<string>() }));
  const hours = buckets(24), days = buckets(7);
  const bucketIndexes = (date: Date) => {
    const parts = clock.formatToParts(date);
    return [Number(parts.find((p) => p.type === "hour")!.value), weekdays.indexOf(parts.find((p) => p.type === "weekday")!.value)];
  };
  // A visit/cart is counted once in its first observed bucket inside the selected period.
  const cartStarts = new Map<string, InsightEvent>();
  for (const e of events) if (e.type === "add_to_cart" && e.cartId && inRange(e.createdAt)) {
    const previous = cartStarts.get(e.cartId);
    if (!previous || e.createdAt < previous.createdAt) cartStarts.set(e.cartId, e);
  }
  for (const [id, e] of sessions) days[bucketIndexes(e.createdAt)[1]].visits.add(id);
  for (const [id, e] of cartStarts) days[bucketIndexes(e.createdAt)[1]].carts.add(id);
  for (const o of paid) days[bucketIndexes(o.paidAt!)[1]].orders.add(o.id);
  // Daily deduplication is independent of the first occurrence in the full
  // selected range: a session/cart can span the midnight boundary.
  const dailySessions = new Map<string, InsightEvent>();
  const dailyCarts = new Map<string, InsightEvent>();
  for (const e of events) {
    if (!inDay(e.createdAt)) continue;
    const target = e.type === "page_view" && isSitePage(e.path) && e.visitorId && e.sessionId ? dailySessions
      : e.type === "add_to_cart" && e.cartId ? dailyCarts : null;
    const key = target === dailySessions ? e.sessionId : e.cartId;
    if (!target || !key) continue;
    const previous = target.get(key);
    if (!previous || e.createdAt < previous.createdAt) target.set(key, e);
  }
  for (const [id, e] of dailySessions) hours[bucketIndexes(e.createdAt)[0]].visits.add(id);
  for (const [id, e] of dailyCarts) hours[bucketIndexes(e.createdAt)[0]].carts.add(id);
  for (const o of paid) if (inDay(o.paidAt!)) hours[bucketIndexes(o.paidAt!)[0]].orders.add(o.id);
  const serialize = (bucket: typeof hours[number], label: string) => ({ label, visits: bucket.visits.size, carts: bucket.carts.size, orders: bucket.orders.size });
  const startISO = toRomeDateISO(start);
  const now = new Date();
  const v6 = computeFunnelsAndSeries({
    orders,
    additionalStripeCheckouts,
    events,
    history,
    start,
    endExclusive,
    startISO,
    endISO: hourlyDay,
    now,
    includeInternal, traffic,
  });
  const checkout = v6.checkoutCohort;
  const exited = checkout.definitiveClosedUnpaid + checkout.canceledReturnOpen;
  const outcomes = exited + checkout.paid;
  return {
    acquisition: [
      ...Object.entries(ACQUISITION_LABELS).map(([source, label]) => {
        const s = sourceCounts.get(source as keyof typeof ACQUISITION_LABELS) ?? 0;
        const o = sourceOrders.get(source as keyof typeof ACQUISITION_LABELS) ?? 0;
        return {
          source,
          label,
          sessions: s,
          orders: o,
          conversionRate: s > 0 ? o / s : null,
        };
      }),
      ...(unattributedOrders > 0 ? [{
        source: "unattributed",
        label: quotePaidOrders > 0 && unattributedOrders === quotePaidOrders
          ? "Non attribuito (Preventivo PDF)"
          : "Non attribuito",
        sessions: 0,
        orders: unattributedOrders,
        conversionRate: null,
      }] : []),
    ],
    orderAttribution: {
      paidOrders: paid.length,
      storefrontPaidOrders,
      quotePaidOrders,
      voucherPaidOrders,
      ordersWithSession,
      ordersWithoutSession: paid.length - ordersWithSession,
      ordersWithSource,
      unattributedOrders,
      ordersWithDevice,
      unknownDeviceOrders: paid.length - ordersWithDevice,
      sessionCoverage: paid.length > 0 ? ordersWithSession / paid.length : null,
      sourceCoverage: paid.length > 0 ? ordersWithSource / paid.length : null,
      deviceCoverage: paid.length > 0 ? ordersWithDevice / paid.length : null,
    },
    stripe: { started: checkout.stripeCheckoutsStarted, paid: checkout.paid, canceledUnpaid: exited,
      recovered: checkout.recoveredAfterCancelOrClose, pendingOrUnobserved: checkout.openPending,
      exitRate: outcomes ? exited / outcomes : null },
    decision: { samples: decisionDays.length, paidOrders: paid.length, avgDays: avg(decisionDays), avgSessions: avg(decisionSessions) },
    hourlyDay,
    hourly: hours.map((b, i) => serialize(b, `${String(i).padStart(2, "0")}:00`)),
    weekdays: days.map((b, i) => serialize(b, dayLabels[i])),
    weekdayExposure: v6.weekdayExposure,
    sessionFunnel: v6.sessionFunnel,
    blogProductCards: summarizeBlogCards(events, v6.blogCohort, start, endExclusive, now),
    largeCanPricing: summarizeLargeCanPricing(events, uniqueOrders, start, endExclusive, now),
    campaigns: summarizeCampaignMetrics({ orders: uniqueOrders, events, history, start, endExclusive, includeInternal, traffic }),
    cartFunnel: v6.cartFunnel,
    cartBalance: summarizeCartBalances(events),
    checkoutCohort: v6.checkoutCohort,
    productFunnel: v6.productFunnel,
    variantFunnel: v6.variantFunnel,
    daily: v6.daily,
    forecasts: v6.forecasts,
    contactsSummary: v6.contactsSummary,
    timeZone: "Europe/Rome",
  };
}

export async function readCommerceInsights(
  db: Pick<PrismaClient, "order" | "analyticsEvent"> & Partial<Pick<PrismaClient, "tastingVoucherCheckout" | "tastingBooking" | "stripeWebhookEvent">>,
  start: Date,
  endExclusive: Date,
  scope: TrafficScope | boolean = "commercial",
  voucherCheckouts = readVoucherCheckouts(db, start, endExclusive),
  prefetchedEvents?: Promise<InsightEvent[]>,
) {
  const traffic = typeof scope === "boolean" ? trafficScope(undefined, scope) : scope;
  const quality = analyticsQuality(traffic);
  const [orders, events, vouchers, tastingCheckouts] = await Promise.all([
    db.order.findMany({ where: { isTest: false, OR: [{ createdAt: { gte: start, lt: endExclusive } }, { paidAt: { gte: start, lt: endExclusive } }, { refundedAt: { gte: start, lt: endExclusive } }] },
      select: { id: true, quoteId: true, userAgent: true, email: true, totalCents: true, refundCents: true, refundedAt: true, isTest: true, createdAt: true, paidAt: true, stripeCheckoutSessionId: true, status: true, updatedAt: true,
        items: { select: { productId: true, variantId: true, qty: true, unitPriceCents: true, lineTotalCents: true } },
        events: { where: { OR: [{ type: { in: ["ANALYTICS_CONTEXT", "ORDER_EXPIRED", "ORDER_CANCELED", "STRIPE_SESSION_FAILED", ...CHECKOUT_AUDIENCE_TYPES] } }, { toStatus: { in: ["ANNULLATO", "SCADUTO", "FALLITO"] } }] },
          select: { metaJson: true, type: true, createdAt: true, toStatus: true } } } }),
    prefetchedEvents ?? readBehaviorEvents(db, start, endExclusive, traffic),
    voucherCheckouts,
    voucherCheckouts.then((vouchers) => readTastingStripeCheckouts(db, vouchers, start, endExclusive)),
  ]);
  const visitorIds = new Set<string>();
  for (const order of orders) { const value = context(order, traffic !== "commercial"); if (value) visitorIds.add(value.visitorId); }
  for (const event of events) if (event.type === "purchase") visitorIds.add(event.visitorId);
  const history = visitorIds.size ? await db.analyticsEvent.findMany({
    where: { ...quality, type: "page_view", visitorId: { in: [...visitorIds] }, createdAt: { lt: start } },
    select: { type: true, createdAt: true, visitorId: true, sessionId: true, cartId: true, orderId: true, path: true, referrer: true, userAgent: true, data: true },
  }) : [];
  return summarizeCommerceInsights([...orders, ...vouchers], events, history, start, endExclusive, traffic, tastingCheckouts);
}
