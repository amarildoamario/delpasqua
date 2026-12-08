"use client";

import { browserAnalyticsExcluded } from "./exclusion";

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    fbq?: (...args: unknown[]) => void;
  }
}

export type AdPurchasePayload = {
  orderId: string;
  valueEur: number;
  currency?: string;
  itemsCount?: number;
  items?: { id: string; name: string; quantity: number; priceEur: number }[];
};

const PURCHASE_DEDUP_PREFIX = "ad_purchase_sent_v1:";

function isBrowserTrackable() {
  if (typeof window === "undefined") return false;
  if (browserAnalyticsExcluded()) return false;
  if (/(?:^|;\s*)internal=1(?:;|$)/.test(document.cookie)) return false;
  if (/(?:^|;\s*)analytics_consent=0(?:;|$)/.test(document.cookie)) return false;
  return true;
}

export function trackAdAddToCart(input: {
  productKey?: string | null;
  variantKey?: string | null;
  qty?: number;
  unitPriceCents?: number;
}) {
  if (!isBrowserTrackable()) return;
  const qty = typeof input.qty === "number" && input.qty > 0 ? input.qty : 1;
  const unitEur = typeof input.unitPriceCents === "number" && input.unitPriceCents > 0 ? input.unitPriceCents / 100 : undefined;
  const value = unitEur !== undefined ? Number((unitEur * qty).toFixed(2)) : undefined;
  const itemId = [input.productKey, input.variantKey].filter(Boolean).join(":") || undefined;

  if (typeof window.gtag === "function") {
    window.gtag("event", "add_to_cart", {
      currency: "EUR",
      ...(value !== undefined ? { value } : {}),
      ...(itemId ? { items: [{ item_id: itemId, quantity: qty, ...(unitEur !== undefined ? { price: unitEur } : {}) }] } : {}),
    });
  }

  if (typeof window.fbq === "function") {
    window.fbq("track", "AddToCart", {
      currency: "EUR",
      ...(value !== undefined ? { value } : {}),
      ...(itemId ? { content_ids: [itemId], content_type: "product" } : {}),
    });
  }
}

export function trackAdBeginCheckout(input: { totalCents?: number; itemsCount?: number }) {
  if (!isBrowserTrackable()) return;
  const value = typeof input.totalCents === "number" && input.totalCents > 0 ? Number((input.totalCents / 100).toFixed(2)) : undefined;
  const numItems = typeof input.itemsCount === "number" && input.itemsCount > 0 ? input.itemsCount : undefined;

  if (typeof window.gtag === "function") {
    window.gtag("event", "begin_checkout", {
      currency: "EUR",
      ...(value !== undefined ? { value } : {}),
    });
  }

  if (typeof window.fbq === "function") {
    window.fbq("track", "InitiateCheckout", {
      currency: "EUR",
      ...(value !== undefined ? { value } : {}),
      ...(numItems !== undefined ? { num_items: numItems } : {}),
    });
  }
}

export function trackAdPurchase(payload: AdPurchasePayload) {
  if (!isBrowserTrackable()) return;
  if (!payload.orderId || !Number.isFinite(payload.valueEur) || payload.valueEur <= 0) return;

  const dedupKey = `${PURCHASE_DEDUP_PREFIX}${payload.orderId}`;
  try {
    if (sessionStorage.getItem(dedupKey) === "1") return;
  } catch { /* Storage unavailable; still attempt once per effect mount. */ }

  const currency = (payload.currency || "EUR").toUpperCase();
  const value = Number(payload.valueEur.toFixed(2));
  const adsId = process.env.NEXT_PUBLIC_GOOGLE_ADS_ID?.trim();
  const adsPurchaseLabel = process.env.NEXT_PUBLIC_GOOGLE_ADS_PURCHASE_LABEL?.trim();
  let fired = false;

  if (typeof window.gtag === "function") {
    window.gtag("event", "purchase", {
      transaction_id: payload.orderId,
      currency,
      value,
      ...(payload.items?.length
        ? {
            items: payload.items.map((item) => ({
              item_id: item.id,
              item_name: item.name,
              quantity: item.quantity,
              price: Number(item.priceEur.toFixed(2)),
            })),
          }
        : {}),
    });
    if (adsId && adsPurchaseLabel) {
      window.gtag("event", "conversion", {
        send_to: `${adsId}/${adsPurchaseLabel}`,
        value,
        currency,
        transaction_id: payload.orderId,
      });
    }
    fired = true;
  }

  if (typeof window.fbq === "function") {
    window.fbq(
      "track",
      "Purchase",
      {
        value,
        currency,
        content_type: "product",
        ...(payload.items?.length ? { content_ids: payload.items.map((i) => i.id), num_items: payload.itemsCount ?? payload.items.length } : {}),
      },
      { eventID: `purchase-${payload.orderId}` },
    );
    fired = true;
  }

  if (fired) {
    try {
      sessionStorage.setItem(dedupKey, "1");
    } catch { /* Ignore storage errors. */ }
  }
}
