import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma";
import { analyticsVisitorCookie } from "@/lib/analytics/exclusion";
import { excludeCheckoutHistory } from "./checkoutAudience";
import { ACTIVE_EXCLUSION, REVOKED_EXCLUSION, analyticsEnvironment, exclusionId, internalBrowserVisitor, signInternalBrowser, trySignInternalBrowser } from "./internalTrafficCookie";
import { requestAnalyticsIdentity } from "./orderAnalytics";

export function exclusionVisitor(req: Request) {
  // Only the anonymous identity already held by this browser, never an ID in
  // the URL/body, an IP, a country or a device model.
  return analyticsVisitorCookie(req.headers.get("cookie") ?? "");
}

export function exclusionRequestAllowed(req: Request) {
  return req.headers.get("origin") === new URL(req.url).origin &&
    !["cross-site", "same-site"].includes(req.headers.get("sec-fetch-site") ?? "");
}

export async function excludeBrowserHistory(db: Pick<PrismaClient, "$transaction">, req: Request) {
  const visitorId = exclusionVisitor(req);
  if (!visitorId) return 0;
  const env = analyticsEnvironment(req.url);
  return db.$transaction(async (tx) => {
    await saveBrowserMarker(tx, env, visitorId);
    return (await classifyHistory(tx, env, { visitorId })).events;
  });
}

type HistoryIdentity = { visitorId?: string; sessionId?: string; cartId?: string };
type HistoryDb = Pick<PrismaClient, "analyticsEvent" | "orderEvent" | "order">;

async function saveBrowserMarker(db: Pick<PrismaClient, "analyticsEvent">, env: string, visitorId: string, label?: string) {
  const id = exclusionId(env, visitorId);
  const data = label ? { label } : undefined;
  return db.analyticsEvent.upsert({
    where: { id },
    create: { id, visitorId, sessionId: randomUUID(), type: ACTIVE_EXCLUSION, env, isInternal: true, data },
    update: label ? { type: ACTIVE_EXCLUSION, data } : {},
  });
}

async function classifyHistory(db: HistoryDb, env: string, identity: HistoryIdentity) {
  const exact = Object.entries(identity).filter(([, id]) => !!id).map(([key, id]) => ({ [key]: id }));
  if (!exact.length) return { events: 0, checkouts: 0 };
  const result = await db.analyticsEvent.updateMany({
    where: { env, isInternal: false, OR: exact }, data: { isInternal: true },
  });
  const checkouts = await excludeCheckoutHistory(db, identity, env);
  return { events: result.count, checkouts };
}

function defaultAdminLabel(req: Request) {
  const ua = req.headers.get("user-agent") ?? "";
  if (/ipad|tablet/i.test(ua)) return "Account admin · Tablet";
  if (/mobi|android|iphone/i.test(ua)) return "Account admin · Mobile";
  return "Account admin · Desktop";
}

async function ensureBrowserMarker(
  db: Pick<PrismaClient, "analyticsEvent">,
  env: string,
  visitorId: string,
  defaultLabel: string,
) {
  const id = exclusionId(env, visitorId);
  const existing = await db.analyticsEvent.findUnique({ where: { id }, select: { type: true, data: true } });
  if (existing) {
    if (existing.type === ACTIVE_EXCLUSION) return;
    const hasLabel = existing.data && typeof existing.data === "object" && !Array.isArray(existing.data)
      && typeof (existing.data as Record<string, unknown>).label === "string";
    await db.analyticsEvent.update({
      where: { id },
      data: { type: ACTIVE_EXCLUSION, isInternal: true, ...(hasLabel ? {} : { data: { label: defaultLabel } }) },
    });
    return;
  }
  await db.analyticsEvent.create({
    data: { id, visitorId, sessionId: randomUUID(), type: ACTIVE_EXCLUSION, env, isInternal: true, data: { label: defaultLabel } },
  });
}

