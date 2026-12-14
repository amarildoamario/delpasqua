"use client";

import { useEffect, useRef } from "react";
import { analyticsAllowed, track } from "@/lib/analytics/track";
import { useCart } from "@/context/CartContext";
import { trackAdPurchase, type AdPurchasePayload } from "@/lib/analytics/adConversions";

/**
 * Svuota il carrello SOLO quando il pagamento è effettivamente riuscito
 * e invia l'evento di conversione acquisto (con deduplica per orderId) alle piattaforme ADS configurate.
 */
export default function ClearCartOnSuccess({
  shouldClear,
  paidTotalCents,
  purchase,
}: {
  shouldClear: boolean;
  paidTotalCents?: number;
  purchase?: AdPurchasePayload | null;
}) {
  const { clear } = useCart();
  const tracked = useRef<string | null>(null);

  // The ingestion endpoint verifies paidAt and deduplicates by order ID across tabs.
  useEffect(() => {
    if (!purchase || paidTotalCents == null || !analyticsAllowed()) return;
    const { orderId, itemsCount } = purchase;
    if (tracked.current === orderId) return;
    const key = "analytics_purchase_v1:" + orderId;
    try {
      if (sessionStorage.getItem(key)) return;
    } catch { /* Storage is optional. */ }
    track({ type: "purchase", orderId, data: { totalCents: paidTotalCents, itemsCount } });
    tracked.current = orderId;
    try { sessionStorage.setItem(key, "1"); } catch { /* Server deduplication still applies. */ }
  }, [purchase, paidTotalCents]);

  useEffect(() => {
    if (!shouldClear) return;
    clear();
  }, [shouldClear, clear]);

  useEffect(() => {
    if (!shouldClear || !purchase) return;
    trackAdPurchase(purchase);
  }, [shouldClear, purchase]);

  return null;
}