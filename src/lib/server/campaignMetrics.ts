import {
  campaignDisplayKey,
  classifyCampaignChannel,
  hasTrackableCampaign,
  sanitizeCampaignAttribution,
  type CampaignAttribution,
  type CampaignChannel,
} from "@/lib/analytics/campaign";
import { isSitePage } from "@/lib/analytics/acquisition";
import type { TrafficScope } from "@/lib/analytics/traffic";
import { checkoutMatchesScope } from "./checkoutAudience";

export const CAMPAIGN_POST_CLICK_WINDOW_DAYS = 30;
const POST_CLICK_WINDOW_MS = CAMPAIGN_POST_CLICK_WINDOW_DAYS * 86_400_000;

export type CampaignEventInput = {
  type: string;
  createdAt: Date;
  visitorId: string;
  sessionId: string;
  orderId: string | null;
  path: string | null;
  data: unknown;
};

export type CampaignOrderInput = {
  id: string;
  totalCents?: number;
  refundCents?: number | null;
  paidAt: Date | null;
  isTest: boolean;
  channel?: "storefront" | "quote" | "voucher" | "tasting";
  internal?: boolean;
  events: { metaJson: string | null; type?: string }[];
};

export type CampaignCreativeRow = {
  content: string;
  sessions: number;
  addToCartSessions: number;
  orders: number;
  grossRevenueCents: number;
};

export type CampaignLandingRow = {
  path: string;
  sessions: number;
  orders: number;
};

export type CampaignSummaryRow = {
  key: string;
  label: string;
  channel: CampaignChannel;
  channelLabel: string;
  isPaid: boolean;
  source: string;
  medium: string;
  sessions: number;
  visitors: number;
  productViewSessions: number;
  addToCartSessions: number;
  checkoutSessions: number;
  contactSessions: number;
  orders: number;
  directOrders: number;
  delayedOrders: number;
  grossRevenueCents: number;
  netRevenueCents: number;
  aovCents: number | null;
  addToCartRate: number | null;
  checkoutRate: number | null;
  conversionRate: number | null;
  avgDaysToPurchase: number | null;
  creatives: CampaignCreativeRow[];
  landingPages: CampaignLandingRow[];
};

export type CampaignMetricsSummary = {
  attributionWindowDays: number;
  totals: {
    campaignCount: number;
    sessions: number;
    paidSessions: number;
    visitors: number;
    productViewSessions: number;
    addToCartSessions: number;
    checkoutSessions: number;
    contactSessions: number;
    orders: number;
    directOrders: number;
    delayedOrders: number;
    grossRevenueCents: number;
    netRevenueCents: number;
    aovCents: number | null;
    addToCartRate: number | null;
    conversionRate: number | null;
  };
  shareOfPeriod: {
    totalSiteSessions: number;
    campaignSessionShare: number | null;
    totalPaidOrders: number;
    campaignOrderShare: number | null;
    totalGrossRevenueCents: number;
    campaignRevenueShare: number | null;
  };
  campaigns: CampaignSummaryRow[];
  trackingReadiness: {
    utmInternalReady: true;
    ga4Configured: boolean;
    googleAdsConfigured: boolean;
    googleAdsPurchaseConfigured: boolean;
    metaPixelConfigured: boolean;
  };
};

function extractCampaign(data: unknown): CampaignAttribution | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const raw = (data as { campaign?: unknown }).campaign;
  const parsed = sanitizeCampaignAttribution(raw);
  return hasTrackableCampaign(parsed) ? parsed : null;
}

function orderContext(order: CampaignOrderInput, includeInternal: boolean): { visitorId: string; sessionId: string } | null {
  for (const event of order.events) {
    if (event.type && event.type !== "ANALYTICS_CONTEXT") continue;
    try {
      const value = JSON.parse(event.metaJson ?? "null");
      if (typeof value?.visitorId === "string" && typeof value.sessionId === "string" && (includeInternal || value.env === "prod")) {
        return { visitorId: value.visitorId, sessionId: value.sessionId };
      }
    } catch { /* Historical orders may lack valid context. */ }
  }
  return null;
}

