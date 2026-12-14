// src/app/providers.tsx
"use client";

import React from "react";
import { CartProvider } from "@/context/CartContext";
import GlobalCartToast from "@/components/GlobalCartToast";
import type { Product } from "@/lib/shopTypes";

export function Providers({
  children,
  initialCatalog = [],
  shippingRule,
}: {
  children: React.ReactNode;
  shippingRule: import("@/lib/shippingConfig").ItalyRates;
  initialCatalog?: Product[] | unknown[];
}) {
  return (
    <CartProvider shippingRule={shippingRule} initialCatalog={initialCatalog}>
      <GlobalCartToast />
      {children}
    </CartProvider>
  );
}
