import type { Prisma, PrismaClient } from "@/generated/prisma";
import { analyticsVisitorCookie, hasAnalyticsExclusion } from "@/lib/analytics/exclusion";
import type { TrafficScope } from "@/lib/analytics/traffic";
import { ACTIVE_EXCLUSION, adminSessionTokenHash, analyticsEnvironment, exclusionId, internalBrowserVisitor } from "./internalTrafficCookie";

export const CHECKOUT_INTERNAL = "CHECKOUT_INTERNAL_BROWSER";
export const CHECKOUT_EXTERNAL = "CHECKOUT_CUSTOMER_BROWSER";
const CHECKOUT_RECLASSIFIED = "CHECKOUT_CUSTOMER_BROWSER_RECLASSIFIED";
export const CHECKOUT_AUDIENCE_TYPES = [CHECKOUT_INTERNAL, CHECKOUT_EXTERNAL];
type AudienceIdentity = { visitorId: string; sessionId: string; env: string; cartId?: string };
type HistoricalIdentity = { visitorId?: string; sessionId?: string; cartId?: string };

export function checkoutAudienceEvent(internal: boolean, analytics?: AudienceIdentity | null) {
  return {
    type: internal ? CHECKOUT_INTERNAL : CHECKOUT_EXTERNAL,
    metaJson: analytics ? JSON.stringify(analytics) : null,
  };
}

// This affects the unpaid-checkout funnel only, never fulfillment or actual sales.
// An external browser reaching the same shared quote restores its commercial use.
export const COMMERCIAL_CHECKOUT_FILTER: Prisma.OrderWhereInput = {
  OR: [
    { paidAt: { not: null } },
    { events: { none: { type: CHECKOUT_INTERNAL } } },
    { events: { some: { type: CHECKOUT_EXTERNAL } } },
  ],
};

export function checkoutAudienceWhere(scope: TrafficScope): Prisma.OrderWhereInput {
  if (scope === "all") return {};
  if (scope === "internal") return { NOT: COMMERCIAL_CHECKOUT_FILTER };
  return COMMERCIAL_CHECKOUT_FILTER;
}

export function excludedCheckout(order: { paidAt: Date | null; events?: { type?: string }[]; internal?: boolean }) {
  return order.paidAt === null && Boolean(order.internal || internalCheckout(order));
}

export function internalCheckout(order: { events?: { type?: string }[] }) {
  return !!order.events?.some((event) => event.type === CHECKOUT_INTERNAL) &&
    !order.events.some((event) => event.type === CHECKOUT_EXTERNAL);
}

export function checkoutMatchesScope(order: { events?: { type?: string }[]; internal?: boolean }, scope: TrafficScope) {
  return scope === "all" || (order.internal || internalCheckout(order)) === (scope === "internal");
}

