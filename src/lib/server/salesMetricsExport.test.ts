import test from "node:test";
import assert from "node:assert/strict";

test("metrics count shop and voucher payments without browser purchase events or test voucher checkouts", async () => {
  let orderReads = 0;
  const findMany = async (args: unknown) => {
    orderReads++;
    const query = args as {
      where: { isTest: boolean; OR?: unknown[]; paidAt?: { gte: Date; lt: Date } };
      select: {
        events?: unknown;
        fullName?: unknown;
        items?: unknown;
        shippedAt?: unknown;
        subtotalCents?: unknown;
        orderNumber?: unknown;
        createdAt?: unknown;
      };
    };
    assert.equal(query.where.isTest, false);
    const fixture = {
      isTest: false,
      createdAt: new Date("2026-11-08T10:00:00Z"),
      paidAt: new Date("2026-11-08T10:05:00Z"),
      shippedAt: new Date("2026-11-08T14:05:00Z"),
      status: "SPEDITO",
      orderNumber: "ORD-1",
      userAgent: "Mozilla/5.0 Chrome/142",
      totalCents: 3000,
      subtotalCents: 2500,
      shippingCents: 500,
      vatCents: 115,
      stripeFeeCents: 75,
      email: "buyer@example.com",
      stripeCheckoutSessionId: null,
      events: [],
      items: [{ productId: "vino" }, { productId: "tartufo" }],
    };
    if (query.select.fullName) return [];
    if (query.select.shippedAt) return [{ paidAt: fixture.paidAt, shippedAt: fixture.shippedAt }];
    if (query.select.subtotalCents && !query.select.items) return [
      { ...fixture, id: "paid-without-return-1" },
      { ...fixture, id: "paid-without-return-2" },
    ];
    if (query.select.orderNumber) return [
      { ...fixture, id: "paid-without-return-1" },
      { ...fixture, id: "paid-without-return-2" },
    ];
    if (query.select.createdAt && Object.keys(query.select).length === 1) return [];
    if (query.select.events && !query.select.items) return [
      { ...fixture, id: "paid-without-return-1" },
      { ...fixture, id: "paid-without-return-2" },
      { ...fixture, id: "checkout-pending", paidAt: null },
    ];
    if (query.where.paidAt) return [
      { id: "paid-without-return-1", isTest: false, paidAt: new Date("2026-11-08T10:05:00Z") },
      { id: "paid-without-return-2", isTest: false, paidAt: new Date("2026-11-08T10:05:00Z") },
    ];
    assert(query.where.OR);
    assert.equal(query.where.OR.length, 3);
    return [
      { ...fixture, id: "paid-without-return-1" },
      { ...fixture, id: "paid-without-return-2" },
      { ...fixture, id: "checkout-pending", paidAt: null },
    ];
  };
  const count = async (args: unknown) => {
    const query = args as { where: { type: string } };
    return query.where.type === "page_view" ? 4 : 0;
  };
  const groupBy = async (args: unknown) => {
    const query = args as { by: string[]; where: { type?: string | object } };
    assert.notEqual(query.where.type, "purchase", "No report section may depend on the success-page event");
    if (query.by.join() === "path" && query.where.type === "page_leave") return [
      { path: "/shop/evo/?v=small", _sum: { durationMs: 1000 }, _count: { durationMs: 1 }, _max: { durationMs: 1000 } },
      { path: "/shop/evo/?v=large", _sum: { durationMs: 18000 }, _count: { durationMs: 9 }, _max: { durationMs: 2000 } },
    ];
    if (query.by.join() === "path" && query.where.type === "page_view") return [{ path: "/shop/evo/", _count: { path: 4 } }];
    if (query.by.join() === "sessionId" && query.where.type === "add_to_cart") return [{ sessionId: "session-1" }, { sessionId: "orphan-session" }];
    if (query.by.join() === "productKey" && query.where.type === "contact_click") return [{ productKey: "phone", _count: { productKey: 3 } }];
    if (query.by.join() === "productKey" && query.where.type === "product_view") return [{ productKey: "vino", _count: { productKey: 4 } }];
    if (query.by.join() === "sessionId") return [{ sessionId: "session-1" }, { sessionId: "session-2" }];
    if (query.by.join() === "visitorId") return [{ visitorId: "same-visitor" }];
    if (query.by.join() === "device") return [{ device: "desktop", _count: { device: 4 } }];
    if (query.by.join() === "device,visitorId") return [{ device: "desktop", visitorId: "same-visitor" }];
    if (query.by.join() === "device,sessionId") return [{ device: "desktop", sessionId: "session-1" }, { device: "desktop", sessionId: "session-2" }];
    if (query.by.join() === "cartId" && typeof query.where.type === "object") return [{ cartId: "same-cart" }];
    if (query.by.join() === "cartId" && query.where.type === "checkout_click") return [{ cartId: "same-cart" }, { cartId: "orphan-cart" }];
    return [];
  };
  const globalState = globalThis as unknown as { prismaPostgres?: unknown };
  const previous = globalState.prismaPostgres;
  const cartEvents = [
    {
      type: "add_to_cart",
      createdAt: new Date("2026-11-08T10:01:00Z"),
      visitorId: "same-visitor",
      sessionId: "session-1",
      cartId: "cart-1",
      orderId: null,
      path: "/shop/vino",
      productKey: "vino",
      variantKey: "1lt",
      referrer: null,
      userAgent: null,
      data: { qty: 2, unitPriceCents: 2000 },
    },
    {
      type: "add_to_cart",
      createdAt: new Date("2026-11-08T10:02:00Z"),
      visitorId: "same-visitor",
      sessionId: "session-1",
      cartId: "cart-1",
      orderId: null,
      path: "/shop/evo-latta",
      productKey: "evo-latta",
      variantKey: "750ml",
      referrer: null,
      userAgent: null,
      data: { qty: 1, unitPriceCents: 2200 },
    },
  ];
  let analyticsFindManyCalls = 0;
  globalState.prismaPostgres = {
    order: { findMany, count: async () => 3 },
    tastingVoucherCheckout: { findMany: async (args: unknown) => {
      const query = args as { where: { livemode: boolean; proposal: unknown; AND: unknown[] } };
      assert.equal(query.where.livemode, true);
      assert.deepEqual(query.where.proposal, { totalCents: { not: 50 } });
      assert.deepEqual(query.where.AND[0], { OR: [
        { voucher: null },
        { voucher: { isTest: false, totalCents: { not: 50 } } },
      ] });
      return [{
        id: "voucher-checkout", stripeSessionId: "cs_live_voucher", createdAt: new Date("2026-11-08T10:00:00Z"), failedAt: null,
        proposal: { id: "proposal", tastingTitle: "Degustazione intermedia", totalCents: 7000 },
        voucher: { email: "buyer@example.com", paidAt: new Date("2026-11-08T10:00:45Z"), totalCents: 7000 },
      }];
    } },
    analyticsEvent: { count, groupBy, findMany: async (args: unknown) => {
      const query = args as { where: { type: unknown } };
      if (query.where.type === "add_to_cart") return cartEvents;
      if (typeof query.where.type === "object" && query.where.type !== null && "in" in query.where.type) {
        const types = (query.where.type as { in: string[] }).in;
        if (types.includes("add_to_cart")) {
          analyticsFindManyCalls++;
          return cartEvents.map((row) => ({ ...row, isInternal: false }));
        }
        return [];
      }
      return [];
    } },
    contactMessage: { count: async () => 5 },
    tastingBooking: { count: async () => 2, findMany: async (args: unknown) => {
      const query = args as { where: { voucherId: null; stripeSessionId: { startsWith: string } } };
      assert.equal(query.where.voucherId, null);
      assert.equal(query.where.stripeSessionId.startsWith, "cs_live_");
      const createdAt = new Date("2026-11-08T10:00:00Z");
      return [
        { id: "tasting-paid", stripeSessionId: "cs_live_tasting_paid", createdAt, updatedAt: createdAt, status: "CONFIRMED" },
        { id: "tasting-expired", stripeSessionId: "cs_live_tasting_expired", createdAt, updatedAt: createdAt, status: "CANCELED" },
        { id: "tasting-pending", stripeSessionId: "cs_live_tasting_pending", createdAt, updatedAt: createdAt, status: "CONFIRMED" },
        { id: "tasting-failed", stripeSessionId: "cs_live_tasting_failed", createdAt, updatedAt: createdAt, status: "CONFIRMED" },
      ];
    } },
    stripeWebhookEvent: { findMany: async () => [
      { sessionId: "cs_live_tasting_paid", type: "checkout.session.completed", created: Date.parse("2026-11-08T10:05:00Z") / 1000, paymentIntentId: "pi_tasting", payloadSnippet: '{"paymentStatus":"paid","currency":"eur","amountTotal":4000,"amountTax":364}' },
      { sessionId: "cs_live_tasting_expired", type: "checkout.session.expired", created: Date.parse("2026-11-08T10:30:00Z") / 1000, paymentIntentId: null },
      { sessionId: "cs_live_tasting_pending", type: "checkout.session.completed", created: Date.parse("2026-11-08T10:05:00Z") / 1000, paymentIntentId: "pi_pending", payloadSnippet: '{"paymentStatus":"unpaid"}' },
      { sessionId: "cs_live_tasting_failed", type: "checkout.session.completed", created: Date.parse("2026-11-08T10:05:00Z") / 1000, paymentIntentId: "pi_failed" },
      { sessionId: "cs_live_tasting_failed", type: "checkout.session.async_payment_failed", created: Date.parse("2026-11-08T10:08:00Z") / 1000, paymentIntentId: "pi_failed" },
    ] },
    adminSession: { findFirst: async () => ({ id: "admin", createdAt: new Date(), rotatedAt: new Date() }) },
    setting: { findMany: async () => [], findUnique: async () => null },
  };
  try {
    const { GET } = await import("../../app/[locale]/admin/metrics/export/route");
    const url = "https://delpasqua.com/admin/metrics/export/?start=2026-11-08&end=2026-11-08";
    const denied = await GET(new Request(url));
    assert.equal(denied.status, 401);
    assert.equal(orderReads, 0, "unauthenticated requests must not read sales");
    const response = await GET(new Request(url, { headers: { cookie: "admin_session=metrics-test-token" } }));
    assert.equal(response.status, 200);
    const report = await response.json();
    assert.equal(report.meta.version, "metrics-export-v8");
    assert.equal(report.meta.schemaVersion, "metrics-export-v8");
    assert.equal(report.meta.previousVersion, "metrics-export-v7");
    assert.equal(report.meta.quality.traffic, "commercial");
    assert.equal(report.meta.legacyVersionAlias, "metrics-export-v6");
    assert.equal(report.meta.salesSource, "Order.paidAt + TastingVoucher.paidAt");
    assert.equal(report.meta.conversionDenominator, "uniqueSessions");
    assert.equal(report.economics.grossPaymentsEur, 170);
    assert.equal(report.economics.paidTransactions, 4);
    assert.equal(report.economics.revenueByChannelMap.storefront.grossRevenueEur, 60);
    assert.equal(report.economics.revenueByChannelMap.voucher.grossRevenueEur, 70);
    assert.equal(report.economics.revenueByChannelMap.tasting.grossRevenueEur, 40);
    assert.equal(report.reconciliation.status, "ok", `failed checks: ${report.reconciliation.failedChecks.join(", ")}`);
    assert.equal(report.kpis.paidOrders, 3);
    assert.equal(report.kpis.storefrontPaidOrders, 2);
    assert.equal(report.kpis.voucherPaidOrders, 1);
    assert.equal(report.paidTastingVouchers[0].totalCents, 7000);
    const channels = new Map<string, { started: number; paid: number; expiredUnpaid: number; canceledUnpaid: number; openPending: number; failedUnpaid: number }>(
      report.checkoutCohort.byChannel.map((row: { channel: string }) => [row.channel, row]),
    );
    assert.equal(channels.get("voucher")?.started, 1);
    assert.equal(channels.get("voucher")?.paid, 1);
    assert.equal(channels.get("tasting")?.started, 4);
    assert.equal(channels.get("tasting")?.paid, 1);
    assert.equal(channels.get("tasting")?.expiredUnpaid, 1);
    assert.equal(channels.get("tasting")?.canceledUnpaid, 0);
    assert.equal(channels.get("tasting")?.openPending, 1);
    assert.equal(channels.get("tasting")?.failedUnpaid, 1);
    assert.equal(report.checkoutCohort.stripeCheckoutsStarted, 5);
    assert.equal(report.insights.stripe.started, report.checkoutCohort.stripeCheckoutsStarted);
    assert.equal(report.insights.daily[0].checkoutsStarted, 5);
    assert.equal(report.kpis.uniqueSessions, 2);
    assert.equal(report.kpis.uniqueVisitors, 1);
    assert.equal(report.kpis.pageViews, 4);
    assert.equal(report.kpis.cartsCheckoutClicked, 1);
    assert.equal(report.kpis.checkoutClickRate, 1, "Orphan click events cannot inflate checkout conversion above measured carts");
    assert.equal(report.kpis.conversionAnalytics, 1.5);
    assert.equal(report.kpis.conversionAnalyticsPct, 150);
    assert.equal(report.devices.rows[0].purchases, 2);
    assert.equal(report.devices.rows[0].conversion, 1);
    assert.equal(report.funnel.cartsTotal, 1);
    assert.equal(report.funnel.paidOrders, 3);
    assert.equal(report.funnel.unpaidCheckouts, 1);
    assert.equal(report.funnel.avgPaymentMs, 215_000);
    assert.equal(report.funnel.sessionAddToCartRate, 0.5, "orphan add events cannot inflate measured-session rates");
    assert.equal(report.commercial.realizedRevenueEur, 170);
    assert.equal(report.commercial.realizedAovEur, 42.50);
    assert.equal(report.kpis.revenueCents, 17000);
    assert.equal(report.kpis.aovCents, 4250);
    assert.equal(report.kpis.commercialPaidTransactions, 4);
    assert.equal(report.finance.leonardo.automaticGrossCents, 17000);
    assert.equal(report.finance.commercialRevenueByCountry[0].revenueCents, 17000);
    assert.equal(report.commercial.lostCheckoutRevenueEur, 30);
    assert.equal(report.commercial.potentialCartRevenueEur, 62);
    assert.equal(report.commercial.avgCartValueEur, 62);
    assert.equal(report.commercial.cartsWithAdditions, 1);
    assert.equal(report.commercial.lostCartRevenueEur, null);
    assert.equal(report.commercial.litersDemandedTotal, 2.75);
    assert.equal(report.commercial.formatDemand.bottlesUnits, 2);
    assert.equal(report.commercial.formatDemand.cansUnits, 1);
    assert.equal(report.commercial.bundleOlioVinoRatePct, 100);
    assert.equal(report.commercial.repeatCustomerRatePct, 100);
    assert.equal(report.leadsAndDirectSales.phoneClicks, 3);
    assert.equal(report.leadsAndDirectSales.contactMessagesCount, 5);
    assert.equal(report.leadsAndDirectSales.tastingBookingsCount, 2);
    assert.equal(report.top.productCartToDetail[0].adds, 1);
    assert.equal(report.top.pages[0].avgDurationMsProductNormalized, 1900, "Normalized page durations must weight every leave, not every variant equally");
    assert.equal(analyticsFindManyCalls, 1, "Period analytics events must be fetched once without duplication");
    assert.equal(report.ok, true);
    assert.deepEqual(report.period, { start: "2026-11-08", end: "2026-11-08" });
    assert.equal(report.kpis.totalSessions, report.kpis.uniqueSessions);
    assert.equal(report.kpis.salesConversion, report.kpis.conversionAnalytics);
    assert.equal(report.metrics.paidOrdersToObservedSessionsRatio.countingEntity, "order_over_session");
    assert.equal(report.metrics.sessionPurchaseRate.countingEntity, "session");
    assert.equal(report.kpis.shipped, 1);
    assert.equal(report.kpis.avgFulfillmentHours, 4);
    assert(Array.isArray(report.dailyTrend));
    assert(Array.isArray(report.topProducts));
    assert(Array.isArray(report.breakdowns.visitorsByCountry));

    // Verify /api/admin/report/dashboard.json returns the exact same unified JSON payload
    const { GET: getDashboardReport } = await import("../../app/api/admin/report/dashboard.json/route");
    const dashboardUrl = "https://delpasqua.com/api/admin/report/dashboard.json?start=2026-11-08&end=2026-11-08";
    const dashboardResponse = await getDashboardReport(
      new Request(dashboardUrl, { headers: { cookie: "admin_session=metrics-test-token" } }),
    );
    assert.equal(dashboardResponse.status, 200);
    const dashboardReport = await dashboardResponse.json();
    const stripTimestamps = (value: Record<string, unknown>) => ({
      ...value,
      meta: { ...(value.meta as Record<string, unknown>), generatedAt: "<ts>", period: { ...((value.meta as { period: Record<string, unknown> }).period), observedThrough: "<ts>" } },
      dataQuality: { ...(value.dataQuality as Record<string, unknown>), updatedAt: "<ts>", observedPeriod: { ...((value.dataQuality as { observedPeriod: Record<string, unknown> }).observedPeriod), observedThrough: "<ts>" } },
      reconciliation: { ...(value.reconciliation as Record<string, unknown>), checkedAt: "<ts>" },
    });
    assert.deepEqual(stripTimestamps(dashboardReport), stripTimestamps(report), "Dashboard export and metrics export must return the exact same complete JSON");
    // Render the same fixtures through the server page and compare KPI props.
    const { default: MetricsPage } = await import("../../app/[locale]/admin/metrics/page");
    const tree = await MetricsPage({ searchParams: Promise.resolve({ start: "2026-11-08", end: "2026-11-08" }) });
    const kpis = new Map<string, unknown>();
    let pageInsights: unknown;
    let pageRankings: unknown;
    let activity: { rows: { orders: number }[] } | undefined;
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (!node || typeof node !== "object" || !("props" in node)) return;
      const props = (node as { props: { title?: string; value?: unknown; children?: unknown; insights?: unknown; rows?: { averageMs?: number }[]; activity?: { rows: { orders: number }[] } } }).props;
      if (props.insights) pageInsights = props.insights;
      if (props.rows?.some((row) => row.averageMs !== undefined)) pageRankings = props.rows;
      if (props.activity) activity = props.activity;
      if (props.title) kpis.set(props.title, props.value);
      visit(props.children);
    };
    visit(tree);
    assert.deepEqual(pageInsights, report.insights, "Dashboard component and export share the same insight calculations");
    assert.deepEqual(pageRankings, [{ path: "/shop/evo", views: 4, totalMs: 19000, samples: 10, averageMs: 1900, longestMs: 2000 }]);
    assert.equal(activity?.rows.reduce((sum, row) => sum + row.orders, 0), 3);
    assert.equal(kpis.get("Valore Lordo Aggiunte Carrello"), new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" }).format(report.commercial.potentialCartRevenueEur));
    assert.equal(kpis.get("Litri Richiesti a Carrello"), "2.8 L");
    const formatEur = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" }).format;
    assert.equal(kpis.get("Tentativi di checkout non pagati"), formatEur(report.commercial.unpaidCheckoutAttemptsEur));
    assert.equal(kpis.get("Opportunità uniche chiuse senza pagamento"), formatEur(report.commercial.uniqueUnconvertedOpportunityEur));
  } finally { globalState.prismaPostgres = previous; }
});