export async function registerInternalBrowser(db: Pick<PrismaClient, "$transaction">, req: Request, label: string) {
  const { env, ...identity } = requestAnalyticsIdentity(req);
  const visitorId = internalBrowserVisitor(req) ?? identity.visitorId ?? randomUUID();
  const token = signInternalBrowser(env, visitorId);
  const counts = await db.$transaction(async (tx) => {
    await saveBrowserMarker(tx, env, visitorId, label);
    if (identity.visitorId && identity.visitorId !== visitorId) {
      await saveBrowserMarker(tx, env, identity.visitorId, label);
    }
    return classifyHistory(tx, env, identity);
  });
  return { ...counts, token };
}

export async function ensureAdminBrowserInternal(
  db: Pick<PrismaClient, "$transaction">,
  req: Request,
  options: { respectRevocation?: boolean } = {},
) {
  const { env, ...identity } = requestAnalyticsIdentity(req);
  const signedVisitor = internalBrowserVisitor(req);
  const visitorId = signedVisitor ?? identity.visitorId ?? randomUUID();
  const label = defaultAdminLabel(req);
  const candidateIds = [...new Set([signedVisitor, identity.visitorId].filter((id): id is string => Boolean(id)))];

  const result = await db.$transaction(async (tx) => {
    if (options.respectRevocation && candidateIds.length > 0) {
      const revoked = await tx.analyticsEvent.findFirst({
        where: { id: { in: candidateIds.map((id) => exclusionId(env, id)) }, type: REVOKED_EXCLUSION },
        select: { id: true },
      });
      if (revoked) return { events: 0, checkouts: 0, skipped: true };
    }
    await ensureBrowserMarker(tx, env, visitorId, label);
    if (identity.visitorId && identity.visitorId !== visitorId) {
      await ensureBrowserMarker(tx, env, identity.visitorId, label);
    }
    const counts = await classifyHistory(tx, env, identity);
    return { ...counts, skipped: false };
  });

  const token = result.skipped ? null : trySignInternalBrowser(env, visitorId);
  return { ...result, token };
}

export function classifyInternalHistory(db: Pick<PrismaClient, "$transaction">, req: Request, identity: HistoryIdentity) {
  return db.$transaction((tx) => classifyHistory(tx, analyticsEnvironment(req.url), identity));
}

export async function revokeInternalBrowser(db: Pick<PrismaClient, "analyticsEvent">, req: Request, visitorId: string) {
  const env = analyticsEnvironment(req.url);
  await db.analyticsEvent.updateMany({
    where: { id: exclusionId(env, visitorId), type: ACTIVE_EXCLUSION },
    data: { type: REVOKED_EXCLUSION },
  });
}

export async function listInternalBrowsers(db: Pick<PrismaClient, "analyticsEvent">, req: Request) {
  const rows = await db.analyticsEvent.findMany({
    where: { env: analyticsEnvironment(req.url), type: ACTIVE_EXCLUSION },
    select: { visitorId: true, createdAt: true, data: true },
    orderBy: { createdAt: "desc" },
  });
  const signedVisitor = internalBrowserVisitor(req) ?? exclusionVisitor(req);
  return rows.map(({ visitorId, createdAt, data }) => {
    const label = data && typeof data === "object" && !Array.isArray(data) && typeof data.label === "string" ? data.label : null;
    return { visitorId, createdAt, current: signedVisitor === visitorId, managed: label !== null, label: label ?? "Esclusione precedente" };
  });
}

const LOGIN_PATH_WHERE = [
  { path: "/login" },
  { path: "/login/" },
  { path: { endsWith: "/login" } },
  { path: { endsWith: "/login/" } },
];

export type CommercialActivityCandidate = {
  visitorId: string;
  device: string;
  countries: string[];
  lastSeen: string;
  eventsCount: number;
  addToCartCount: number;
  checkoutCount: number;
  products: string[];
  visitedLogin: boolean;
  hasPaidOrder: boolean;
};