export async function requestCheckoutExcluded(
  db: Pick<PrismaClient, "analyticsEvent"> & Partial<Pick<PrismaClient, "adminSession">>,
  req: Request,
) {
  const cookies = req.headers.get("cookie") ?? "";
  if (hasAnalyticsExclusion(cookies) || cookies.split(/;\s*/).includes("internal=1")) return true;
  const adminTokenHash = adminSessionTokenHash(req);
  if (adminTokenHash && db.adminSession) {
    const activeAdmin = await db.adminSession.findFirst({
      where: { tokenHash: adminTokenHash, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    if (activeAdmin) return true;
  }
  const signedVisitor = internalBrowserVisitor(req);
  const visitorId = analyticsVisitorCookie(cookies);
  const env = analyticsEnvironment(req.url);
  for (const id of new Set([signedVisitor, visitorId])) {
    if (id && await db.analyticsEvent.findUnique({
      where: { id: exclusionId(env, id), type: ACTIVE_EXCLUSION, isInternal: true },
      select: { id: true },
    })) return true;
  }
  return false;
}

export async function recordCheckoutAudience(db: Pick<PrismaClient, "orderEvent">, orderId: string, internal: boolean,
  analytics?: AudienceIdentity | null) {
  const event = checkoutAudienceEvent(internal, analytics);
  const identity = internal ? "" : `-${analytics ? `${analytics.env}-${analytics.visitorId}-${analytics.sessionId}` : "unattributed"}`;
  const id = `${event.type}-${orderId}${identity}`;
  if (!internal && analytics) {
    await db.orderEvent.updateMany({
      where: { id, type: CHECKOUT_RECLASSIFIED }, data: { type: CHECKOUT_EXTERNAL, metaJson: event.metaJson },
    });
  }
  await db.orderEvent.createMany({ data: [
    { id, orderId, ...event },
    ...(!internal && analytics ? [{ id: `ana-context-${orderId}-${analytics.env}-${analytics.visitorId}`,
      orderId, type: "ANALYTICS_CONTEXT", metaJson: JSON.stringify(analytics) }] : []),
  ], skipDuplicates: true });
}

// Restore only identities actually observed for this browser, never all uses of
// a quote, all iPhones, an IP address or a customer's email.
export async function excludeCheckoutHistory(
  db: Pick<PrismaClient, "analyticsEvent" | "orderEvent" | "order">, identity: HistoricalIdentity, env: string,
) {
  const ids = Object.entries(identity).filter((entry): entry is [keyof HistoricalIdentity, string] => !!entry[1]);
  if (!ids.length) return 0;
  const [analytics, contexts] = await Promise.all([
    db.analyticsEvent.findMany({ where: { env, OR: ids.map(([key, id]) => ({ [key]: id })), orderId: { not: null } },
      select: { orderId: true }, distinct: ["orderId"] }),
    db.orderEvent.findMany({
      where: { type: { in: ["ANALYTICS_CONTEXT", CHECKOUT_EXTERNAL] }, OR: ids.map(([, id]) => ({ metaJson: { contains: id } })) },
      select: { id: true, type: true, orderId: true, metaJson: true },
    }),
  ]);
  const orderIds = new Set(analytics.flatMap((row) => row.orderId ? [row.orderId] : []));
  const externalRows: string[] = [];
  const legacyExternalIds = new Map<string, string>();
  for (const row of contexts) {
    try {
      const value = JSON.parse(row.metaJson ?? "null");
      if (value?.env !== env || !ids.some(([key, id]) => value[key] === id)) continue;
      orderIds.add(row.orderId);
      if (row.type === CHECKOUT_EXTERNAL) externalRows.push(row.id);
      // A legacy external marker stored only the visitor. For a storefront
      // order its context is unique, while a quote can be shared across sessions.
      if (value.visitorId && value.sessionId) legacyExternalIds.set(row.orderId, value.visitorId);
    } catch { /* Skip malformed legacy context. */ }
  }
  if (!orderIds.size) return 0;
  const existing = await db.order.findMany({ where: { id: { in: [...orderIds] } }, select: { id: true, quoteId: true } });
  const existingIds = existing.map((order) => order.id);
  if (!existingIds.length) return 0;
  await db.orderEvent.updateMany({
    where: {
      type: CHECKOUT_EXTERNAL,
      OR: [
        { id: { in: externalRows } },
        ...existing.flatMap(({ id, quoteId }) => {
          const visitorId = legacyExternalIds.get(id);
          return !quoteId && visitorId ? [{ orderId: id, metaJson: JSON.stringify({ visitorId, env }) }] : [];
        }),
      ],
    },
    data: { type: CHECKOUT_RECLASSIFIED },
  });
  await db.orderEvent.createMany({
    data: existingIds.map((orderId) => ({ id: `${CHECKOUT_INTERNAL}-${orderId}`, orderId, type: CHECKOUT_INTERNAL })),
    skipDuplicates: true,
  });
  return existingIds.length;
}
