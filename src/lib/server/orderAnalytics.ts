import { analyticsCookieValue, hasAnalyticsExclusion, validAnalyticsId } from "@/lib/analytics/exclusion";
import { analyticsEnvironment } from "./internalTrafficCookie";

// Persist only validated anonymous IDs. No tokens, referrer URL or raw fingerprint.
export function requestAnalyticsIdentity(req: Request) {
  const cookies = req.headers.get("cookie") ?? "";
  const get = (name: string) => {
    const value = analyticsCookieValue(cookies, name);
    return validAnalyticsId(value) ? value : undefined;
  };
  return { visitorId: get("v_id"), sessionId: get("s_id"), cartId: get("cart_id"), env: analyticsEnvironment(req.url) };
}

export function orderAnalyticsContext(req: Request, allowInternal = false) {
  const cookies = req.headers.get("cookie") ?? "";
  if (analyticsCookieValue(cookies, "analytics_consent") === "0") return null;
  if (!allowInternal && (hasAnalyticsExclusion(cookies) || analyticsCookieValue(cookies, "internal") === "1")) return null;
  const { visitorId, sessionId, cartId, env } = requestAnalyticsIdentity(req);
  return visitorId && sessionId ? { visitorId, sessionId, env, ...(cartId ? { cartId } : {}) } : null;
}
