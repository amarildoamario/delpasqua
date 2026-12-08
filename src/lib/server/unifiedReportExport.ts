import { isSitePage } from "@/lib/analytics/acquisition";
import { analyticsQuality, SITE_ANALYTICS_FILTER } from "@/lib/server/analyticsFilters";
import { trafficScope, type TrafficScope } from "@/lib/analytics/traffic";
import { readCatalog } from "@/lib/server/catalog";
import { readBehaviorEvents, readCommerceInsights } from "@/lib/server/commerceInsights";
import { readCustomerMetrics } from "@/lib/server/customerMetrics";
import { readFinanceLedger, summarizeFinanceLedger } from "@/lib/server/financeLedger";
import { readDashboardTrend } from "@/lib/server/dashboardTrend";
import {
  canonicalizeSitePath,
  computeHistoricalCustomerRetention,
} from "@/lib/server/metricsAnalyticsV6";
import {
  METRICS_LEGACY_ALIAS_V6,
  METRICS_SCHEMA_VERSION_V7,
} from "@/lib/server/metricsAnalyticsV7";
import { METRICS_SCHEMA_VERSION_V8, runV8ConsistencyChecks } from "@/lib/server/metricsAnalyticsV8";
import { prisma } from "@/lib/server/prisma";
import {
  ADMIN_REPORT_LOOKBACK_DAYS,
  describePeriodWindow,
  metricsMonthWindow,
  metricsPeriod,
  readSalesMetrics,
  salesConversion,
  summarizeCartDemand,
} from "@/lib/server/salesMetrics";
import { getStoreSettings } from "@/lib/server/settings";
import { getAnalyticsCountryCode, summarizeTrafficGeography } from "@/lib/server/trafficGeography";
import {
  paidVouchersInPeriod,
  readVoucherCheckouts,
  summarizeVoucherCheckouts,
} from "@/lib/server/voucherMetrics";
import { commercialTastingBooking } from "@/lib/server/voucherTest";
import { readTastingBookingTraffic, tastingBookingTrafficWhere } from "@/lib/server/tastingTraffic";

const PAID_LIKE = [
  "PAGATO",
  "IN_PREPARAZIONE",
  "SPEDITO",
  "CONSEGNATO",
  "RIMBORSATO",
  "PARZIALMENTE_RIMBORSATO",
] as const;

const ALLOWED_COUNTRIES = ["IT", "US", "GB", "DE", "NL", "DK", "NO", "ES", "FR"];

function normalizeForDuration(path: string) {
  if (/^\/(?:[a-z]{2}\/)?shop\//.test(path)) {
    const q = path.indexOf("?");
    return q >= 0 ? path.slice(0, q) : path;
  }
  return path;
}

function pct(n: number | null) {
  return n === null ? null : +(n * 100).toFixed(2);
}

