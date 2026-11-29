// Independent of the temporary test_mode cookie: leaving test mode must not
// re-enable tracking for the owner's browsers.
export const ANALYTICS_EXCLUSION_COOKIE = "analytics_excluded";
export const ANALYTICS_EXCLUSION_STORAGE = "analytics_excluded_v1";
export const ANALYTICS_EXCLUSION_MAX_AGE = 400 * 86400;
export const PUBLIC_ANALYTICS_HOSTS = ["delpasqua.com", "www.delpasqua.com"];

export function analyticsCookieDomain(hostname: string) {
  return PUBLIC_ANALYTICS_HOSTS.includes(hostname) ? "delpasqua.com" : undefined;
}

export function analyticsCookieValue(cookieHeader: string, name: string) {
  const matches = cookieHeader.split(/;\s*/).filter((part) => part.startsWith(`${name}=`));
  return matches.length === 1 ? matches[0].slice(name.length + 1) : null;
}

export function validAnalyticsId(value?: string | null): value is string {
  return !!value && /^[a-zA-Z0-9_-]{6,128}$/.test(value);
}

export function analyticsVisitorCookie(cookieHeader: string) {
  const value = analyticsCookieValue(cookieHeader, "v_id");
  return validAnalyticsId(value) ? value : null;
}

export function hasAnalyticsExclusion(cookieHeader: string) {
  return cookieHeader.split(/;\s*/).some((part) => part === `${ANALYTICS_EXCLUSION_COOKIE}=1`);
}

export function browserAnalyticsExcluded() {
  if (typeof window === "undefined") return false;
  let excluded = hasAnalyticsExclusion(document.cookie);
  try {
    excluded ||= localStorage.getItem(ANALYTICS_EXCLUSION_STORAGE) === "1";
    if (excluded) localStorage.setItem(ANALYTICS_EXCLUSION_STORAGE, "1");
  } catch { /* The cookie still works when local storage is unavailable. */ }
  if (excluded) {
    const cookieDomain = analyticsCookieDomain(location.hostname);
    const domain = cookieDomain ? `; Domain=${cookieDomain}` : "";
    document.cookie = `${ANALYTICS_EXCLUSION_COOKIE}=1; Max-Age=${ANALYTICS_EXCLUSION_MAX_AGE}; Path=/; SameSite=Lax${domain}${location.protocol === "https:" ? "; Secure" : ""}`;
  }
  return excluded;
}
