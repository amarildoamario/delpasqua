import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCampaignUrl,
  classifyCampaignChannel,
  hasTrackableCampaign,
  parseCampaignFromSearch,
  sanitizeCampaignAttribution,
} from "@/lib/analytics/campaign";
import { prepareAnalyticsEvents } from "./analyticsIngest";
import { summarizeCampaignMetrics, type CampaignEventInput, type CampaignOrderInput } from "./campaignMetrics";

const d = (iso: string) => new Date(iso);

test("parseCampaignFromSearch extracts sanitized UTM fields and ad click IDs", () => {
  const parsed = parseCampaignFromSearch(
    "?utm_source=Instagram&utm_medium=Paid_Social&utm_campaign=Olio_Nuovo_2026&utm_content=video<script>1&gclid=EAIaIQobChMI123456",
    "/shop/evo/?secret=token",
  );
  assert.deepEqual(parsed, {
    utmSource: "instagram",
    utmMedium: "paid_social",
    utmCampaign: "Olio_Nuovo_2026",
    utmContent: "videoscript1",
    clickIdType: "gclid",
    landingPath: "/shop/evo/",
  });
});

test("Google Ads auto-tagging (gclid) without UTM is classified as paid Google Ads, while bare fbclid is not promoted", () => {
  const googleAuto = parseCampaignFromSearch("?gclid=abc123", "/shop/");
  assert(googleAuto);
  assert.equal(hasTrackableCampaign(googleAuto), true);
  assert.deepEqual(classifyCampaignChannel(googleAuto), {
    channel: "google_ads",
    channelLabel: "Google Ads",
    isPaid: true,
  });

  const bareFb = parseCampaignFromSearch("?fbclid=IwAR123", "/shop/");
  assert(bareFb);
  assert.equal(hasTrackableCampaign(bareFb), false);

  const metaPaid = parseCampaignFromSearch("?utm_source=instagram&utm_medium=paid_social&utm_campaign=natale&fbclid=IwAR123", "/shop/");
  assert(metaPaid);
  assert.equal(hasTrackableCampaign(metaPaid), true);
  assert.deepEqual(classifyCampaignChannel(metaPaid), {
    channel: "meta_ads",
    channelLabel: "Meta Ads",
    isPaid: true,
  });
});

test("sanitizeCampaignAttribution rejects empty or malformed objects and buildCampaignUrl produces clean links", () => {
  assert.equal(sanitizeCampaignAttribution(null), null);
  assert.equal(sanitizeCampaignAttribution({}), null);
  assert.equal(sanitizeCampaignAttribution({ clickIdType: "unknown" }), null);

  const url = buildCampaignUrl({
    baseUrl: "https://delpasqua.com/",
    path: "/olio-5-litri/",
    utmSource: "Instagram",
    utmMedium: "paid_social",
    utmCampaign: "Olio Nuovo Dicembre!",
    utmContent: "Video Frantoio #1",
  });
  assert.equal(
    url,
    "https://delpasqua.com/olio-5-litri/?utm_source=instagram&utm_medium=paid_social&utm_campaign=olio-nuovo-dicembre&utm_content=video-frantoio-1",
  );
});

