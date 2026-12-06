export const ANALYTICS_TYPES = [
  "page_view", "page_leave", "product_view", "product_click", "select_variant",
  "view_item_list", "filter_apply", "promo_view", "promo_click", "add_to_cart",
  "remove_from_cart", "update_cart_quantity", "clear_cart", "view_cart",
  "cart_snapshot",
  "checkout_click", "begin_checkout", "checkout_canceled", "purchase",
  "contact_click",
  "blog_product_click",
] as const;

export type AnalyticsType = typeof ANALYTICS_TYPES[number];
export const BLOG_PRODUCT_POSITIONS = ["title", "after_first_paragraph", "end"] as const;
export type BlogProductPosition = typeof BLOG_PRODUCT_POSITIONS[number];
export type AnalyticsEvent = {
  eventId: string;
  occurredAt: string;
  type: AnalyticsType;
  visitorId: string;
  sessionId: string;
  path?: string | null;
  referrer?: string | null;
  pageId?: string | null;
  durationMs?: number | null;
  productKey?: string | null;
  variantKey?: string | null;
  cartId?: string | null;
  orderId?: string | null;
  env?: string | null;
  isInternal?: boolean | null;
  data?: unknown;
};

export function analyticsPath(path: string) {
  // Never retain checkout tokens or arbitrary query strings.
  return path.split(/[?#]/, 1)[0].replace(/(\/(?:[a-z]{2}\/)?(?:preventivo|voucher))\/[^/]+\/?$/, "$1").slice(0, 300);
}

export function isVoucherCheckoutPath(path: string) {
  return /^\/(?:[a-z]{2}\/)?voucher(?:\/|$)/.test(path);
}

export function isAdminPath(path: string) {
  return /^\/(?:[a-z]{2}\/)?(?:admin|developer|login)(?:\/|$)/.test(path);
}