export async function listCommercialActivityCandidates(
  db: Pick<PrismaClient, "analyticsEvent">,
  req: Request,
  now = new Date(),
): Promise<CommercialActivityCandidate[]> {
  const env = analyticsEnvironment(req.url);
  const since = new Date(now.getTime() - 30 * 86_400_000);

  const [loginRows, recentCartRows] = await Promise.all([
    db.analyticsEvent.findMany({
      where: { env, isInternal: false, OR: LOGIN_PATH_WHERE },
      select: { visitorId: true },
      distinct: ["visitorId"],
    }),
    db.analyticsEvent.findMany({
      where: {
        env,
        isInternal: false,
        createdAt: { gte: since },
        type: { in: ["add_to_cart", "begin_checkout", "checkout_click"] },
      },
      select: { visitorId: true },
      distinct: ["visitorId"],
    }),
  ]);

  const loginVisitors = new Set(loginRows.map((row) => row.visitorId).filter(Boolean));
  const candidateIds = [...new Set([...loginVisitors, ...recentCartRows.map((row) => row.visitorId).filter(Boolean)])];
  if (!candidateIds.length) return [];

  const events = await db.analyticsEvent.findMany({
    where: { env, isInternal: false, visitorId: { in: candidateIds } },
    select: { createdAt: true, type: true, visitorId: true, device: true, productKey: true, data: true },
    orderBy: { createdAt: "desc" },
  });

  const grouped = new Map<string, {
    device: string;
    countries: Set<string>;
    lastSeen: Date;
    eventsCount: number;
    addToCartCount: number;
    checkoutCount: number;
    products: Set<string>;
    hasPaidOrder: boolean;
  }>();

  for (const event of events) {
    const entry = grouped.get(event.visitorId) ?? {
      device: event.device || "unknown",
      countries: new Set<string>(),
      lastSeen: event.createdAt,
      eventsCount: 0,
      addToCartCount: 0,
      checkoutCount: 0,
      products: new Set<string>(),
      hasPaidOrder: false,
    };
    entry.eventsCount++;
    if (event.createdAt > entry.lastSeen) {
      entry.lastSeen = event.createdAt;
      if (event.device) entry.device = event.device;
    }
    if (event.type === "add_to_cart") {
      entry.addToCartCount++;
      if (event.productKey) entry.products.add(event.productKey);
    }
    if (event.type === "begin_checkout") entry.checkoutCount++;
    if (event.type === "purchase") entry.hasPaidOrder = true;
    const country = (event.data as { meta?: { countryCode?: string } } | null)?.meta?.countryCode;
    if (country && country !== "ND") entry.countries.add(country);
    grouped.set(event.visitorId, entry);
  }

  return [...grouped.entries()]
    .map(([visitorId, info]) => ({
      visitorId,
      device: info.device,
      countries: [...info.countries],
      lastSeen: info.lastSeen.toISOString(),
      eventsCount: info.eventsCount,
      addToCartCount: info.addToCartCount,
      checkoutCount: info.checkoutCount,
      products: [...info.products],
      visitedLogin: loginVisitors.has(visitorId),
      hasPaidOrder: info.hasPaidOrder,
    }))
    .sort((a, b) => Number(b.visitedLogin) - Number(a.visitedLogin) || b.lastSeen.localeCompare(a.lastSeen))
    .slice(0, 25);
}

export async function excludeVisitorAndHistory(
  db: Pick<PrismaClient, "$transaction">,
  req: Request,
  visitorId: string,
  label = "Escluso dallo storico",
) {
  const env = analyticsEnvironment(req.url);
  return db.$transaction(async (tx) => {
    await ensureBrowserMarker(tx, env, visitorId, label);
    return classifyHistory(tx, env, { visitorId });
  });
}

export async function excludeAdminLoginVisitors(
  db: Pick<PrismaClient, "$transaction" | "analyticsEvent">,
  req: Request,
) {
  const env = analyticsEnvironment(req.url);
  const loginRows = await db.analyticsEvent.findMany({
    where: { env, isInternal: false, OR: LOGIN_PATH_WHERE },
    select: { visitorId: true },
    distinct: ["visitorId"],
  });
  const visitorIds = loginRows.map((row) => row.visitorId).filter(Boolean);
  if (!visitorIds.length) return { browsers: 0, events: 0, checkouts: 0 };

  return db.$transaction(async (tx) => {
    let events = 0;
    let checkouts = 0;
    for (const visitorId of visitorIds) {
      await ensureBrowserMarker(tx, env, visitorId, "Account admin · Storico /login");
      const counts = await classifyHistory(tx, env, { visitorId });
      events += counts.events;
      checkouts += counts.checkouts;
    }
    return { browsers: visitorIds.length, events, checkouts };
  });
}
