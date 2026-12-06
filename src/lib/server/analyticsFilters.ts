// Keep localized checkout/admin views out of the visit denominator as well.
import { locales } from "@/i18n/pathnames";
import type { TrafficScope } from "@/lib/analytics/traffic";

export function analyticsQuality(scope: TrafficScope = "commercial") {
  return scope === "all" ? { env: "prod" } : { env: "prod", isInternal: scope === "internal" };
}
const prefixes = ["", ...locales.map((locale) => `/${locale}`)];
const routes = ["checkout", "payment", "payments", "stripe", "api", "_next", "admin", "developer", "login", "voucher"];
export const SITE_ANALYTICS_FILTER = {
  NOT: prefixes.flatMap((locale) => routes.flatMap((route) => [
    { path: { equals: `${locale}/${route}` } },
    { path: { startsWith: `${locale}/${route}/` } },
  ])),
};
