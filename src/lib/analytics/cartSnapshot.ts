import type { CartLine } from "@/lib/shopTypes";

type SnapshotLine = CartLine & { unitPriceCents: number | null };

export function isCartSelectionMethod(value: unknown): value is "explicit" | "default" | "direct" {
  return value === "explicit" || value === "default" || value === "direct";
}

export function parseCartSnapshot(value: unknown): SnapshotLine[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const lines: SnapshotLine[] = [];
  const keys = new Set<string>();
  for (const item of value) {
    if (!item || typeof item.productId !== "string" || typeof item.variantId !== "string"
      || !/^[\w-]{1,64}$/.test(item.productId) || !/^[\w-]{1,64}$/.test(item.variantId)
      || item.productId === "prodotto-test" || !Number.isInteger(item.qty) || item.qty < 1 || item.qty > 99
      || (item.unitPriceCents !== null && (!Number.isInteger(item.unitPriceCents) || item.unitPriceCents < 0 || item.unitPriceCents > 10_000_000))) return null;
    const key = `${item.productId}:${item.variantId}`;
    if (keys.has(key)) return null;
    keys.add(key);
    lines.push({ productId: item.productId, variantId: item.variantId, qty: item.qty, unitPriceCents: item.unitPriceCents });
  }
  return lines;
}

export function isCartSource(value: unknown) {
  return typeof value === "string" && ["landing", "shop", "product", "related", "home", "cart"].includes(value);
}
