"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  buildVariantLocationByKey,
  cartLineKey,
  clampCartQty,
  getCatalogNormalizationNotice as buildCatalogNormalizationNotice,
  getCartLineSku,
  normalizeAvailableQty,
  normalizeCartLines,
} from "@/lib/cartNormalization";
import type { AvailabilityMap, CartAvailabilityNotice, CartVariantLocation } from "@/lib/cartNormalization";
import type { CartLine, Product } from "@/lib/shopTypes";
import { track } from "@/lib/analytics/track";

export type CartAddResult = {
  status: "added" | "adjusted" | "rejected";
  productId: string;
  variantId: string;
  requestedQty: number;
  addedQty: number;
  finalQty: number;
  availableQty: number | null;
};
export type CartAddMeta = {
  title?: string;
  variantLabel?: string | null;
};
export type CartAddToast = {
  id: number;
  status: "added" | "adjusted";
  productId: string;
  variantId: string;
  productTitle: string;
  variantLabel?: string;
  addedQty: number;
  availableQty: number | null;
};
export type { CartAvailabilityNotice } from "@/lib/cartNormalization";

type Promotion = { code: string; discountCents: number; percent: number | null; freeShipping: boolean };

type CartState = {
  shippingRule: import("@/lib/shippingConfig").ItalyRates;
  countryCode: string;
  setCountryCode: (code: string) => void;
  promoApplied: Promotion | null;
  setPromoApplied: (promo: Promotion | null) => void;
  hydrated: boolean;
  stockFailed: boolean;
  refreshCatalogStock: () => Promise<void>;
  lines: CartLine[];
  add: (line: CartLine, meta?: CartAddMeta) => Promise<CartAddResult>;
  remove: (productId: string, variantId: string) => void;
  setQty: (productId: string, variantId: string, qty: number) => void;
  clear: () => void;
  getAvailableQty: (productId: string, variantId: string) => number | null;
  getLineQty: (productId: string, variantId: string) => number;
  refreshAvailability: () => Promise<void>;
  count: number;
  catalog: Product[];
  lastAvailabilityNotice: CartAvailabilityNotice | null;
  clearAvailabilityNotice: () => void;
  lastCartToast: CartAddToast | null;
  clearCartToast: () => void;
};

const CartContext = createContext<CartState | null>(null);
const LS_KEY = "dp_cart_v1";

function sameLines(a: CartLine[], b: CartLine[]) {
  if (a.length !== b.length) return false;
  return a.every((line, index) => {
    const other = b[index];
    return (
      line?.productId === other?.productId &&
      line?.variantId === other?.variantId &&
      line?.qty === other?.qty
    );
  });
}

