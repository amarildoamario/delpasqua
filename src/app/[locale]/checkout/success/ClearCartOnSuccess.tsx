"use client";

import { useEffect } from "react";
import { useCart } from "@/context/CartContext";
import { trackAdPurchase, type AdPurchasePayload } from "@/lib/analytics/adConversions";

/**
 * Svuota il carrello SOLO quando il pagamento è effettivamente riuscito
 * e invia l'evento di conversione acquisto (con deduplica per orderId) alle piattaforme ADS configurate.
 */
export default function ClearCartOnSuccess({
  shouldClear,
  purchase,
}: {
  shouldClear: boolean;
  purchase?: AdPurchasePayload | null;
}) {
  const { clear } = useCart();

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