type MutableCreative = {
  sessions: Set<string>;
  addToCartSessions: Set<string>;
  orders: number;
  grossRevenueCents: number;
};

type MutableLanding = {
  sessions: Set<string>;
  orders: number;
};

type MutableCampaign = {
  key: string;
  label: string;
  channel: CampaignChannel;
  channelLabel: string;
  isPaid: boolean;
  source: string;
  medium: string;
  sessions: Set<string>;
  visitors: Set<string>;
  productViewSessions: Set<string>;
  addToCartSessions: Set<string>;
  checkoutSessions: Set<string>;
  contactSessions: Set<string>;
  orders: number;
  directOrders: number;
  delayedOrders: number;
  grossRevenueCents: number;
  netRevenueCents: number;
  daysToPurchase: number[];
  creatives: Map<string, MutableCreative>;
  landingPages: Map<string, MutableLanding>;
};

export function readAdTrackingReadiness() {
  const ga4Configured = Boolean(process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID?.trim());
  const googleAdsConfigured = Boolean(process.env.NEXT_PUBLIC_GOOGLE_ADS_ID?.trim());
  const googleAdsPurchaseConfigured = Boolean(googleAdsConfigured && process.env.NEXT_PUBLIC_GOOGLE_ADS_PURCHASE_LABEL?.trim());
  const metaPixelConfigured = Boolean(process.env.NEXT_PUBLIC_META_PIXEL_ID?.trim());
  return {
    utmInternalReady: true as const,
    ga4Configured,
    googleAdsConfigured,
    googleAdsPurchaseConfigured,
    metaPixelConfigured,
  };
}