export function CartProvider({
  children,
  initialCatalog = [],
  shippingRule,
}: {
  children: React.ReactNode;
  shippingRule: import("@/lib/shippingConfig").ItalyRates;
  initialCatalog?: Product[] | unknown[];
}) {
  const [countryCode, setCountryCode] = useState("IT");
  const [promoApplied, setPromoApplied] = useState<Promotion | null>(null);
  const [lines, setLines] = useState<CartLine[]>([]);
  const [stockFailed, setStockFailed] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [availabilityBySku, setAvailabilityBySku] = useState<AvailabilityMap>({});
  const [catalog, setCatalog] = useState<Product[]>(initialCatalog as Product[]);
  const [lastAvailabilityNotice, setLastAvailabilityNotice] = useState<CartAvailabilityNotice | null>(null);
  const [lastCartToast, setLastCartToast] = useState<CartAddToast | null>(null);

  const linesRef = useRef<CartLine[]>([]);
  const availabilityRef = useRef<AvailabilityMap>({});
  const noticeSeqRef = useRef(0);
  const toastSeqRef = useRef(0);

  const catalogRef = useRef<Product[]>(initialCatalog as Product[]);

  useEffect(() => {
    catalogRef.current = catalog;
  }, [catalog]);

  useEffect(() => {
    linesRef.current = lines;
  }, [lines]);

  useEffect(() => {
    availabilityRef.current = availabilityBySku;
  }, [availabilityBySku]);

  const fetchCatalog = useCallback(async () => {
    if (catalogRef.current.length > 0) return catalogRef.current;
    try {
      const response = await fetch("/api/products");
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data)) {
          setCatalog(data);
          catalogRef.current = data;
          return data;
        }
      }
    } catch {}
    return catalogRef.current;
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const pathname = typeof window !== "undefined" ? window.location.pathname : "";
    const isShopOrCartPage =
      pathname.includes("/shop") ||
      pathname.includes("/cart") ||
      pathname.includes("/checkout");

    if (lines.length > 0 || isShopOrCartPage) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void fetchCatalog();
    }
  }, [hydrated, lines.length, fetchCatalog]);

  const variantLocationByKey = useMemo(() => buildVariantLocationByKey(catalog), [catalog]);
  const lastCartSnapshot = useRef("");

  useEffect(() => {
    if (!hydrated || (!lines.length && !lastCartSnapshot.current)) return;
    if (lines.some((line) => line.productId === "prodotto-test")) return;
    const snapshot = lines.map((line) => ({
      ...line,
      unitPriceCents: variantLocationByKey.get(cartLineKey(line.productId, line.variantId))?.variant.priceCents ?? null,
    }));
    const signature = JSON.stringify(snapshot);
    if (signature === lastCartSnapshot.current) return;
    lastCartSnapshot.current = signature;
    track({ type: "cart_snapshot", data: { lines: snapshot } });
  }, [hydrated, lines, variantLocationByKey]);

  const getSku = useCallback(
    (productId: string, variantId: string) => {
      if (catalog.length === 0) return null;
      return getCartLineSku(productId, variantId, variantLocationByKey);
    },
    [catalog.length, variantLocationByKey]
  );

  const getCatalogNormalizationNotice = useCallback(
    (candidateLines: CartLine[]) => {
      if (catalog.length === 0) return null;
      return buildCatalogNormalizationNotice({
        candidateLines,
        variantLocationByKey,
        nextNoticeId: () => ++noticeSeqRef.current,
      });
    },
    [catalog.length, variantLocationByKey]
  );

  const fetchAvailabilityForSkus = useCallback(async (skus: string[]) => {
    const normalized = [...new Set(skus.map((sku) => sku.trim()).filter(Boolean))].slice(0, 200);
    if (normalized.length === 0) return {} as AvailabilityMap;

    const response = await fetch(`/api/inventory/availability?skus=${encodeURIComponent(normalized.join(","))}`, {
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error("Availability request failed");
    }

    const data = await response.json().catch(() => null);
    return (data?.availability ?? {}) as AvailabilityMap;
  }, []);

  const mergeAvailability = useCallback((patch: AvailabilityMap) => {
    if (Object.keys(patch).length === 0) return availabilityRef.current;
    const next = { ...availabilityRef.current, ...patch };
    availabilityRef.current = next;
    setAvailabilityBySku(next);
    return next;
  }, []);

  const refreshCatalogStock = useCallback(async () => {
    const skus = catalog.flatMap((p) => p.variants.map((v) => getSku(p.id, v.id))).filter((sku): sku is string => !!sku);
    try {
      const patch = await fetchAvailabilityForSkus(skus);
      mergeAvailability(patch);
      setStockFailed(skus.some(sku => typeof patch[sku] !== "number"));
    } catch { setStockFailed(true); }
  }, [catalog, getSku, fetchAvailabilityForSkus, mergeAvailability]);

  const buildAddResult = useCallback(
    (args: {
      prevLines: CartLine[];
      nextLines: CartLine[];
      line: CartLine;
      availability: AvailabilityMap;
      variantLocationByKey?: Map<string, CartVariantLocation>;
    }): CartAddResult => {
      const { prevLines, nextLines, line, availability, variantLocationByKey: customKeys } = args;
      const requestedQty = clampCartQty(line.qty);
      const prevQty =
        prevLines.find((item) => item.productId === line.productId && item.variantId === line.variantId)?.qty ?? 0;
      const finalQty =
        nextLines.find((item) => item.productId === line.productId && item.variantId === line.variantId)?.qty ?? 0;
      const addedQty = Math.max(0, finalQty - prevQty);
      
      const keys = customKeys || variantLocationByKey;
      const sku = getCartLineSku(line.productId, line.variantId, keys);
      const availableQty = sku ? normalizeAvailableQty(availability[sku]) : null;

      return {
        status: addedQty <= 0 ? "rejected" : addedQty < requestedQty ? "adjusted" : "added",
        productId: line.productId,
        variantId: line.variantId,
        requestedQty,
        addedQty,
        finalQty,
        availableQty,
      };
    },
    [variantLocationByKey]
  );

  const getLineQty = useCallback((productId: string, variantId: string) => {
    return (
      linesRef.current.find((line) => line.productId === productId && line.variantId === variantId)?.qty ?? 0
    );
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const raw = localStorage.getItem(LS_KEY);
        if (raw) {
          const decoded: unknown = JSON.parse(raw);
          const parsed = Array.isArray(decoded) ? (decoded as CartLine[]) : [];
          linesRef.current = parsed;
          setLines(parsed);
        }
      } catch {}
      setHydrated(true);
    });
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(lines));
      window.dispatchEvent(new Event("cart-updated"));
    } catch {}
  }, [hydrated, lines]);

  const refreshAvailability = useCallback(async () => {
    if (!hydrated) return;

    const skus = [...new Set(
      linesRef.current
        .map((line) => getSku(line.productId, line.variantId))
        .filter((sku): sku is string => Boolean(sku))
    )];

    if (skus.length === 0) {
      return;
    }

    try {
      const nextAvailability = await fetchAvailabilityForSkus(skus);
      mergeAvailability(nextAvailability);
    } catch {
      // ignore
    }
  }, [fetchAvailabilityForSkus, getSku, hydrated, mergeAvailability]);

  useEffect(() => {
    if (!hydrated) return;
    queueMicrotask(() => {
      void refreshAvailability();
    });
  }, [hydrated, refreshAvailability]);

  useEffect(() => {
    if (!hydrated || catalog.length === 0) return;
    queueMicrotask(() => {
      const prev = linesRef.current;
      const next = normalizeCartLines({
        candidateLines: prev,
        availability: availabilityBySku,
        variantLocationByKey,
      });
      if (sameLines(prev, next)) return;

      const nextByKey = new Map(next.map((line) => [`${line.productId}::${line.variantId}`, line.qty] as const));
      const firstChanged = prev.find((line) => {
        const nextQty = nextByKey.get(`${line.productId}::${line.variantId}`) ?? 0;
        return nextQty < line.qty;
      });

      if (firstChanged) {
        const nextQty = nextByKey.get(`${firstChanged.productId}::${firstChanged.variantId}`) ?? 0;
        const sku = getSku(firstChanged.productId, firstChanged.variantId);
        const availableQty = sku ? normalizeAvailableQty(availabilityBySku[sku]) ?? 0 : 0;
        setLastAvailabilityNotice((current) => current ?? {
          id: ++noticeSeqRef.current,
          kind: nextQty > 0 ? "reduced" : "removed",
          productId: firstChanged.productId,
          variantId: firstChanged.variantId,
          prevQty: firstChanged.qty,
          nextQty,
          availableQty,
        });
      }

      const catalogNotice = getCatalogNormalizationNotice(prev);
      if (catalogNotice) {
        setLastAvailabilityNotice((current) => current ?? catalogNotice);
      }

      linesRef.current = next;
      setLines(next);
    });
  }, [availabilityBySku, getSku, hydrated, variantLocationByKey, catalog.length, getCatalogNormalizationNotice]);

  const getAvailableQty = useCallback(
    (productId: string, variantId: string) => {
      const sku = getSku(productId, variantId);
      if (!sku) return null;
      return normalizeAvailableQty(availabilityBySku[sku]);
    },
    [getSku, availabilityBySku]
  );

  const add = useCallback(
    async (line: CartLine, meta?: CartAddMeta) => {
      let currentCatalog = catalogRef.current;
      let currentVariantLocationByKey = variantLocationByKey;
      if (currentCatalog.length === 0) {
        currentCatalog = await fetchCatalog();
        currentVariantLocationByKey = buildVariantLocationByKey(currentCatalog);
      }

      const sku = getCartLineSku(line.productId, line.variantId, currentVariantLocationByKey);
      const fetched = sku ? await fetchAvailabilityForSkus([sku]).catch(() => null) : null;
      const prev = linesRef.current;
      if (!sku || !fetched || typeof fetched[sku] !== "number") {
        setStockFailed(true);
        return buildAddResult({
          prevLines: prev, nextLines: prev, line,
          availability: availabilityRef.current, variantLocationByKey: currentVariantLocationByKey,
        });
      }
      const mergedAvailability = mergeAvailability(fetched);
      const idx = prev.findIndex(
        (item) => item.productId === line.productId && item.variantId === line.variantId
      );
      const candidate = [...prev];
      if (idx >= 0) {
        candidate[idx] = { ...candidate[idx], qty: candidate[idx].qty + line.qty };
      } else {
        candidate.push(line);
      }

      const next = normalizeCartLines({
        candidateLines: candidate,
        availability: mergedAvailability,
        variantLocationByKey: currentVariantLocationByKey,
      });
      linesRef.current = next;
      setLines(next);

      const result = buildAddResult({
        prevLines: prev,
        nextLines: next,
        line,
        availability: mergedAvailability,
        variantLocationByKey: currentVariantLocationByKey,
      });

      if (result.status !== "rejected" && result.addedQty > 0) {
        const catalogProduct = currentCatalog.find((p) => p.id === line.productId);
        const catalogVariant = catalogProduct?.variants?.find((v) => v.id === line.variantId);
        const productTitle = meta?.title?.trim() || catalogProduct?.title || line.productId;
        const variantLabel =
          meta?.variantLabel !== undefined
            ? meta.variantLabel || undefined
            : catalogVariant?.label || undefined;

        setLastCartToast({
          id: ++toastSeqRef.current,
          status: result.status,
          productId: line.productId,
          variantId: line.variantId,
          productTitle,
          variantLabel,
          addedQty: result.addedQty,
          availableQty: result.availableQty,
        });
      }

      return result;
    },
    [buildAddResult, fetchAvailabilityForSkus, fetchCatalog, mergeAvailability, variantLocationByKey]
  );

  const remove = useCallback((productId: string, variantId: string) => {
    const next = linesRef.current.filter(
      (line) => !(line.productId === productId && line.variantId === variantId)
    );
    linesRef.current = next;
    setLines(next);
  }, []);

  const setQty = useCallback(
    (productId: string, variantId: string, qty: number) => {
      const next = normalizeCartLines({
        candidateLines: linesRef.current.map((line) =>
          line.productId === productId && line.variantId === variantId ? { ...line, qty } : line
        ),
        availability: availabilityRef.current,
        variantLocationByKey,
      });
      linesRef.current = next;
      setLines(next);
    },
    [variantLocationByKey]
  );

  const clear = useCallback(() => {
    linesRef.current = [];
    setLines([]);
    setPromoApplied(null);
    setLastAvailabilityNotice(null);
    setLastCartToast(null);
    try {
      localStorage.removeItem(LS_KEY);
    } catch {}
  }, []);

  const clearAvailabilityNotice = useCallback(() => {
    setLastAvailabilityNotice(null);
  }, []);

  const clearCartToast = useCallback(() => {
    setLastCartToast(null);
  }, []);

  const count = useMemo(
    () => (hydrated ? lines.reduce((sum, line) => sum + line.qty, 0) : 0),
    [hydrated, lines]
  );

  const value = useMemo(
    () => ({
      countryCode, setCountryCode, promoApplied, setPromoApplied, shippingRule, hydrated, stockFailed, refreshCatalogStock,
      lines: hydrated ? lines : [],
      add,
      remove,
      setQty,
      clear,
      getAvailableQty,
      getLineQty,
      refreshAvailability,
      count,
      catalog,
      lastAvailabilityNotice,
      clearAvailabilityNotice,
      lastCartToast,
      clearCartToast,
    }),
    [
      countryCode, promoApplied, shippingRule, stockFailed, refreshCatalogStock,
      add,
      catalog,
      clear,
      clearAvailabilityNotice,
      clearCartToast,
      count,
      getAvailableQty,
      getLineQty,
      hydrated,
      lastAvailabilityNotice,
      lastCartToast,
      lines,
      refreshAvailability,
      remove,
      setQty,
    ]
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used inside CartProvider");
  return ctx;
}
