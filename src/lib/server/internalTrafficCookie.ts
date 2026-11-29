import { createHmac, timingSafeEqual } from "node:crypto";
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

export function internalBrowserVisitor(req: Request, secret = signingSecret()) {
  const cookie = analyticsCookieValue(req.headers.get("cookie") ?? "", INTERNAL_BROWSER_COOKIE);
  if (!cookie || !secret) return null;
  const [env, visitorId, signature, extra] = cookie.split(".");
  if (extra !== undefined || env !== analyticsEnvironment(req.url) || !validAnalyticsId(visitorId)
    || !signature || !/^[A-Za-z0-9_-]{43}$/.test(signature)) return null;
  const expected = sign(`${env}.${visitorId}`, secret);
  return timingSafeEqual(Buffer.from(expected), Buffer.from(signature)) ? visitorId : null;
}