test("prepareAnalyticsEvents persists sanitized campaign and upgrades direct acquisition when campaign identifies channel", () => {
  const req = new Request("https://delpasqua.com/api/analytics/", {
    headers: { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15" },
  });
  const now = Date.parse("2026-12-08T12:00:00Z");
  const rows = prepareAnalyticsEvents(
    [
      {
        eventId: "ev-campaign-1",
        occurredAt: "2026-12-08T11:59:00Z",
        type: "page_view",
        visitorId: "visitor-ads-01",
        sessionId: "session-ads-01",
        path: "/shop/",
        env: "prod",
        data: {
          campaign: {
            utmSource: "instagram",
            utmMedium: "paid_social",
            utmCampaign: "natale-2026",
            utmContent: "reel-1",
            landingPath: "/shop/",
          },
        },
      },
    ],
    req,
    now,
  );
  assert.equal(rows.length, 1);
  const data = rows[0].data as {
    campaign?: Record<string, unknown>;
    meta?: { acquisition?: { source: string; evidence: string } };
  };
  assert.deepEqual(data.campaign, {
    utmSource: "instagram",
    utmMedium: "paid_social",
    utmCampaign: "natale-2026",
    utmContent: "reel-1",
    landingPath: "/shop/",
  });
  assert.deepEqual(data.meta?.acquisition, { source: "instagram", evidence: "campaign" });
});

test("summarizeCampaignMetrics tracks same-session conversions, creatives, refunds, and 30-day post-campaign delayed orders", () => {
  const start = d("2026-12-10T00:00:00Z");
  const endExclusive = d("2026-12-20T00:00:00Z");

  // Campaign A ended on Dec 5 (in history only — zero sessions during Dec 10-20!).
  // Campaign B ran in the current period (Dec 11-12).
  // Campaign C clicked 35 days before payment (outside 30d window -> must NOT be attributed).
  const history: CampaignEventInput[] = [
    {
      type: "page_view",
      createdAt: d("2026-12-05T10:00:00Z"),
      visitorId: "vis-delayed",
      sessionId: "sess-old-ad",
      orderId: null,
      path: "/olio-5-litri/",
      data: {
        campaign: {
          utmSource: "instagram",
          utmMedium: "paid_social",
          utmCampaign: "black-friday-olio",
          utmContent: "reel-latta",
          landingPath: "/olio-5-litri/",
        },
      },
    },
    {
      type: "page_view",
      createdAt: d("2026-11-01T10:00:00Z"),
      visitorId: "vis-expired",
      sessionId: "sess-too-old",
      orderId: null,
      path: "/shop/",
      data: {
        campaign: {
          utmSource: "google",
          utmMedium: "cpc",
          utmCampaign: "campagna-ottobre",
          landingPath: "/shop/",
        },
      },
    },
  ];

  const events: CampaignEventInput[] = [
    // Active campaign B: session 1 converts directly
    {
      type: "page_view",
      createdAt: d("2026-12-11T09:00:00Z"),
      visitorId: "vis-b1",
      sessionId: "sess-b1",
      orderId: null,
      path: "/shop/evo/",
      data: {
        campaign: {
          utmSource: "google",
          utmMedium: "cpc",
          utmCampaign: "natale-2026",
          utmContent: "annuncio-testo-a",
          landingPath: "/shop/evo/",
        },
      },
    },
    {
      type: "product_view",
      createdAt: d("2026-12-11T09:01:00Z"),
      visitorId: "vis-b1",
      sessionId: "sess-b1",
      orderId: null,
      path: "/shop/evo/",
      data: {},
    },
    {
      type: "add_to_cart",
      createdAt: d("2026-12-11T09:02:00Z"),
      visitorId: "vis-b1",
      sessionId: "sess-b1",
      orderId: null,
      path: "/shop/evo/",
      data: {},
    },
    {
      type: "begin_checkout",
      createdAt: d("2026-12-11T09:03:00Z"),
      visitorId: "vis-b1",
      sessionId: "sess-b1",
      orderId: null,
      path: "/carrello/",
      data: {},
    },
    // Active campaign B: session 2 visits without buying
    {
      type: "page_view",
      createdAt: d("2026-12-12T10:00:00Z"),
      visitorId: "vis-b2",
      sessionId: "sess-b2",
      orderId: null,
      path: "/shop/",
      data: {
        campaign: {
          utmSource: "google",
          utmMedium: "cpc",
          utmCampaign: "natale-2026",
          utmContent: "annuncio-testo-b",
          landingPath: "/shop/",
        },
      },
    },
    // Direct return session of vis-delayed (no UTM on return!)
    {
      type: "page_view",
      createdAt: d("2026-12-12T18:00:00Z"),
      visitorId: "vis-delayed",
      sessionId: "sess-delayed-return",
      orderId: null,
      path: "/shop/",
      data: {},
    },
    // Pure organic session
    {
      type: "page_view",
      createdAt: d("2026-12-13T12:00:00Z"),
      visitorId: "vis-organic",
      sessionId: "sess-organic",
      orderId: null,
      path: "/",
      data: {},
    },
  ];

  const orders: CampaignOrderInput[] = [
    // Direct order from Campaign B (with partial refund)
    {
      id: "ord-direct",
      totalCents: 12000,
      refundCents: 2000,
      paidAt: d("2026-12-11T09:10:00Z"),
      isTest: false,
      events: [{ type: "ANALYTICS_CONTEXT", metaJson: JSON.stringify({ visitorId: "vis-b1", sessionId: "sess-b1", env: "prod" }) }],
    },
    // Post-campaign delayed order (7 days after clicking Campaign A)
    {
      id: "ord-delayed",
      totalCents: 8500,
      refundCents: 0,
      paidAt: d("2026-12-12T18:15:00Z"),
      isTest: false,
      events: [{ type: "ANALYTICS_CONTEXT", metaJson: JSON.stringify({ visitorId: "vis-delayed", sessionId: "sess-delayed-return", env: "prod" }) }],
    },
    // Order from visitor whose click was >30 days ago (should NOT be attributed)
    {
      id: "ord-expired-window",
      totalCents: 5000,
      refundCents: 0,
      paidAt: d("2026-12-15T10:00:00Z"),
      isTest: false,
      events: [{ type: "ANALYTICS_CONTEXT", metaJson: JSON.stringify({ visitorId: "vis-expired", sessionId: "sess-expired-buy", env: "prod" }) }],
    },
    // Organic order
    {
      id: "ord-organic",
      totalCents: 6000,
      refundCents: 0,
      paidAt: d("2026-12-13T12:30:00Z"),
      isTest: false,
      events: [{ type: "ANALYTICS_CONTEXT", metaJson: JSON.stringify({ visitorId: "vis-organic", sessionId: "sess-organic", env: "prod" }) }],
    },
  ];

  const summary = summarizeCampaignMetrics({
    orders,
    events,
    history,
    start,
    endExclusive,
    includeInternal: false,
    traffic: "commercial",
  });

  assert.equal(summary.totals.campaignCount, 2);
  assert.equal(summary.totals.sessions, 2);
  assert.equal(summary.totals.paidSessions, 2);
  assert.equal(summary.totals.orders, 2);
  assert.equal(summary.totals.directOrders, 1);
  assert.equal(summary.totals.delayedOrders, 1);
  assert.equal(summary.totals.grossRevenueCents, 20500);
  assert.equal(summary.totals.netRevenueCents, 18500);

  // Share of period reconciles with all 4 paid orders & 4 site sessions
  assert.equal(summary.shareOfPeriod.totalSiteSessions, 4);
  assert.equal(summary.shareOfPeriod.totalPaidOrders, 4);
  assert.equal(summary.shareOfPeriod.campaignOrderShare, 0.5);
  assert.equal(summary.shareOfPeriod.totalGrossRevenueCents, 31500);

  // Campaign B (higher revenue -> first)
  const campB = summary.campaigns[0];
  assert.equal(campB.label, "natale-2026");
  assert.equal(campB.channel, "google_ads");
  assert.equal(campB.sessions, 2);
  assert.equal(campB.addToCartSessions, 1);
  assert.equal(campB.checkoutSessions, 1);
  assert.equal(campB.orders, 1);
  assert.equal(campB.directOrders, 1);
  assert.equal(campB.delayedOrders, 0);
  assert.equal(campB.grossRevenueCents, 12000);
  assert.equal(campB.netRevenueCents, 10000);
  assert.equal(campB.conversionRate, 0.5);
  assert.equal(campB.creatives.length, 2);
  assert.equal(campB.creatives[0].content, "annuncio-testo-a");
  assert.equal(campB.creatives[0].orders, 1);

  // Campaign A (0 sessions in period, 1 post-campaign delayed order!)
  const campA = summary.campaigns[1];
  assert.equal(campA.label, "black-friday-olio");
  assert.equal(campA.channel, "meta_ads");
  assert.equal(campA.sessions, 0);
  assert.equal(campA.orders, 1);
  assert.equal(campA.directOrders, 0);
  assert.equal(campA.delayedOrders, 1);
  assert.equal(campA.grossRevenueCents, 8500);
  assert(campA.avgDaysToPurchase !== null && campA.avgDaysToPurchase > 7 && campA.avgDaysToPurchase < 8);
});