export function summarizeCampaignMetrics(input: {
  orders: CampaignOrderInput[];
  events: CampaignEventInput[];
  history: CampaignEventInput[];
  start: Date;
  endExclusive: Date;
  includeInternal: boolean;
  traffic: TrafficScope;
}): CampaignMetricsSummary {
  const { orders, events, history, start, endExclusive, includeInternal, traffic } = input;
  const inRange = (d: Date) => d >= start && d < endExclusive;

  const siteSessionsInPeriod = new Set<string>();
  const sessionCampaign = new Map<string, { createdAt: Date; campaign: CampaignAttribution }>();
  const sessionProductViews = new Set<string>();
  const sessionAddToCart = new Set<string>();
  const sessionCheckout = new Set<string>();
  const sessionContact = new Set<string>();
  const visitorTouches = new Map<string, { createdAt: Date; sessionId: string; campaign: CampaignAttribution }[]>();

  // Scan history + current events for visitor campaign touches (enables post-campaign 30d attribution).
  for (const ev of [...history, ...events]) {
    if (ev.createdAt >= endExclusive) continue;
    const campaign = extractCampaign(ev.data);
    if (ev.visitorId && campaign) {
      const list = visitorTouches.get(ev.visitorId) ?? [];
      list.push({ createdAt: ev.createdAt, sessionId: ev.sessionId, campaign });
      visitorTouches.set(ev.visitorId, list);
    }
    if (!inRange(ev.createdAt) || !ev.sessionId) continue;

    if (ev.type === "page_view" && isSitePage(ev.path)) {
      siteSessionsInPeriod.add(ev.sessionId);
    }
    if (ev.type === "product_view") sessionProductViews.add(ev.sessionId);
    if (ev.type === "add_to_cart") sessionAddToCart.add(ev.sessionId);
    if (ev.type === "begin_checkout" || ev.type === "checkout_click") sessionCheckout.add(ev.sessionId);
    if (ev.type === "contact_click") sessionContact.add(ev.sessionId);

    if (campaign) {
      const existing = sessionCampaign.get(ev.sessionId);
      if (!existing || ev.createdAt < existing.createdAt) {
        sessionCampaign.set(ev.sessionId, { createdAt: ev.createdAt, campaign });
      }
    }
  }

  for (const touches of visitorTouches.values()) {
    touches.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  const buckets = new Map<string, MutableCampaign>();
  const ensureBucket = (campaign: CampaignAttribution): MutableCampaign => {
    const { key, label, source, medium } = campaignDisplayKey(campaign);
    let bucket = buckets.get(key);
    if (!bucket) {
      const { channel, channelLabel, isPaid } = classifyCampaignChannel(campaign);
      bucket = {
        key,
        label,
        channel,
        channelLabel,
        isPaid,
        source,
        medium,
        sessions: new Set(),
        visitors: new Set(),
        productViewSessions: new Set(),
        addToCartSessions: new Set(),
        checkoutSessions: new Set(),
        contactSessions: new Set(),
        orders: 0,
        directOrders: 0,
        delayedOrders: 0,
        grossRevenueCents: 0,
        netRevenueCents: 0,
        daysToPurchase: [],
        creatives: new Map(),
        landingPages: new Map(),
      };
      buckets.set(key, bucket);
    }
    return bucket;
  };

  const sessionVisitor = new Map<string, string>();
  for (const ev of events) {
    if (inRange(ev.createdAt) && ev.sessionId && ev.visitorId && !sessionVisitor.has(ev.sessionId)) {
      sessionVisitor.set(ev.sessionId, ev.visitorId);
    }
  }

  const allCampaignSessions = new Set<string>();
  const allPaidSessions = new Set<string>();
  const allCampaignVisitors = new Set<string>();

  for (const [sessionId, entry] of sessionCampaign) {
    if (!siteSessionsInPeriod.has(sessionId)) continue;
    const bucket = ensureBucket(entry.campaign);
    bucket.sessions.add(sessionId);
    allCampaignSessions.add(sessionId);
    if (bucket.isPaid) allPaidSessions.add(sessionId);

    const visitorId = sessionVisitor.get(sessionId);
    if (visitorId) {
      bucket.visitors.add(visitorId);
      allCampaignVisitors.add(visitorId);
    }
    if (sessionProductViews.has(sessionId)) bucket.productViewSessions.add(sessionId);
    if (sessionAddToCart.has(sessionId)) bucket.addToCartSessions.add(sessionId);
    if (sessionCheckout.has(sessionId)) bucket.checkoutSessions.add(sessionId);
    if (sessionContact.has(sessionId)) bucket.contactSessions.add(sessionId);

    if (entry.campaign.utmContent) {
      const creative = bucket.creatives.get(entry.campaign.utmContent) ?? {
        sessions: new Set(),
        addToCartSessions: new Set(),
        orders: 0,
        grossRevenueCents: 0,
      };
      creative.sessions.add(sessionId);
      if (sessionAddToCart.has(sessionId)) creative.addToCartSessions.add(sessionId);
      bucket.creatives.set(entry.campaign.utmContent, creative);
    }

    if (entry.campaign.landingPath) {
      const landing = bucket.landingPages.get(entry.campaign.landingPath) ?? { sessions: new Set(), orders: 0 };
      landing.sessions.add(sessionId);
      bucket.landingPages.set(entry.campaign.landingPath, landing);
    }
  }

  const uniqueOrders = [...new Map(orders.filter((o) => !o.isTest).map((o) => [o.id, o])).values()];
  const paidOrders = uniqueOrders.filter((o) => o.paidAt && inRange(o.paidAt));
  const legacyPurchaseLinks = new Map(events.filter((e) => e.type === "purchase" && e.orderId).map((e) => [e.orderId!, e]));

  let totalGrossRevenueCents = 0;
  let attributedOrders = 0;
  let attributedDirectOrders = 0;
  let attributedDelayedOrders = 0;
  let attributedGrossRevenueCents = 0;
  let attributedNetRevenueCents = 0;

  for (const order of paidOrders) {
    const grossCents = Math.max(0, order.totalCents ?? 0);
    const refundCents = Math.max(0, order.refundCents ?? 0);
    const netCents = Math.max(0, grossCents - refundCents);
    totalGrossRevenueCents += grossCents;

    if (!checkoutMatchesScope(order, traffic)) continue;

    const saved = orderContext(order, includeInternal);
    const legacy = legacyPurchaseLinks.get(order.id);
    const sessionId = saved?.sessionId;
    const visitorId = saved?.visitorId ?? legacy?.visitorId;

    let matchedCampaign: CampaignAttribution | null = null;
    let isDelayed = false;
    let daysDelta: number | null = null;

    if (sessionId && sessionCampaign.has(sessionId)) {
      const entry = sessionCampaign.get(sessionId)!;
      matchedCampaign = entry.campaign;
      isDelayed = false;
      daysDelta = Math.max(0, (order.paidAt!.getTime() - entry.createdAt.getTime()) / 86_400_000);
    } else if (visitorId) {
      const touches = visitorTouches.get(visitorId) ?? [];
      const paidMs = order.paidAt!.getTime();
      // Last-click within 30-day attribution window prior to payment.
      let lastTouch: { createdAt: Date; sessionId: string; campaign: CampaignAttribution } | null = null;
      for (const touch of touches) {
        const touchMs = touch.createdAt.getTime();
        if (touchMs <= paidMs && paidMs - touchMs <= POST_CLICK_WINDOW_MS) {
          lastTouch = touch;
        }
      }
      if (lastTouch) {
        matchedCampaign = lastTouch.campaign;
        isDelayed = lastTouch.sessionId !== sessionId;
        daysDelta = Math.max(0, (paidMs - lastTouch.createdAt.getTime()) / 86_400_000);
      }
    }

    if (!matchedCampaign) continue;

    const bucket = ensureBucket(matchedCampaign);
    bucket.orders += 1;
    if (isDelayed) {
      bucket.delayedOrders += 1;
      attributedDelayedOrders += 1;
    } else {
      bucket.directOrders += 1;
      attributedDirectOrders += 1;
    }
    bucket.grossRevenueCents += grossCents;
    bucket.netRevenueCents += netCents;
    if (daysDelta !== null) bucket.daysToPurchase.push(daysDelta);

    if (matchedCampaign.utmContent) {
      const creative = bucket.creatives.get(matchedCampaign.utmContent) ?? {
        sessions: new Set(),
        addToCartSessions: new Set(),
        orders: 0,
        grossRevenueCents: 0,
      };
      creative.orders += 1;
      creative.grossRevenueCents += grossCents;
      bucket.creatives.set(matchedCampaign.utmContent, creative);
    }

    if (matchedCampaign.landingPath) {
      const landing = bucket.landingPages.get(matchedCampaign.landingPath) ?? { sessions: new Set(), orders: 0 };
      landing.orders += 1;
      bucket.landingPages.set(matchedCampaign.landingPath, landing);
    }

    attributedOrders += 1;
    attributedGrossRevenueCents += grossCents;
    attributedNetRevenueCents += netCents;
  }

  const campaigns: CampaignSummaryRow[] = [...buckets.values()]
    .map((b) => {
      const sessions = b.sessions.size;
      const addToCartSessions = b.addToCartSessions.size;
      const checkoutSessions = b.checkoutSessions.size;
      const avgDaysToPurchase = b.daysToPurchase.length
        ? b.daysToPurchase.reduce((sum, d) => sum + d, 0) / b.daysToPurchase.length
        : null;
      return {
        key: b.key,
        label: b.label,
        channel: b.channel,
        channelLabel: b.channelLabel,
        isPaid: b.isPaid,
        source: b.source,
        medium: b.medium,
        sessions,
        visitors: b.visitors.size,
        productViewSessions: b.productViewSessions.size,
        addToCartSessions,
        checkoutSessions,
        contactSessions: b.contactSessions.size,
        orders: b.orders,
        directOrders: b.directOrders,
        delayedOrders: b.delayedOrders,
        grossRevenueCents: b.grossRevenueCents,
        netRevenueCents: b.netRevenueCents,
        aovCents: b.orders > 0 ? Math.round(b.grossRevenueCents / b.orders) : null,
        addToCartRate: sessions > 0 ? addToCartSessions / sessions : null,
        checkoutRate: sessions > 0 ? checkoutSessions / sessions : null,
        conversionRate: sessions > 0 ? b.orders / sessions : null,
        avgDaysToPurchase,
        creatives: [...b.creatives.entries()]
          .map(([content, c]) => ({
            content,
            sessions: c.sessions.size,
            addToCartSessions: c.addToCartSessions.size,
            orders: c.orders,
            grossRevenueCents: c.grossRevenueCents,
          }))
          .sort((a, bRow) => bRow.grossRevenueCents - a.grossRevenueCents || bRow.orders - a.orders || bRow.sessions - a.sessions),
        landingPages: [...b.landingPages.entries()]
          .map(([path, l]) => ({ path, sessions: l.sessions.size, orders: l.orders }))
          .sort((a, bRow) => bRow.orders - a.orders || bRow.sessions - a.sessions),
      };
    })
    .sort((a, b) => b.grossRevenueCents - a.grossRevenueCents || b.orders - a.orders || b.sessions - a.sessions);

  const totalCampaignSessions = allCampaignSessions.size;
  const totalProductViewSessions = [...allCampaignSessions].filter((id) => sessionProductViews.has(id)).length;
  const totalAddToCartSessions = [...allCampaignSessions].filter((id) => sessionAddToCart.has(id)).length;
  const totalCheckoutSessions = [...allCampaignSessions].filter((id) => sessionCheckout.has(id)).length;
  const totalContactSessions = [...allCampaignSessions].filter((id) => sessionContact.has(id)).length;

  return {
    attributionWindowDays: CAMPAIGN_POST_CLICK_WINDOW_DAYS,
    totals: {
      campaignCount: campaigns.length,
      sessions: totalCampaignSessions,
      paidSessions: allPaidSessions.size,
      visitors: allCampaignVisitors.size,
      productViewSessions: totalProductViewSessions,
      addToCartSessions: totalAddToCartSessions,
      checkoutSessions: totalCheckoutSessions,
      contactSessions: totalContactSessions,
      orders: attributedOrders,
      directOrders: attributedDirectOrders,
      delayedOrders: attributedDelayedOrders,
      grossRevenueCents: attributedGrossRevenueCents,
      netRevenueCents: attributedNetRevenueCents,
      aovCents: attributedOrders > 0 ? Math.round(attributedGrossRevenueCents / attributedOrders) : null,
      addToCartRate: totalCampaignSessions > 0 ? totalAddToCartSessions / totalCampaignSessions : null,
      conversionRate: totalCampaignSessions > 0 ? attributedOrders / totalCampaignSessions : null,
    },
    shareOfPeriod: {
      totalSiteSessions: siteSessionsInPeriod.size,
      campaignSessionShare: siteSessionsInPeriod.size > 0 ? totalCampaignSessions / siteSessionsInPeriod.size : null,
      totalPaidOrders: paidOrders.length,
      campaignOrderShare: paidOrders.length > 0 ? attributedOrders / paidOrders.length : null,
      totalGrossRevenueCents,
      campaignRevenueShare: totalGrossRevenueCents > 0 ? attributedGrossRevenueCents / totalGrossRevenueCents : null,
    },
    campaigns,
    trackingReadiness: readAdTrackingReadiness(),
  };
}
