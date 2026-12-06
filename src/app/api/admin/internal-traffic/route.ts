import { NextResponse } from "next/server";
import { z } from "zod";
import { ANALYTICS_EXCLUSION_COOKIE, ANALYTICS_EXCLUSION_MAX_AGE, validAnalyticsId } from "@/lib/analytics/exclusion";
import { requireAdminApi } from "@/lib/server/adminAuth";
import {
  classifyInternalHistory,
  ensureAdminBrowserInternal,
  excludeAdminLoginVisitors,
  excludeVisitorAndHistory,
  listCommercialActivityCandidates,
  listInternalBrowsers,
  registerInternalBrowser,
  revokeInternalBrowser,
} from "@/lib/server/analyticsExclusion";
import { enforceBodyLimit } from "@/lib/server/bodyLimit";
import { INTERNAL_BROWSER_COOKIE, internalBrowserCookieOptions, internalBrowserVisitor } from "@/lib/server/internalTrafficCookie";
import { prisma } from "@/lib/server/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };
const identity = z.string().trim().refine(validAnalyticsId);
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("register"), label: z.string().trim().min(1).max(60) }),
  z.object({ action: z.literal("sync") }),
  z.object({ action: z.literal("revoke"), visitorId: identity }),
  z.object({ action: z.literal("exclude_visitor"), visitorId: identity, label: z.string().trim().min(1).max(60).optional() }),
  z.object({ action: z.literal("exclude_admin_logins") }),
  z.object({ action: z.literal("history"), key: z.enum(["visitorId", "sessionId", "cartId"]), id: identity }),
]);

export async function GET(req: Request) {
  const guard = await requireAdminApi(req, { csrf: false });
  if (!guard.ok) return guard.response;
  const [browsers, candidates] = await Promise.all([
    listInternalBrowsers(prisma, req),
    listCommercialActivityCandidates(prisma, req),
  ]);
  return guard.attach(NextResponse.json({ browsers, candidates }, { headers }));
}

export async function POST(req: Request) {
  const guard = await requireAdminApi(req, { csrf: true });
  if (!guard.ok) return guard.response;
  try {
    enforceBodyLimit(req, 2048);
    const parsed = actionSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ ok: false }, { status: 400, headers });
    const action = parsed.data;
    if (action.action === "register") {
      const { token, ...counts } = await registerInternalBrowser(prisma, req, action.label);
      const response = NextResponse.json({ ok: true, ...counts }, { headers });
      response.cookies.set(INTERNAL_BROWSER_COOKIE, token, { ...internalBrowserCookieOptions(req, ANALYTICS_EXCLUSION_MAX_AGE), httpOnly: true });
      response.cookies.set(ANALYTICS_EXCLUSION_COOKIE, "", internalBrowserCookieOptions(req, 0));
      return guard.attach(response);
    }
    if (action.action === "sync") {
      const { token, ...result } = await ensureAdminBrowserInternal(prisma, req, { respectRevocation: true });
      const response = NextResponse.json({ ok: true, ...result }, { headers });
      if (token) {
        response.cookies.set(INTERNAL_BROWSER_COOKIE, token, { ...internalBrowserCookieOptions(req, ANALYTICS_EXCLUSION_MAX_AGE), httpOnly: true });
      }
      return guard.attach(response);
    }
    if (action.action === "exclude_visitor") {
      const result = await excludeVisitorAndHistory(prisma, req, action.visitorId, action.label);
      return guard.attach(NextResponse.json({ ok: true, ...result }, { headers }));
    }
    if (action.action === "exclude_admin_logins") {
      const result = await excludeAdminLoginVisitors(prisma, req);
      return guard.attach(NextResponse.json({ ok: true, ...result }, { headers }));
    }
    if (action.action === "history") {
      const result = await classifyInternalHistory(prisma, req, { [action.key]: action.id });
      return guard.attach(NextResponse.json({ ok: true, ...result }, { headers }));
    }
    const current = internalBrowserVisitor(req) === action.visitorId
      || (await listInternalBrowsers(prisma, req)).some((browser) => browser.current && browser.visitorId === action.visitorId);
    await revokeInternalBrowser(prisma, req, action.visitorId);
    const response = NextResponse.json({ ok: true, current }, { headers });
    if (current) {
      const options = internalBrowserCookieOptions(req, 0);
      response.cookies.set(INTERNAL_BROWSER_COOKIE, "", { ...options, httpOnly: true });
      response.cookies.set(ANALYTICS_EXCLUSION_COOKIE, "", options);
    }
    return guard.attach(response);
  } catch (error) {
    if ((error as { status?: number }).status === 413) return NextResponse.json({ ok: false }, { status: 413, headers });
    console.error("[ANALYTICS] Internal traffic action failed");
    return NextResponse.json({ ok: false }, { status: 503, headers });
  }
}