export async function buildUnifiedAdminReport(options: {
  startParam?: string;
  endParam?: string;
  includeInternal?: boolean;
  traffic?: TrafficScope;
}) {
  const traffic = options.traffic ?? trafficScope(undefined, options.includeInternal);
  const includeInternal = traffic !== "commercial";
  const period = metricsPeriod(options.startParam, options.endParam, new Date(), ADMIN_REPORT_LOOKBACK_DAYS);
  const { start, endExclusive, startISO, endISO } = period;
  const periodMeta = describePeriodWindow(period);
  const { startMonthDate, endMonthDate } = metricsMonthWindow(startISO, endISO);

  const rangeWhere = { createdAt: { gte: start, lt: endExclusive } };
  const SITE_ONLY = SITE_ANALYTICS_FILTER;
  const QUALITY_FILTER = analyticsQuality(traffic);

  // Shared single fetch of voucher checkouts (full month window for finance overrides, sliced to period for metrics)
  const voucherCheckouts = readVoucherCheckouts(prisma, startMonthDate, endMonthDate);
  const internalTastings = traffic === "all" ? Promise.resolve([]) : readTastingBookingTraffic(prisma, start, endExclusive);

  // Shared single fetch of period behavioral events (reused by readCommerceInsights, geography, and cart demand)
  const periodEventsPromise = readBehaviorEvents(prisma, start, endExclusive, traffic);

  // --- Phase 1: Parallel analytics aggregates + dashboard operational/financial/geographic reads ---
  const [
    pageViews,
    pageLeaves,
    sessions,
    visitors,
    pageViewsByDevice,
    visitorsByDevicePairs,
    sessionsByDevicePairs,
    cartsTotal,
    topPages,
    avgDurations,
    topVariantViews,
    topProductViews,
    listViews,
    productClicks,
    checkoutClicks,
    cartsCheckoutClicked,
    addToCartByVariant,
    addToCartTotal,
    variantSelections,
    contactClicksGroup,
    viewCartCount,
    sessionsWithAddToCartGroup,
    contactMessagesCount,
    tastingBookingsCount,
    periodEvents,
    voucherRows,
    insights,
    customers,
    catalog,
    storeSettings,
    overridesRow,
    totalOrdersCount,
    createdPaidOrdersCount,
    pendingOrders,
    canceledOrders,
    toShipInPeriod,
    shippedInPeriod,
    financeLedger,
    totalOrdersByCountry,
    ordersAndRevenueByCountry,
    topPurchasedProduct,
    topProductsRaw,
  ] = await Promise.all([
    prisma.analyticsEvent.count({ where: { ...rangeWhere, type: "page_view", ...SITE_ONLY, ...QUALITY_FILTER } }),
    prisma.analyticsEvent.count({ where: { ...rangeWhere, type: "page_leave", ...SITE_ONLY, ...QUALITY_FILTER } }),
    prisma.analyticsEvent.groupBy({
      by: ["sessionId"],
      where: { ...rangeWhere, type: "page_view", ...SITE_ONLY, ...QUALITY_FILTER, sessionId: { not: "" } },
      _count: { sessionId: true },
    }),
    prisma.analyticsEvent.groupBy({
      by: ["visitorId"],
      where: { ...rangeWhere, type: "page_view", ...SITE_ONLY, ...QUALITY_FILTER, visitorId: { not: "" } },
      _count: { visitorId: true },
    }),
    prisma.analyticsEvent.groupBy({
      by: ["device"],
      where: { ...rangeWhere, type: "page_view", ...SITE_ONLY, ...QUALITY_FILTER },
      _count: { device: true },
      orderBy: { _count: { device: "desc" } },
    }),
    prisma.analyticsEvent.groupBy({
      by: ["device", "visitorId"],
      where: { ...rangeWhere, type: "page_view", ...SITE_ONLY, ...QUALITY_FILTER, visitorId: { not: "" } },
      _count: { visitorId: true },
    }),
    prisma.analyticsEvent.groupBy({
      by: ["device", "sessionId"],
      where: { ...rangeWhere, type: "page_view", ...SITE_ONLY, ...QUALITY_FILTER, sessionId: { not: "" } },
      _count: { sessionId: true },
    }),
    prisma.analyticsEvent.groupBy({
      by: ["cartId"],
      where: { ...rangeWhere, type: { in: ["add_to_cart", "begin_checkout"] }, ...QUALITY_FILTER, cartId: { not: "" } },
      _count: { cartId: true },
    }),
    prisma.analyticsEvent.groupBy({
      by: ["path"],
      where: { ...rangeWhere, type: "page_view", ...SITE_ONLY, ...QUALITY_FILTER },
      _count: { path: true },
      orderBy: { _count: { path: "desc" } },
      take: 50,
    }),
    prisma.analyticsEvent.groupBy({
      by: ["path"],
      where: { ...rangeWhere, type: "page_leave", durationMs: { not: null }, ...SITE_ONLY, ...QUALITY_FILTER },
      _sum: { durationMs: true },
      _count: { durationMs: true },
    }),
    prisma.analyticsEvent.groupBy({
      by: ["productKey", "variantKey"],
      where: { ...rangeWhere, type: "product_view", ...QUALITY_FILTER, productKey: { not: "" } },
      _count: { productKey: true },
      orderBy: { _count: { productKey: "desc" } },
      take: 50,
    }),
    prisma.analyticsEvent.groupBy({
      by: ["productKey"],
      where: { ...rangeWhere, type: "product_view", ...QUALITY_FILTER, productKey: { not: "" } },
      _count: { productKey: true },
      orderBy: { _count: { productKey: "desc" } },
      take: 50,
    }),
    prisma.analyticsEvent.count({ where: { ...rangeWhere, type: "view_item_list", ...QUALITY_FILTER } }),
    prisma.analyticsEvent.count({ where: { ...rangeWhere, type: "product_click", ...QUALITY_FILTER } }),
    prisma.analyticsEvent.count({ where: { ...rangeWhere, type: "checkout_click", ...QUALITY_FILTER } }),
    prisma.analyticsEvent.groupBy({
      by: ["cartId"],
      where: { ...rangeWhere, type: "checkout_click", ...QUALITY_FILTER, cartId: { not: "" } },
      _count: { cartId: true },
    }),
    prisma.analyticsEvent.groupBy({
      by: ["productKey", "variantKey"],
      where: { ...rangeWhere, type: "add_to_cart", ...QUALITY_FILTER, productKey: { not: "" } },
      _count: { productKey: true },
      orderBy: { _count: { productKey: "desc" } },
      take: 50,
    }),
    prisma.analyticsEvent.groupBy({
      by: ["productKey"],
      where: { ...rangeWhere, type: "add_to_cart", ...QUALITY_FILTER, productKey: { not: "" } },
      _count: { productKey: true },
      orderBy: { _count: { productKey: "desc" } },
      take: 50,
    }),
    prisma.analyticsEvent.groupBy({
      by: ["productKey", "variantKey"],
      where: { ...rangeWhere, type: "select_variant", ...QUALITY_FILTER, productKey: { not: "" } },
      _count: { productKey: true },
      orderBy: { _count: { productKey: "desc" } },
      take: 50,
    }),
    prisma.analyticsEvent.groupBy({
      by: ["productKey"],
      where: { ...rangeWhere, type: "contact_click", ...QUALITY_FILTER },
      _count: { productKey: true },
    }),
    prisma.analyticsEvent.count({ where: { ...rangeWhere, type: "view_cart", ...QUALITY_FILTER } }),
    prisma.analyticsEvent.groupBy({
      by: ["sessionId"],
      where: { ...rangeWhere, type: "add_to_cart", ...QUALITY_FILTER, sessionId: { not: "" } },
      _count: { sessionId: true },
    }),
    prisma.contactMessage.count({ where: rangeWhere }),
    internalTastings.then((ids) => prisma.tastingBooking.count({
      where: { ...rangeWhere, ...commercialTastingBooking, ...tastingBookingTrafficWhere(ids, traffic) },
    })),
    periodEventsPromise,
    voucherCheckouts,
    readCommerceInsights(prisma, start, endExclusive, traffic, voucherCheckouts, periodEventsPromise),
    readCustomerMetrics(prisma),
    readCatalog(),
    getStoreSettings(),
    prisma.setting?.findUnique
      ? prisma.setting.findUnique({ where: { key: "leonardo_conti_data" } })
      : Promise.resolve(null),
    prisma.order.count({ where: { createdAt: { gte: start, lt: endExclusive }, orderNumber: { not: null }, isTest: false } }),
    prisma.order.count({ where: { createdAt: { gte: start, lt: endExclusive }, status: { in: [...PAID_LIKE] }, isTest: false } }),
    prisma.order.count({ where: { createdAt: { gte: start, lt: endExclusive }, status: "IN_ATTESA", orderNumber: { not: null }, isTest: false } }),
    prisma.order.count({ where: { createdAt: { gte: start, lt: endExclusive }, status: "ANNULLATO", orderNumber: { not: null }, isTest: false } }),
    prisma.order.count({
      where: {
        status: { in: ["PAGATO", "IN_PREPARAZIONE"] },
        isTest: false,
        shippedAt: null,
        createdAt: { gte: start, lt: endExclusive },
      },
    }),
    prisma.order.findMany({
      where: {
        status: { in: ["SPEDITO", "CONSEGNATO"] },
        isTest: false,
        createdAt: { gte: start, lt: endExclusive },
      },
      select: { paidAt: true, shippedAt: true },
      take: 1000,
    }),
    readFinanceLedger(prisma, { start: startMonthDate, endExclusive: endMonthDate }, voucherCheckouts),
    prisma.order.groupBy
      ? prisma.order.groupBy({
          by: ["countryCode"],
          where: { createdAt: { gte: start, lt: endExclusive }, orderNumber: { not: null }, isTest: false },
          _count: { id: true },
        })
      : Promise.resolve([] as Array<{ countryCode: string | null; _count: { id: number } }>),
    prisma.order.groupBy
      ? prisma.order.groupBy({
          by: ["countryCode"],
          where: { createdAt: { gte: start, lt: endExclusive }, status: { in: [...PAID_LIKE] }, isTest: false },
          _sum: { totalCents: true, stripeFeeCents: true, refundCents: true },
          _count: { id: true },
        })
      : Promise.resolve(
          [] as Array<{
            countryCode: string | null;
            _sum: { totalCents: number | null; stripeFeeCents: number | null; refundCents: number | null };
            _count: { id: number };
          }>,
        ),
    prisma.$queryRaw
      ? prisma.$queryRaw<Array<{ title: string; qty: number }>>`
          SELECT
            oi.title AS title,
            SUM(oi.qty)::int AS qty
          FROM "OrderItem" oi
          JOIN "Order" o ON o.id = oi."orderId"
          WHERE o.status IN ('PAID','PREPARING','SHIPPED','DELIVERED','REFUNDED','PARTIALLY_REFUNDED')
            AND o."isTest" = false
            AND o."createdAt" >= ${start.toISOString()}::timestamp AND o."createdAt" < ${endExclusive.toISOString()}::timestamp
          GROUP BY oi.title
          ORDER BY qty DESC
          LIMIT 1
        `
      : Promise.resolve([] as Array<{ title: string; qty: number }>),
    prisma.$queryRaw
      ? prisma.$queryRaw<
          Array<{
            productId: string;
            title: string;
            variantLabel: string;
            qty: number;
            revenueCents: number;
          }>
        >`
          SELECT
            oi."productId" AS "productId",
            oi.title AS title,
            oi."variantLabel" AS "variantLabel",
            SUM(oi.qty)::int AS qty,
            SUM(oi."lineTotalCents")::int AS "revenueCents"
          FROM "OrderItem" oi
          JOIN "Order" o ON o.id = oi."orderId"
          WHERE o.status IN ('PAID','PREPARING','SHIPPED','DELIVERED','REFUNDED','PARTIALLY_REFUNDED')
            AND o."isTest" = false
            AND o."createdAt" >= ${start.toISOString()}::timestamp
            AND o."createdAt" < ${endExclusive.toISOString()}::timestamp
          GROUP BY oi."productId", oi.title, oi."variantLabel"
          ORDER BY "revenueCents" DESC
          LIMIT 10
        `
      : Promise.resolve(
          [] as Array<{
            productId: string;
            title: string;
            variantLabel: string;
            qty: number;
            revenueCents: number;
          }>,
        ),
  ]);

  // --- Device session map + Sales metrics ---
  const uniqueSessions = sessions.length;
  const uniqueVisitors = visitors.length;
  const avgPagesPerSession = uniqueSessions > 0 ? pageViews / uniqueSessions : null;

  const seenDeviceSessions = new Set<string>();
  const sessionDeviceMap = new Map<string, string>();
  const deviceSessions = new Map<string, number>();
  for (const row of sessionsByDevicePairs) {
    if (row.sessionId && seenDeviceSessions.has(row.sessionId)) continue;
    if (row.sessionId) seenDeviceSessions.add(row.sessionId);
    const key = row.device ?? "unknown";
    if (row.sessionId) sessionDeviceMap.set(row.sessionId, key);
    deviceSessions.set(key, (deviceSessions.get(key) ?? 0) + 1);
  }

  const vouchers = summarizeVoucherCheckouts(voucherRows, start, endExclusive, traffic);
  const paidVouchers = paidVouchersInPeriod(voucherRows, start, endExclusive);

  const mostPurchasedProductTitle = topPurchasedProduct[0]?.title ?? "—";
  const mostPurchasedProductQty = Number(topPurchasedProduct[0]?.qty ?? 0);

  const [sales, dailyTrend, productPurchasesByCountryRaw] = await Promise.all([
    readSalesMetrics(prisma, start, endExclusive, sessionDeviceMap, voucherCheckouts, traffic),
    readDashboardTrend(prisma, start, endExclusive, null, PAID_LIKE, vouchers, traffic, insights.checkoutCohort.closedByCreationDay),
    mostPurchasedProductTitle !== "—" && prisma.$queryRaw
      ? prisma.$queryRaw<Array<{ countryCode: string; qty: number }>>`
          SELECT
            o."countryCode" AS "countryCode",
            SUM(oi.qty)::int AS qty
          FROM "OrderItem" oi
          JOIN "Order" o ON o.id = oi."orderId"
          WHERE o.status IN ('PAID','PREPARING','SHIPPED','DELIVERED','REFUNDED','PARTIALLY_REFUNDED')
            AND o."isTest" = false
            AND o."createdAt" >= ${start.toISOString()}::timestamp AND o."createdAt" < ${endExclusive.toISOString()}::timestamp
            AND oi.title = ${mostPurchasedProductTitle}
          GROUP BY o."countryCode"
        `
      : Promise.resolve([] as Array<{ countryCode: string; qty: number }>),
  ]);

  // --- Cart demand from already-fetched periodEvents (zero extra event query) ---
  const allAddToCartEvents = periodEvents
    .filter((e) => e.type === "add_to_cart" && Boolean(e.productKey))
    .map((e) => ({
      productKey: e.productKey ?? null,
      variantKey: e.variantKey ?? null,
      data: e.data,
      cartId: e.cartId,
    }));

  const cartTotalN = cartsTotal.length;
  const conversionAnalytics = salesConversion(sales.paidOrders, uniqueSessions);
  const avgPaymentMs = sales.avgPaymentMs;

  const durationAgg = new Map<string, { sum: number; n: number }>();
  for (const a of avgDurations) {
    if (!a.path || !a._count.durationMs) continue;
    const base = normalizeForDuration(a.path);
    const cur = durationAgg.get(base) ?? { sum: 0, n: 0 };
    cur.sum += a._sum.durationMs ?? 0;
    cur.n += a._count.durationMs;
    durationAgg.set(base, cur);
  }
  const avgByPath: Record<string, number> = {};
  for (const [base, v] of durationAgg.entries()) avgByPath[base] = Math.round(v.sum / v.n);

  const listCtr = listViews > 0 ? productClicks / listViews : null;
  const knownCarts = new Set(cartsTotal.map((row) => row.cartId));
  const cartsCheckoutClickedN = cartsCheckoutClicked.filter((row) => knownCarts.has(row.cartId)).length;
  const checkoutClickRate = cartTotalN > 0 ? cartsCheckoutClickedN / cartTotalN : null;

  const contactMap = new Map<string, number>();
  for (const c of contactClicksGroup) {
    if (c.productKey) contactMap.set(c.productKey, c._count.productKey);
  }
  const contactClicksTotal = [...contactMap.values()].reduce((sum, n) => sum + n, 0);

  const measuredSessions = new Set(sessions.map((row) => row.sessionId));
  const sessionsWithAddToCartN = sessionsWithAddToCartGroup.filter((row) => measuredSessions.has(row.sessionId)).length;
  const sessionAddToCartRate = salesConversion(sessionsWithAddToCartN, uniqueSessions);

  const {
    litersDemandedTotal,
    litersOilDemanded,
    litersWineDemanded,
    cansUnits,
    bottlesUnits,
    cansPct,
    bottlesPct,
    unknownFormatPct,
    unknownFormatUnits,
    potentialCartRevenueEur,
    avgCartValueEur,
    lostCartRevenueEur,
    cartsWithAdditions,
    unpricedUnits,
    addsByProduct,
  } = summarizeCartDemand(allAddToCartEvents);

  const devicePageviews = new Map<string, number>();
  for (const d of pageViewsByDevice) devicePageviews.set(d.device ?? "unknown", d._count.device);

  const seenDeviceVisitors = new Set<string>();
  const deviceVisitors = new Map<string, number>();
  for (const row of visitorsByDevicePairs) {
    if (row.visitorId && seenDeviceVisitors.has(row.visitorId)) continue;
    if (row.visitorId) seenDeviceVisitors.add(row.visitorId);
    const key = row.device ?? "unknown";
    deviceVisitors.set(key, (deviceVisitors.get(key) ?? 0) + 1);
  }

  const devicePurchases = new Map(sales.devices.map((row) => [row.device, row.purchases]));
  const deviceAvgPayMs = new Map(sales.devices.map((row) => [row.device, row.avgPaymentMs]));
  const deviceSamples = new Map(sales.devices.map((row) => [row.device, row.paymentSamples]));

  const devices = Array.from(
    new Set([...devicePageviews.keys(), ...deviceVisitors.keys(), ...deviceSessions.keys(), ...devicePurchases.keys()]),
  );
  devices.sort((a, b) => (devicePageviews.get(b) ?? 0) - (devicePageviews.get(a) ?? 0));

  const deviceRows = devices.map((dev) => {
    const pv = devicePageviews.get(dev) ?? 0;
    const vs = deviceVisitors.get(dev) ?? 0;
    const ss = deviceSessions.get(dev) ?? 0;
    const purchases = devicePurchases.get(dev) ?? 0;
    const pagesPerSession = ss > 0 ? +(pv / ss).toFixed(3) : null;
    const conv = salesConversion(purchases, ss);
    return {
      device: dev,
      pageviews: pv,
      uniqueVisitors: vs,
      sessions: ss,
      pagesPerSession,
      purchases,
      conversion: conv,
      conversionPct: pct(conv),
      avgPaymentMs: deviceAvgPayMs.get(dev) ?? null,
      avgPaymentSamples: deviceSamples.get(dev) ?? 0,
    };
  });

  const historicalRetention = computeHistoricalCustomerRetention(sales.paidOrdersMeta, customers.rows, start);

  const canonicalAgg = new Map<
    string,
    { canonicalPath: string; pageCategory: string; views: number; durationSum: number; durationSamples: number }
  >();
  for (const p of topPages) {
    const raw = p.path ?? "";
    const { canonicalPath, pageCategory } = canonicalizeSitePath(raw);
    const base = normalizeForDuration(raw);
    const dur = durationAgg.get(base);
    const cur = canonicalAgg.get(canonicalPath) ?? {
      canonicalPath,
      pageCategory,
      views: 0,
      durationSum: 0,
      durationSamples: 0,
    };
    cur.views += p._count.path;
    if (dur) {
      cur.durationSum += dur.sum;
      cur.durationSamples += dur.n;
    }
    canonicalAgg.set(canonicalPath, cur);
  }
  const canonicalPages = [...canonicalAgg.values()]
    .map((c) => ({
      canonicalPath: c.canonicalPath,
      pageCategory: c.pageCategory,
      views: c.views,
      avgDurationMs: c.durationSamples > 0 ? Math.round(c.durationSum / c.durationSamples) : null,
      durationSamples: c.durationSamples,
    }))
    .sort((a, b) => b.views - a.views);

  const prodFunnelByKey = new Map(insights.productFunnel.map((r) => [r.productKey, r]));
  const varFunnelByKey = new Map(insights.variantFunnel.map((r) => [`${r.productKey}::${r.variantKey}`, r]));

  const unavailableMetrics = [
    ...(sales.economics.contributionMargin.actualMarginCents === null
      ? ["contributionMargin.actual (COGS reale non registrato a database; esposta solo stima ipotetica 60% sui beni)"]
      : []),
    ...(insights.cartBalance.cartsWithPricedFinalSnapshot < insights.cartBalance.trackedCarts
      ? ["commercial.cartBalance (rilevazioni finali incomplete per alcuni carrelli)"]
      : []),
    ...(insights.checkoutCohort.checkoutsWithoutAmount > 0
      ? [`checkoutCohort.amounts (importo assente per ${insights.checkoutCohort.checkoutsWithoutAmount} tentativi)`]
      : []),
    ...(unpricedUnits > 0
      ? [`commercial.potentialCartRevenueEur (${unpricedUnits} unità aggiunte senza prezzo storico)`]
      : []),
  ];

  // --- Dashboard geographic, product, financial & operational metrics (reusing periodEvents + vouchers) ---
  const siteEvents = periodEvents.filter(
    (e) => (e.type === "page_view" || e.type === "product_view") && isSitePage(e.path),
  );
  const { visitorCountriesData, sessionCountriesData } = summarizeTrafficGeography(siteEvents);

  const productViewCounts = new Map<string, number>();
  const countryProductViews = new Map<string, Map<string, number>>();
  for (const event of siteEvents) {
    if (event.type !== "product_view" || !event.productKey) continue;
    productViewCounts.set(event.productKey, (productViewCounts.get(event.productKey) ?? 0) + 1);
    const country = getAnalyticsCountryCode(event.data);
    const products = countryProductViews.get(country) ?? new Map<string, number>();
    products.set(event.productKey, (products.get(event.productKey) ?? 0) + 1);
    countryProductViews.set(country, products);
  }

  const sortedProductViews = Array.from(productViewCounts.entries()).sort((a, b) => b[1] - a[1]);
  const mostViewedKey = sortedProductViews[0]?.[0] ?? topProductViews[0]?.productKey ?? null;
  const mostViewedCount = sortedProductViews[0]?.[1] ?? topProductViews[0]?._count.productKey ?? 0;
  const mostViewedProductTitle =
    catalog.find((p) => p.id === mostViewedKey || p.slug === mostViewedKey)?.title || mostViewedKey || "—";

  const topProductViewsPerCountry = Array.from(countryProductViews.keys())
    .map((country) => {
      const prodMap = countryProductViews.get(country);
      if (!prodMap || prodMap.size === 0) return { country, productSku: "—", count: 0 };
      const sorted = Array.from(prodMap.entries()).sort((a, b) => b[1] - a[1]);
      const [topKey, count] = sorted[0];
      const prod = catalog.find((p) => p.id === topKey || p.slug === topKey);
      const sku = prod?.variants?.[0]?.sku || prod?.id || topKey;
      return { country, productSku: sku, count };
    })
    .filter((item) => item.count > 0);

  const productPurchasesCountryData = productPurchasesByCountryRaw
    .map((r) => ({ country: r.countryCode || "IT", qty: Number(r.qty) }))
    .filter((r) => ALLOWED_COUNTRIES.includes(r.country) && r.qty > 0);

  const visitorsByCountry = visitorCountriesData.map(({ label, value }) => ({ country: label, count: value }));
  const sessionsByCountry = sessionCountriesData.map(({ label, value }) => ({ country: label, count: value }));

  const ordersByCountryMap = new Map<string, number>();
  for (const r of totalOrdersByCountry) {
    const country = r.countryCode || "IT";
    ordersByCountryMap.set(country, (ordersByCountryMap.get(country) ?? 0) + (r._count.id ?? 0));
  }
  const revenueByCountryMap = new Map<string, number>();
  for (const r of ordersAndRevenueByCountry) {
    const country = r.countryCode || "IT";
    revenueByCountryMap.set(country, (revenueByCountryMap.get(country) ?? 0) + (r._sum.totalCents ?? 0));
  }
  if (vouchers.paid.length > 0) {
    ordersByCountryMap.set("ND", (ordersByCountryMap.get("ND") ?? 0) + vouchers.paid.length);
  }
  if (vouchers.grossCents > 0) {
    revenueByCountryMap.set("ND", (revenueByCountryMap.get("ND") ?? 0) + vouchers.grossCents);
  }

  const ordersByCountry = Array.from(ordersByCountryMap.entries())
    .map(([country, count]) => ({ country, count }))
    .sort((a, b) => b.count - a.count);

  const revenueByCountry = Array.from(revenueByCountryMap.entries())
    .map(([country, revCents]) => ({ country, revenueCents: revCents }))
    .sort((a, b) => b.revenueCents - a.revenueCents);

  const overrides = overridesRow ? JSON.parse(overridesRow.value) : {};
  const finance = summarizeFinanceLedger(financeLedger, { start, endExclusive }, overrides, storeSettings.vatRatePercent);
  const { economics, management } = finance;
  const revenueCents = economics.grossPaymentsCents;
  const aovCents = economics.averageTransactionCents ?? 0;
  const netCents = management.netCents;
  const dashboardPaidOrders = createdPaidOrdersCount + vouchers.paid.length;
  const unpaidCheckoutAttemptsCents = insights.checkoutCohort.amountsCents.started - insights.checkoutCohort.amountsCents.paid;
  const uniqueUnconvertedOpportunityCents = insights.checkoutCohort.opportunities.closedUnpaidCents;

  const reconciliation = runV8ConsistencyChecks({
    economics: sales.economics,
    daily: insights.daily,
    insightsDaily: insights.daily,
    checkoutCohort: insights.checkoutCohort,
    acquisition: insights.acquisition,
    sessionFunnel: insights.sessionFunnel,
    orderAttribution: insights.orderAttribution,
    financial: { ...finance, revenueCents, aovCents },
    traffic,
    behaviorEvents: periodEvents,
    checkedAt: periodMeta.observedThrough,
  });

  const fulfillmentSamples = shippedInPeriod.filter(
    (o): o is { paidAt: Date; shippedAt: Date } => o.paidAt !== null && o.shippedAt !== null,
  );
  const avgFulfillmentMs =
    fulfillmentSamples.length === 0
      ? 0
      : Math.round(
          fulfillmentSamples.reduce((acc, o) => {
            const a = new Date(o.paidAt).getTime();
            const b = new Date(o.shippedAt).getTime();
            return acc + Math.max(0, b - a);
          }, 0) / fulfillmentSamples.length,
        );
  const avgFulfillmentHours = avgFulfillmentMs ? Math.round(avgFulfillmentMs / (1000 * 60 * 60)) : 0;

  const topProducts = (topProductsRaw ?? []).map((p) => ({
    productId: p.productId,
    title: p.title,
    variantLabel: p.variantLabel,
    qty: Number(p.qty),
    revenueCents: Number(p.revenueCents),
  }));

  const payload = {
    ok: true,
    period: {
      start: startISO,
      end: endISO,
    },

    insights,
    economics,
    finance: {
      commercialDaily: finance.daily,
      commercialRevenueByCountry: finance.revenueByCountry,
      leonardo: {
        automaticGrossCents: management.automaticGrossCents,
        automaticPayments: management.paidTransactions,
        managementGrossCents: management.revenueCents,
        managementAovCents: finance.managementAovCents,
        grossAdjustmentCents: management.revenueCents - management.automaticGrossCents,
        legacyGrossCents: finance.legacyGrossCents,
        legacyPaidOrders: finance.legacyPaidOrders,
        unresolvedTastingPayments: finance.unresolvedTastingPayments,
      },
    },
    reconciliation,
    dataQuality: {
      schemaVersion: METRICS_SCHEMA_VERSION_V8,
      updatedAt: periodMeta.observedThrough,
      observedPeriod: periodMeta,
      attributionCoverage: {
        session: insights.orderAttribution.sessionCoverage,
        source: insights.orderAttribution.sourceCoverage,
        device: insights.orderAttribution.deviceCoverage,
      },
      reconciliationStatus: reconciliation.status,
      reconciliationPassed: reconciliation.passedCount,
      reconciliationTotal: reconciliation.totalCount,
      failedChecks: reconciliation.failedChecks,
      unavailableMetrics,
    },
    customers: {
      ...customers,
      historicalReturningCustomers: historicalRetention.historicalReturningCustomers,
      historicalFirstTimeCustomers: historicalRetention.historicalFirstTimeCustomers,
      historicalReturningCustomerRate: historicalRetention.historicalReturningCustomerRate,
      historicalReturningCustomerRatePct: historicalRetention.historicalReturningCustomerRatePct,
    },
    meta: {
      schemaVersion: METRICS_SCHEMA_VERSION_V8,
      version: METRICS_SCHEMA_VERSION_V8,
      legacyVersionAlias: METRICS_LEGACY_ALIAS_V6,
      previousVersion: METRICS_SCHEMA_VERSION_V7,
      timeZone: "Europe/Rome",
      generatedAt: periodMeta.observedThrough,
      period: periodMeta,
      sessionCohort: "sessions_with_site_page_view_in_period",
      dailySessionAssignment: "local_session_start_date",
      quality: {
        includeInternal,
        traffic,
        filterApplied: traffic === "all" ? "env=prod" : `env=prod & isInternal=${traffic === "internal"}`,
      },
      filters: {
        siteOnlyExcludedPrefixes: ["/checkout", "/payment", "/payments", "/stripe", "/api", "/_next", "/admin", "/voucher"],
        shopDurationNormalized: "For /shop/* the duration is aggregated ignoring query string (?v=...)",
        testOrderPolicy: "excluded_where_isTest_true",
        quoteOrderPolicy: "included_in_commercial_totals_and_separated_in_quotePaidOrders",
      },
      salesSource: "Order.paidAt + TastingVoucher.paidAt",
      financeSource: "Order.paidAt + TastingVoucher.paidAt + StripeWebhookEvent (pagamenti diretti)",
      conversionDenominator: "uniqueSessions",
    },

    quality: {
      paidOrdersWithSession: insights.orderAttribution.ordersWithSession,
      paidOrdersWithoutSession: insights.orderAttribution.ordersWithoutSession,
      storefrontPaidOrders: sales.storefrontPaidOrders,
      voucherPaidOrders: sales.voucherPaidOrders,
      quotePaidOrders: sales.quotePaidOrders,
      sourceAttributionCoverage: insights.orderAttribution.sourceCoverage,
      deviceAttributionCoverage: insights.orderAttribution.deviceCoverage,
      unpricedCartUnits: unpricedUnits,
      isPartialPeriod: periodMeta.isPartial,
      warnings: [
        ...(periodMeta.isPartial
          ? [`Periodo parziale: la data finale ${periodMeta.endDateInclusive} è ancora in corso (osservato fino a ${periodMeta.observedThrough}).`]
          : []),
        ...(sales.quotePaidOrders > 0
          ? [`Presenti ${sales.quotePaidOrders} ordini pagati da Preventivo PDF (/preventivo/[token]): saltano il carrello dello shop e il redirect diretto a Stripe può non avere sessione browser.`]
          : []),
        ...(sales.paidOrders > 0 && sales.paidOrders < 5
          ? [`Campione ordini ridotto (${sales.paidOrders}): non interpretare scontrino medio e tassi di conversione come stime stabili.`]
          : []),
      ],
    },

    series: {
      daily: insights.daily,
      dailyDefinition:
        "Sessioni assegnate alla data locale di inizio (Europe/Rome); vendite assegnate alla data locale di Order.paidAt; stato parziale esplicito.",
    },

    sessionFunnel: insights.sessionFunnel,
    cartFunnel: insights.cartFunnel,
    checkoutCohort: insights.checkoutCohort,
    productFunnel: insights.productFunnel,
    variantFunnel: insights.variantFunnel,
    forecasts: insights.forecasts,

    metrics: {
      sessionPurchaseRate: {
        value: insights.sessionFunnel.purchaseRate,
        unit: "ratio",
        countingEntity: "session",
        numerator: insights.sessionFunnel.purchasingSessions,
        denominator: insights.sessionFunnel.sessions,
        numeratorDefinition: "Sessioni della coorte con almeno un ordine ecommerce pagato collegato tramite ANALYTICS_CONTEXT o evento purchase",
        denominatorDefinition: "Sessioni con almeno un page_view sul sito nel periodo",
        label: "Sessioni con acquisto (coorte)",
        description: "Percentuale delle sessioni della coorte con un acquisto collegato. Una sessione con più ordini conta una sola volta.",
        formula: "sessionFunnel.purchasingSessions / sessionFunnel.sessions",
        source: "session_records_joined_to_server_orders",
        status:
          insights.sessionFunnel.sessions === 0
            ? "zero_denominator"
            : insights.orderAttribution.ordersWithoutSession > 0
              ? "incomplete_attribution"
              : "available",
      },
      paidOrdersToObservedSessionsRatio: {
        value: conversionAnalytics,
        unit: "orders_per_session",
        countingEntity: "order_over_session",
        numerator: sales.paidOrders,
        denominator: uniqueSessions,
        label: "Ordini pagati / sessioni osservate",
        description:
          "Rapporto commerciale fra ordini pagati nel periodo (inclusi preventivi PDF) e sessioni osservate nel periodo; può includere popolazioni non collegate.",
        formula: "kpis.paidOrders / kpis.uniqueSessions",
        source: "server_orders_over_site_sessions",
        status: uniqueSessions === 0 ? "zero_denominator" : "available",
      },
    },

    migrationMap: {
      "kpis.conversionAnalytics": {
        retainedForCompatibility: true,
        clarifiedLabel: "Ordini pagati / sessioni osservate",
        recommendedCohortMetric: "sessionFunnel.purchaseRate",
      },
      "kpis.salesConversion": {
        retainedForCompatibility: true,
        clarifiedLabel: "Ordini pagati / sessioni osservate (alias dashboard di conversionAnalytics)",
        recommendedCohortMetric: "sessionFunnel.purchaseRate",
      },
      "kpis.listCtr": {
        retainedForCompatibility: true,
        clarifiedLabel: "Rapporto clic / visualizzazioni lista (eventi)",
        note: "Rapporto tra eventi product_click e view_item_list; può superare 100%.",
      },
      "commercial.avgCartValueEur": {
        retainedForCompatibility: true,
        clarifiedLabel: "Valore lordo aggiunte per carrello",
        note: "Media delle aggiunte lorde su carrelli con add_to_cart; non è il saldo finale del carrello.",
      },
      "commercial.repeatCustomerRatePct": {
        retainedForCompatibility: true,
        clarifiedLabel: "Clienti con più acquisti nel periodo (%)",
        recommendedHistoricalMetric: "commercial.historicalReturningCustomerRatePct",
      },
    },

    kpis: {
      // Analytics KPIs (metrics-export-v7)
      uniqueVisitors,
      uniqueSessions,
      totalSessions: uniqueSessions,
      pageViews,
      pageLeaves,
      avgPagesPerSession,
      paidOrders: sales.paidOrders,
      storefrontPaidOrders: sales.storefrontPaidOrders,
      quotePaidOrders: sales.quotePaidOrders,
      voucherPaidOrders: sales.voucherPaidOrders,
      conversionAnalytics,
      conversionAnalyticsPct: pct(conversionAnalytics),
      salesConversion: conversionAnalytics,
      ecommercePurchaseRate: insights.sessionFunnel.purchaseRate,
      listViews,
      productClicks,
      listCtr,
      listCtrPct: pct(listCtr),
      checkoutClicks,
      cartsCheckoutClicked: cartsCheckoutClickedN,
      checkoutClickRate,
      checkoutClickRatePct: pct(checkoutClickRate),

      // Dashboard commercial, financial & operational KPIs
      revenueCents,
      netEstimatedCents: netCents,
      aovCents,
      commercialPaidTransactions: economics.paidTransactions,
      totalOrders: totalOrdersCount + vouchers.paid.length,
      dashboardPaidOrders,
      pendingOrders,
      canceledOrders,
      checkoutCanceled: insights.checkoutCohort.definitiveClosedUnpaid,
      voucherRevenueCents: vouchers.grossCents,
      avgPaymentMs,
      paymentSamples: sales.paymentSamples,
      toShip: toShipInPeriod,
      shipped: shippedInPeriod.length,
      avgFulfillmentHours,
      mostViewedProduct: {
        title: mostViewedProductTitle,
        count: mostViewedCount,
      },
      mostPurchasedProduct: {
        title: mostPurchasedProductTitle,
        qty: mostPurchasedProductQty,
      },
    },

    breakdowns: {
      visitorsByCountry,
      sessionsByCountry,
      ordersByCountry,
      revenueByCountry,
      topProductViewsPerCountry,
      productPurchasesCountryData,
    },

    topProducts,
    dailyTrend,

    funnel: {
      cartsTotal: cartTotalN,
      sessionAddToCartRate,
      sessionAddToCartRatePct: pct(sessionAddToCartRate),
      sessionsWithAddToCart: sessionsWithAddToCartN,
      paidOrders: sales.paidOrders,
      checkoutsStarted: sales.startedCheckouts,
      unpaidCheckouts: sales.unpaidCheckouts,
      unpaidCheckoutRate: sales.unpaidCheckoutRate,
      unpaidCheckoutRatePct: pct(sales.unpaidCheckoutRate),
      avgPaymentMs,
      avgPaymentSamples: sales.paymentSamples,
      steps: {
        cartViewed: viewCartCount,
        checkoutClicked: checkoutClicks,
        checkoutsStarted: sales.startedCheckouts,
        paidOrders: sales.paidOrders,
      },
    },

    commercial: {
      paidTransactions: economics.paidTransactions,
      realizedRevenueEur: economics.grossPaymentsEur,
      realizedAovEur: economics.averageTransactionEur,
      grossPaymentsCents: economics.grossPaymentsCents,
      grossPaymentsEur: economics.grossPaymentsEur,
      refundsInPeriodCents: economics.refundsInPeriodCents,
      refundsInPeriodEur: economics.refundsInPeriodEur,
      cohortRefundsCents: economics.cohortRefundsCents,
      cohortRefundsEur: economics.cohortRefundsEur,
      netCashCents: economics.netCashCents,
      netCashEur: economics.netCashEur,
      revenueByChannel: economics.revenueByChannel,
      storefrontAovEur: economics.revenueByChannelMap.storefront.averageTransactionEur,
      quoteAovEur: economics.revenueByChannelMap.quote.averageTransactionEur,
      voucherAovEur: economics.revenueByChannelMap.voucher.averageTransactionEur,
      tastingAovEur: economics.revenueByChannelMap.tasting.averageTransactionEur,
      storefrontPaidOrders: sales.storefrontPaidOrders,
      quotePaidOrders: sales.quotePaidOrders,
      voucherPaidOrders: sales.voucherPaidOrders,
      potentialCheckoutRevenueEur: sales.potentialCheckoutRevenueEur,
      lostCheckoutRevenueEur: sales.lostCheckoutRevenueEur,
      cartBalance: insights.cartBalance,
      unpaidCheckoutAttemptsCents,
      unpaidCheckoutAttemptsEur: unpaidCheckoutAttemptsCents / 100,
      uniqueUnconvertedOpportunityCents,
      uniqueUnconvertedOpportunityEur: uniqueUnconvertedOpportunityCents / 100,
      closedUnpaidCheckoutValueEur: insights.checkoutCohort.amountsEur.definitiveClosedUnpaid,
      openCheckoutValueEur: +(
        (insights.checkoutCohort.amountsCents.openPending + insights.checkoutCohort.amountsCents.canceledReturnOpen) /
        100
      ).toFixed(2),
      potentialCartRevenueEur,
      lostCartRevenueEur,
      avgCartValueEur,
      cartsWithAdditions,
      unpricedUnits,
      litersDemandedTotal: +litersDemandedTotal.toFixed(2),
      litersOilDemanded: +litersOilDemanded.toFixed(2),
      litersWineDemanded: +litersWineDemanded.toFixed(2),
      formatDemand: {
        cansUnits,
        bottlesUnits,
        unknownFormatUnits,
        cansPct,
        bottlesPct,
        unknownFormatPct,
      },
      bundleOlioVinoRatePct: sales.bundleOlioVinoRatePct,
      repeatCustomerRatePct: sales.repeatCustomerRatePct,
      uniquePayingCustomers: sales.uniquePayingCustomers,
      repeatPayingCustomers: sales.repeatPayingCustomers,
      newPayingCustomers: sales.newPayingCustomers,
      newRevenueEur: sales.newRevenueEur,
      repeatRevenueEur: sales.repeatRevenueEur,
      historicalReturningCustomers: historicalRetention.historicalReturningCustomers,
      historicalFirstTimeCustomers: historicalRetention.historicalFirstTimeCustomers,
      historicalReturningCustomerRate: historicalRetention.historicalReturningCustomerRate,
      historicalReturningCustomerRatePct: historicalRetention.historicalReturningCustomerRatePct,
      historicalReturningRevenueEur: historicalRetention.historicalReturningRevenueEur,
      historicalFirstTimeRevenueEur: historicalRetention.historicalFirstTimeRevenueEur,
      netGoodsRevenueEur: sales.netGoodsRevenueEur,
      estimatedContributionMarginEur: sales.estimatedContributionMarginEur,
      contributionMargin: economics.contributionMargin,
    },
    paidTastingVouchers: paidVouchers.map(({ proposalId, tastingTitle, paidAt, totalCents }) => ({
      proposalId,
      tastingTitle,
      paidAt,
      totalCents,
    })),

    leadsAndDirectSales: {
      whatsappClicks: contactMap.get("whatsapp") ?? 0,
      phoneClicks: contactMap.get("phone") ?? 0,
      emailClicks: contactMap.get("email") ?? 0,
      totalContactClicks: contactClicksTotal,
      sessionsWithContactClick: insights.contactsSummary.sessionsWithContactClick,
      contactSessionRate: insights.contactsSummary.contactSessionRate,
      contactSessionRatePct: pct(insights.contactsSummary.contactSessionRate),
      contactMessagesCount,
      tastingBookingsCount,
    },

    devices: { rows: deviceRows },

    top: {
      pages: topPages.map((p) => {
        const raw = p.path ?? "";
        const base = normalizeForDuration(raw);
        const { canonicalPath, locale, pageCategory } = canonicalizeSitePath(raw);
        return {
          path: raw,
          canonicalPath,
          locale,
          pageCategory,
          views: p._count.path,
          avgDurationMsProductNormalized: avgByPath[base] ?? null,
          durationSamplesProductNormalized: durationAgg.get(base)?.n ?? 0,
        };
      }),
      canonicalPages,
      productViewsByVariant: topVariantViews.map((r) => {
        const pk = r.productKey ?? "";
        const vk = r.variantKey ?? "default";
        const vf = varFunnelByKey.get(`${pk}::${vk}`);
        return {
          productKey: pk,
          variantKey: r.variantKey ?? null,
          views: r._count.productKey,
          uniqueSessions: vf?.viewSessions ?? null,
        };
      }),
      productViewsTotal: topProductViews.map((r) => {
        const pk = r.productKey ?? "";
        const pf = prodFunnelByKey.get(pk);
        return {
          productKey: pk,
          views: r._count.productKey,
          uniqueSessions: pf?.viewSessions ?? null,
        };
      }),
      productCartToDetail: topProductViews.map((r) => {
        const pk = r.productKey ?? "";
        const views = r._count.productKey;
        const adds = addsByProduct.get(pk) ?? 0;
        const rate = views > 0 ? +(adds / views).toFixed(4) : null;
        const pf = prodFunnelByKey.get(pk);
        return {
          productKey: pk,
          views,
          adds,
          addedUnits: pf?.addedUnits ?? null,
          viewSessions: pf?.viewSessions ?? null,
          addSessions: pf?.addSessions ?? null,
          viewThenAddSessions: pf?.viewThenAddSessions ?? null,
          cartToDetailRate: rate,
          cartToDetailRatePct: pct(rate),
          sessionProductToCartRate: pf?.productToCartRate ?? null,
          sessionProductToCartRatePct: pct(pf?.productToCartRate ?? null),
        };
      }),
      addToCartByVariant: addToCartByVariant.map((r) => {
        const pk = r.productKey ?? "";
        const vk = r.variantKey ?? "default";
        const vf = varFunnelByKey.get(`${pk}::${vk}`);
        return {
          productKey: pk,
          variantKey: r.variantKey ?? null,
          adds: r._count.productKey,
          addedUnits: vf?.addedUnits ?? null,
          uniqueSessions: vf?.addSessions ?? null,
        };
      }),
      addToCartTotal: addToCartTotal.map((r) => {
        const pk = r.productKey ?? "";
        const pf = prodFunnelByKey.get(pk);
        return {
          productKey: pk,
          adds: r._count.productKey,
          addedUnits: pf?.addedUnits ?? null,
          uniqueSessions: pf?.addSessions ?? null,
        };
      }),
      variantSelections: variantSelections.map((r) => {
        const pk = r.productKey ?? "";
        const vk = r.variantKey ?? "default";
        const vf = varFunnelByKey.get(`${pk}::${vk}`);
        return {
          productKey: pk,
          variantKey: r.variantKey ?? null,
          selections: r._count.productKey,
          uniqueSessions: vf?.selectionSessions ?? null,
          selectionThenAddSessions: vf?.selectionThenAddSessions ?? null,
          selectionToCartRate: vf?.selectionToCartRate ?? null,
          selectionToCartRatePct: pct(vf?.selectionToCartRate ?? null),
        };
      }),
    },

    definitions: {
      "sessionFunnel.shopBreakdown":
        "Sessioni Shop ripartite fra solo elenco, elenco e schede, oppure solo schede. listPageViews conta le visualizzazioni dell'elenco in tutte le lingue, comprese le riaperture nella stessa sessione.",
      "checkoutCohort.byChannel":
        "Sessioni Stripe live create nel periodo, ripartite tra shop, preventivi PDF, acquisto voucher e degustazioni pagate direttamente. Gli esiti sono osservati fino alla fine del periodo. Le prove e i riscatti senza checkout sono esclusi.",
      "insights.blogProductCards.introductionDate":
        "Data di inizio del conteggio dei clic dalle 00:00 in Europe/Rome e del periodo Dopo.",
      "insights.blogProductCards.trackingStartsAt": "Istante di inizio del conteggio in formato ISO 8601 UTC.",
      "insights.blogProductCards.periods":
        "Stessa coorte del funnel su indice, categorie e articoli in tutte le lingue. Ogni sessione è assegnata a Prima o Dopo secondo la sua prima visita al blog nel periodo selezionato. Il tasso usa lo stesso criterio di passaggio dal blog al prodotto del funnel.",
      "insights.blogProductCards.totalBlogSessions":
        "Sessioni blog del funnel nell’intero periodo selezionato, pari alla somma delle sessioni Prima e Dopo.",
      "insights.blogProductCards.periods[].routes":
        "Per il periodo Dopo, ripartizione delle sessioni al prodotto. Si considera ciò che è stato registrato dalla prima visita al blog alla prima scheda: prima si verifica il clic su una card, poi il passaggio dall'elenco Shop, infine gli altri percorsi. Per il periodo Prima il campo vale null.",
      "insights.blogProductCards.totalProductSessions":
        "Sessioni passate dal blog al prodotto secondo il funnel nell’intero periodo selezionato.",
      "insights.blogProductCards.clicksByPosition":
        "Clic diretti sulle card di tutti gli articoli nel periodo selezionato a partire dalla data di inizio del conteggio, raggruppati per posizione.",
      "insights.blogProductCards.totalClicks": "Somma dei clic diretti conteggiati in tutte le posizioni.",
      "insights.blogProductCards.articles":
        "Tutti gli articoli del blog con i clic diretti conteggiati, sommati tra le edizioni linguistiche.",
      "insights.largeCanPricing.introductionDate":
        "Data di introduzione dei prezzi scontati sui formati latta 3 L e 5 L (dalle 00:00 in Europe/Rome).",
      "insights.largeCanPricing.periods":
        "Confronto Prima vs Dopo per le latte 3 L e 5 L: sessioni che selezionano la variante, sessioni che aggiungono al carrello, quota sul totale latte aggiunte, unità/litri/incasso pagati e sconto formato concesso.",
      "insights.largeCanPricing.variantsAfter":
        "Dettaglio per singola variante scontata (3 L e 5 L) nel periodo Dopo.",
      "insights.campaigns":
        "Rendimento delle campagne ADS e dei link UTM nel periodo selezionato: sessioni, schede prodotto, aggiunte al carrello, checkout, ordini pagati diretti e differiti post-clic (finestra 30 giorni dal clic al pagamento), fatturato lordo e netto, creatività (utm_content) e pagine di atterraggio.",
      "meta.quality.includeInternal":
        "Alias di compatibilità. quality.traffic indica l’ambito commerciale, interno o complessivo in produzione.",
      "kpis.uniqueVisitors":
        "Numero di visitorId distinti che hanno generato almeno un page_view nel periodo (solo pagine sito, esclusi checkout/pagamenti/tecniche; con quality filter).",
      "kpis.uniqueSessions":
        "Numero di sessionId distinti che hanno generato almeno un page_view nel periodo (cookie s_id con scadenza ~30 min sliding; con quality filter).",
      "kpis.totalSessions": "Alias di kpis.uniqueSessions mantenuto per retrocompatibilità del dashboard_report.",
      "kpis.pageViews": "Conteggio totale eventi page_view nel periodo (solo pagine sito; con quality filter).",
      "kpis.pageLeaves": "Conteggio totale eventi page_leave nel periodo (solo pagine sito; con quality filter).",
      "kpis.avgPagesPerSession": "pageViews / uniqueSessions.",
      "kpis.paidOrders":
        "Ordini commerciali con paidAt nel periodo (storefront + preventivi + voucher); ogni ordine conta una volta, indipendentemente da cookie, cartId e pagina di ritorno. I rimborsi successivi non cancellano il pagamento storico.",
      "kpis.dashboardPaidOrders":
        "Ordini creati nel periodo (Order.createdAt) in stato pagato/evaso/rimborsato + voucher pagati nel periodo; indicatore operativo storico.",
      "kpis.revenueCents":
        "Incassi commerciali lordi in centesimi per data di pagamento, pari a economics.grossPaymentsCents.",
      "kpis.netEstimatedCents":
        "Stima netta gestionale della Dashboard in centesimi al netto di IVA, commissioni Stripe e costi mensili (computeDashboardFinance).",
      "kpis.aovCents": "Incassi commerciali lordi / kpis.commercialPaidTransactions, arrotondato al centesimo. Zero senza pagamenti.",
      "kpis.toShip": "Ordini creati nel periodo in stato PAGATO o IN_PREPARAZIONE non ancora spediti.",
      "kpis.shipped": "Ordini creati nel periodo in stato SPEDITO o CONSEGNATO.",
      "kpis.avgFulfillmentHours": "Tempo medio in ore tra Order.paidAt e Order.shippedAt sugli ordini spediti del periodo.",
      "kpis.conversionAnalytics":
        "paidOrders / uniqueSessions, oppure null se mancano visite misurate. Rapporto ordini/sessioni distinto dal tasso di conversione di coorte (metrics.sessionPurchaseRate).",
      "kpis.salesConversion":
        "Alias storico di kpis.conversionAnalytics (paidOrders / uniqueSessions). Il tasso ecommerce è sessionFunnel.purchaseRate.",
      "commercial.realizedRevenueEur": "Incassi lordi commerciali per data di pagamento, in euro.",
      "commercial.realizedAovEur": "Scontrino medio degli ordini pagati nel periodo (realizedRevenueEur / paidOrders).",
      "commercial.potentialCheckoutRevenueEur": "Valore totale degli ordini commerciali iniziati nel periodo.",
      "finance.leonardo.managementGrossCents": "Lordo gestionale dopo le rettifiche mensili, ripartite per quota di lordo automatico nel periodo.",
      "finance.leonardo.managementAovCents": "Lordo gestionale / registrazioni automatiche del periodo, inclusi ordini storici con stato pagato e senza data di pagamento.",
      "finance.commercialDaily": "Incassi per giorno di pagamento in Europe/Rome. La serie insights.daily conserva la coorte analitica.",
      "finance.commercialRevenueByCountry": "Incassi per paese dell'ordine e data di pagamento. ND indica un paese assente, inclusi voucher e degustazioni.",
      "economics.fiscalBreakdown": "IVA, spedizione e sconto beni dagli importi registrati sull'ordine. IVA voucher e degustazioni da Stripe o snapshot webhook. Commissioni effettive dal saldo Stripe in EUR o dall'ordine, se registrate. Zero indica un valore disponibile pari a zero, null indica copertura incompleta o assenza di transazioni applicabili.",
      "economics.refundsInPeriodCents": "Rimborsi registrati sugli ordini per refundedAt, anche per ordini pagati in precedenza. La copertura attuale riguarda shop e preventivi.",
      "checkoutCohort.amountsEur.paid": "Pagamenti osservati entro la fine del periodo per checkout avviati nel periodo. Gli incassi commerciali seguono la data di pagamento.",
      "commercial.unpaidCheckoutAttemptsEur": "Somma dei tentativi Stripe avviati nel periodo e non pagati alla chiusura, aperti e chiusi.",
      "commercial.uniqueUnconvertedOpportunityEur": "Somma degli importi noti dell’ultimo tentativo di ogni opportunità chiusa. Deduplicazione per preventivo, proposta voucher o associazione verificata sessione–carrello.",
      "commercial.lostCheckoutRevenueEur": "Alias storico per il valore dei checkout senza pagamento. Comprende gli aperti.",
      "commercial.cartBalance": "Ultimo contenuto osservato per carrello nel periodo. Il valore riflette i prezzi di listino delle rilevazioni complete.",
      "commercial.potentialCartRevenueEur":
        "Somma prezzi registrati × quantità aggiunte nel periodo; null se mancano prezzi. Include successive rimozioni e aggiunte ripetute.",
      "commercial.lostCartRevenueEur":
        "Non disponibile: eventi add_to_cart e incassi non identificano la stessa coorte di carrelli.",
      "commercial.avgCartValueEur":
        "Valore lordo aggiunte / carrelli con aggiunte nel periodo; null senza carrelli o con prezzi mancanti. Non è il saldo del carrello.",
      "commercial.unpricedUnits":
        "Unità aggiunte senza un prezzo storico valido; rendono indisponibili valore e media delle aggiunte.",
      "commercial.formatDemand.unknownFormatUnits":
        "Unità con formato sconosciuto, incluse nel denominatore delle percentuali formato.",
      "commercial.litersDemandedTotal": "Litri totali di prodotto richiesti tramite aggiunta al carrello nel periodo.",
      "commercial.litersOilDemanded": "Litri di olio EVO richiesti a carrello.",
      "commercial.litersWineDemanded": "Litri di vino richiesti a carrello.",
      "commercial.formatDemand.cansPct": "Percentuale di unità richieste in formato latta, inclusa la 750ml.",
      "commercial.formatDemand.bottlesPct": "Percentuale di unità richieste in formato bottiglia, inclusa la 1L.",
      "commercial.bundleOlioVinoRatePct": "Percentuale di ordini pagati contenenti sia Olio che Vino (cross-selling).",
      "commercial.repeatCustomerRatePct":
        "Percentuale di clienti paganti identificati tramite email normalizzata con almeno 2 ordini pagati nello stesso periodo. Non misura il riordino storico.",
      "leadsAndDirectSales.whatsappClicks": "Click su link o pulsanti di contatto WhatsApp.",
      "leadsAndDirectSales.phoneClicks": "Click per chiamata telefonica al frantoio.",
      "leadsAndDirectSales.emailClicks": "Click per invio email diretta.",
      "leadsAndDirectSales.contactMessagesCount": "Richieste/messaggi di contatto ricevuti dal form del sito nel periodo.",
      "leadsAndDirectSales.tastingBookingsCount": "Prenotazioni di degustazione registrate nel periodo.",
      "funnel.cartsTotal": "Numero di carrelli distinti (cartId) che hanno avuto add_to_cart o begin_checkout nel periodo.",
      "funnel.sessionAddToCartRatePct":
        "Percentuale di sessioni con almeno un add_to_cart (sessionsWithAddToCart / uniqueSessions).",
      "funnel.paidOrders": "Vendite commerciali pagate nel periodo, inclusi i voucher degustazione.",
      "funnel.unpaidCheckouts":
        "Ordini commerciali creati nel periodo e attualmente privi di paidAt; include checkout ancora in corso, non equivale ad abbandoni definitivi.",
      "funnel.unpaidCheckoutRate":
        "unpaidCheckouts / checkoutsStarted, oppure null senza checkout. I carrelli tracciati sono separati dagli ordini.",
      "funnel.avgPaymentMs":
        "Media (Order.paidAt - Order.createdAt) degli ordini commerciali pagati nel periodo, inclusi pagamenti differiti.",
      "devices.rows[].uniqueVisitors": "Distinct visitorId per device (basato su page_view).",
      "devices.rows[].sessions": "Distinct sessionId per device (basato su page_view).",
      "devices.rows[].pagesPerSession": "pageviews / sessions per device.",
      "devices.rows[].purchases":
        "Ordini commerciali pagati, classificati tramite userAgent salvato sull ordine; unknown se assente/non classificabile.",
      "devices.rows[].conversion":
        "purchases / sessions per device; null se mancano sessioni misurate. Non richiede il ritorno dopo il pagamento.",
      "devices.rows[].avgPaymentMs": "Media (Order.paidAt - Order.createdAt) per dispositivo dell ordine.",
      "top.pages[].avgDurationMsProductNormalized":
        "Tempo medio da page_leave.durationMs; per /shop/* aggrega ignorando ?v= (tutte le varianti).",
      "top.productViewsByVariant":
        "Ranking view prodotto per variante, da evento product_view su (productKey, variantKey).",
      "top.productViewsTotal": "Ranking view prodotto aggregate (somma varianti), da evento product_view su productKey.",
      "top.productCartToDetail":
        "Tasso di conversione da visualizzazione prodotto ad add_to_cart per ciascun prodotto.",
      "kpis.listViews": "Conteggio eventi view_item_list nel periodo.",
      "kpis.productClicks": "Conteggio eventi product_click nel periodo.",
      "kpis.listCtr": "productClicks / listViews.",
      "kpis.checkoutClicks": "Conteggio eventi checkout_click nel periodo.",
      "kpis.cartsCheckoutClicked": "Numero di cartId distinti che hanno checkout_click.",
      "kpis.checkoutClickRate": "cartsCheckoutClicked / cartsTotal.",
      "top.addToCartByVariant": "Ranking add_to_cart per (productKey, variantKey).",
      "top.addToCartTotal": "Ranking add_to_cart per productKey (somma varianti).",
      "top.variantSelections": "Ranking select_variant per (productKey, variantKey).",
      "dailyTrend":
        "Serie giornaliera operativa della Dashboard basata su data creazione ordine (orders, paidOrders, paidGrossCents, closedCheckouts, excludedCheckouts); per il traffico giornaliero usare series.daily.",
    },
  };

  return { payload, startISO, endISO, includeInternal };
}
