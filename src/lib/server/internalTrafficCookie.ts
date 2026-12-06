import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { analyticsCookieDomain, analyticsCookieValue, validAnalyticsId } from "@/lib/analytics/exclusion";

export const INTERNAL_BROWSER_COOKIE = "dp_internal_browser";
export const ACTIVE_EXCLUSION = "analytics_excluded";
export const REVOKED_EXCLUSION = "analytics_exclusion_revoked";

export function analyticsEnvironment(url: string) {
  return analyticsCookieDomain(new URL(url).hostname) ? "prod" : "dev";
}

export function exclusionId(env: string, visitorId: string) {
  return `ana-excluded-${env}-${visitorId}`;
}

export function adminSessionTokenHash(req: Request): string | null {
  const cookieHeader = req.headers.get("cookie") ?? "";
  for (const part of cookieHeader.split(/;\s*/g)) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() !== "admin_session") continue;
    try {
      const raw = decodeURIComponent(part.slice(idx + 1)).trim();
      if (!raw || raw.length < 16 || raw.length > 512) return null;
      return createHash("sha256").update(raw, "utf8").digest("hex");
    } catch {
      return null;
    }
  }
  return null;
}

export function internalBrowserCookieOptions(req: Request, maxAge: number) {
  const { hostname, protocol } = new URL(req.url);
  return { domain: analyticsCookieDomain(hostname), path: "/", sameSite: "lax" as const, secure: protocol === "https:", maxAge };
}

function sign(value: string, secret: string) {
  return createHmac("sha256", secret).update(`analytics-internal-v1:${value}`).digest("base64url");
}

function signingSecret() {
  return process.env.ANALYTICS_INTERNAL_SECRET || process.env.ADMIN_SESSION_SECRET;
}

export function signInternalBrowser(env: string, visitorId: string, secret = signingSecret()) {
  if (!secret) throw new Error("Analytics internal browser secret is missing");
  const value = `${env}.${visitorId}`;
  return `${value}.${sign(value, secret)}`;
}

export function trySignInternalBrowser(env: string, visitorId: string, secret = signingSecret()) {
  return secret ? signInternalBrowser(env, visitorId, secret) : null;
}

export function internalBrowserVisitor(req: Request, secret = signingSecret()) {
  const cookie = analyticsCookieValue(req.headers.get("cookie") ?? "", INTERNAL_BROWSER_COOKIE);
  if (!cookie || !secret) return null;
  const [env, visitorId, signature, extra] = cookie.split(".");
  if (extra !== undefined || env !== analyticsEnvironment(req.url) || !validAnalyticsId(visitorId)
    || !signature || !/^[A-Za-z0-9_-]{43}$/.test(signature)) return null;
  const expected = sign(`${env}.${visitorId}`, secret);
  return timingSafeEqual(Buffer.from(expected), Buffer.from(signature)) ? visitorId : null;
}
