"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { useCart } from "@/context/CartContext";
import type { CheckoutPayment } from "@/lib/server/checkoutPayment";
import type { ItalyRates } from "@/lib/shippingConfig";

type CheckoutPricingItem = {
  productId: string;
  variantId: string;
  unitPriceCents: number;
  qty: number;
  lineSubtotalCents: number;
  lineDiscountCents: number;
  lineTotalCents: number;
};

type Totals = {
  payment?: CheckoutPayment;
  shippingRule?: ItalyRates;
  items: CheckoutPricingItem[];
  subtotalCents: number;
  discountCents: number;
  vatCents: number;
  shippingCents: number;
  totalCents: number;
  promotionApplied?: { code: string; percent?: number | null } | null;
};

const empty: Totals = { items: [], subtotalCents: 0, discountCents: 0, vatCents: 0, shippingCents: 0, totalCents: 0 };

export function useCartQuote(active: boolean) {
  const { lines, countryCode, promoApplied, setPromoApplied, shippingRule } = useCart();
  const locale = useLocale();
  const [version, setPreviewVersion] = useState(0);
  const [response, setResponse] = useState<{ key: string; totals?: Totals }>();
  const promotionCode = promoApplied?.code;
  const body = JSON.stringify({ items: lines, promotionCode, countryCode, locale });
  const key = active && lines.length && countryCode === "IT" ? version + ":" + body : "";

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/checkout/", {
          method: "POST", headers: { "Content-Type": "application/json" }, body, signal: controller.signal,
        });
        if (!res.ok) throw new Error();
        const totals: Totals = await res.json();
        if (!totals.payment) throw new Error();
        if (controller.signal.aborted) return;
        if (promotionCode && !totals.promotionApplied) setPromoApplied(null);
        setResponse({ key, totals });
      } catch {
        if (!controller.signal.aborted) setResponse({ key });
      }
    }, 100);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [body, key, promotionCode, setPromoApplied]);

  const totals = key && response?.key === key && response.totals ? response.totals : empty;
  const rates = totals.shippingRule ?? shippingRule;
  return {
    totals, payment: totals.payment, pricingItems: totals.payment?.items,
    awaitingPayment: !totals.payment, failed: response?.key === key && !response.totals,
    setPreviewVersion, remainingForFreeShipping: Math.max(0, rates.freeShippingThresholdCents + 1 - totals.subtotalCents),
  };
}
