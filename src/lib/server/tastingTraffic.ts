import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma";
import type { TrafficScope } from "@/lib/analytics/traffic";
import { requestCheckoutExcluded } from "./checkoutAudience";
import { requestAnalyticsIdentity } from "./orderAnalytics";
import { analyticsCookieValue } from "@/lib/analytics/exclusion";

const TASTING_ACTIVITY = "analytics_tasting_booking";
const VOUCHER_CHECKOUT_ACTIVITY = "analytics_voucher_checkout";

export function checkoutTrafficIdentity(req: Request, internal: boolean) {
  const identity = requestAnalyticsIdentity(req);
  const consent = analyticsCookieValue(req.headers.get("cookie") ?? "", "analytics_consent") !== "0";
  return {
    env: identity.env, isInternal: internal,
    visitorId: (consent && identity.visitorId) || undefined,
    sessionId: (consent && identity.sessionId) || undefined,
    cartId: consent ? identity.cartId : undefined,
  };
}

export async function tastingBookingTraffic(db: Pick<PrismaClient, "analyticsEvent">, req: Request) {
  const internal = await requestCheckoutExcluded(db, req);
  const identity = checkoutTrafficIdentity(req, internal);
  if (!internal && !identity.visitorId) return null;
  return {
    ...identity, type: TASTING_ACTIVITY,
    visitorId: identity.visitorId ?? randomUUID(), sessionId: identity.sessionId ?? randomUUID(),
  };
}

export async function recordVoucherCheckoutTraffic(
  db: Pick<PrismaClient, "analyticsEvent">, checkoutId: string, identity: ReturnType<typeof checkoutTrafficIdentity>, created: boolean,
) {
  const key = created ? "orig" : `reuse-${identity.visitorId ?? "anonymous"}-${identity.sessionId ?? "unknown"}`;
  const id = `ana-voucher-${checkoutId}-${key}`;
  if (!created && !identity.isInternal && identity.visitorId) {
    await db.analyticsEvent.updateMany({ where: { id, isInternal: true }, data: { isInternal: false } });
  }
  await db.analyticsEvent.createMany({
    data: [{
      ...identity, id, type: VOUCHER_CHECKOUT_ACTIVITY, orderId: checkoutId,
      visitorId: identity.visitorId ?? randomUUID(), sessionId: identity.sessionId ?? randomUUID(),
    }],
    skipDuplicates: true,
  });
}

export async function readInternalVoucherCheckouts(db: Partial<Pick<PrismaClient, "analyticsEvent">>, ids: string[]) {
  const markers = ids.length ? await db.analyticsEvent?.findMany({
    where: { type: VOUCHER_CHECKOUT_ACTIVITY, env: "prod", orderId: { in: ids } },
    select: { id: true, orderId: true, isInternal: true },
  }) ?? [] : [];
  const originals = new Set<string>();
  const commercial = new Set<string>();
  for (const marker of markers) {
    if (!marker.orderId) continue;
    if (marker.id === `ana-voucher-${marker.orderId}-orig`) originals.add(marker.orderId);
    if (!marker.isInternal) commercial.add(marker.orderId);
  }
  return new Set([...originals].filter((id) => !commercial.has(id)));
}

export async function readTastingBookingTraffic(
  db: Partial<Pick<PrismaClient, "analyticsEvent">>, start: Date, endExclusive: Date,
) {
  const markers = await db.analyticsEvent?.findMany({
    where: { type: TASTING_ACTIVITY, env: "prod", isInternal: true, createdAt: { gte: start, lt: endExclusive }, orderId: { not: null } },
    select: { orderId: true },
  }) ?? [];
  return markers.flatMap(({ orderId }) => orderId ? [orderId] : []);
}

export function tastingBookingTrafficWhere(ids: string[], traffic: TrafficScope): Prisma.TastingBookingWhereInput {
  if (traffic === "all") return {};
  return { id: traffic === "internal" ? { in: ids } : { notIn: ids } };
}
