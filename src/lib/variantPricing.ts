import { formatStorefrontPrice } from "./money";

export type PriceableVariant = {
  id: string;
  label?: string | null;
  priceCents: number;
  compareAtPriceCents?: number | null;
};

export type VariantDiscountInfo = {
  compareAtPriceCents: number;
  savingsCents: number;
  discountPct: number;
};

export type ProductVolumeOfferSummary = {
  maxDiscountPct: number;
  maxSavingsCents: number;
  bestPerLiterCents: number | null;
  bestPerLiterVariantId: string | null;
};

const UP_TO_DISCOUNT_COPY: Record<string, (pct: number) => string> = {
  it: (pct) => `Fino a -${pct}%`,
  en: (pct) => `Up to -${pct}%`,
  de: (pct) => `Bis zu -${pct}%`,
  nl: (pct) => `Tot -${pct}%`,
  da: (pct) => `Op til -${pct}%`,
  no: (pct) => `Opptil -${pct}%`,
  es: (pct) => `Hasta -${pct}%`,
  fr: (pct) => `Jusqu'à -${pct}%`,
  us: (pct) => `Up to -${pct}%`,
};

const FROM_PER_LITER_COPY: Record<string, (price: string) => string> = {
  it: (price) => `Da ${price}/L`,
  en: (price) => `From ${price}/L`,
  de: (price) => `Ab ${price}/L`,
  nl: (price) => `Vanaf ${price}/L`,
  da: (price) => `Fra ${price}/L`,
  no: (price) => `Fra ${price}/L`,
  es: (price) => `Desde ${price}/L`,
  fr: (price) => `Dès ${price}/L`,
  us: (price) => `From ${price}/L`,
};

const SAVE_COPY: Record<string, (amount: string) => string> = {
  it: (amount) => `Risparmi ${amount}`,
  en: (amount) => `Save ${amount}`,
  de: (amount) => `Spare ${amount}`,
  nl: (amount) => `Bespaar ${amount}`,
  da: (amount) => `Spar ${amount}`,
  no: (amount) => `Spar ${amount}`,
  es: (amount) => `Ahorras ${amount}`,
  fr: (amount) => `Économisez ${amount}`,
  us: (amount) => `Save ${amount}`,
};

export function parseVariantLiters(variantId: string, label?: string | null): number | null {
  const raw = `${variantId} ${label ?? ""}`.toLowerCase();
  const mlMatch = raw.match(/(\d+(?:[.,]\d+)?)\s*ml\b/);
  if (mlMatch) {
    const ml = Number(mlMatch[1].replace(",", "."));
    return Number.isFinite(ml) && ml > 0 ? ml / 1000 : null;
  }
  const lMatch = raw.match(/(\d+(?:[.,]\d+)?)\s*(?:lt|litri|litro|litre|l)\b/);
  if (lMatch) {
    const liters = Number(lMatch[1].replace(",", "."));
    return Number.isFinite(liters) && liters > 0 ? liters : null;
  }
  return null;
}

export function getVariantDiscountInfo(
  priceCents: number,
  compareAtPriceCents?: number | null
): VariantDiscountInfo | null {
  if (
    typeof compareAtPriceCents !== "number" ||
    !Number.isFinite(compareAtPriceCents) ||
    compareAtPriceCents <= priceCents ||
    priceCents <= 0
  ) {
    return null;
  }
  const savingsCents = Math.round(compareAtPriceCents - priceCents);
  const discountPct = Math.round((savingsCents / compareAtPriceCents) * 100);
  if (savingsCents <= 0 || discountPct <= 0) return null;
  return { compareAtPriceCents: Math.round(compareAtPriceCents), savingsCents, discountPct };
}

export function getVariantPricePerLiterCents(
  priceCents: number,
  variantId: string,
  label?: string | null
): number | null {
  const liters = parseVariantLiters(variantId, label);
  if (!liters || priceCents <= 0) return null;
  return Math.round(priceCents / liters);
}

export function summarizeProductVolumeOffer(
  variants: ReadonlyArray<PriceableVariant>
): ProductVolumeOfferSummary | null {
  let maxDiscountPct = 0;
  let maxSavingsCents = 0;
  let bestPerLiterCents: number | null = null;
  let bestPerLiterVariantId: string | null = null;

  for (const variant of variants) {
    const discount = getVariantDiscountInfo(variant.priceCents, variant.compareAtPriceCents);
    if (discount) {
      if (discount.discountPct > maxDiscountPct) maxDiscountPct = discount.discountPct;
      if (discount.savingsCents > maxSavingsCents) maxSavingsCents = discount.savingsCents;
    }
    const perLiter = getVariantPricePerLiterCents(variant.priceCents, variant.id, variant.label);
    if (perLiter !== null && (bestPerLiterCents === null || perLiter < bestPerLiterCents)) {
      bestPerLiterCents = perLiter;
      bestPerLiterVariantId = variant.id;
    }
  }

  if (maxDiscountPct <= 0) return null;
  return { maxDiscountPct, maxSavingsCents, bestPerLiterCents, bestPerLiterVariantId };
}

export function formatPricePerLiter(perLiterCents: number, locale: string): string {
  return `${formatStorefrontPrice(perLiterCents, locale)}/L`;
}

export function formatUpToDiscountBadge(maxDiscountPct: number, locale: string): string {
  const fn = UP_TO_DISCOUNT_COPY[locale] ?? UP_TO_DISCOUNT_COPY.it;
  return fn(maxDiscountPct);
}

export function formatFromPerLiterHint(perLiterCents: number, locale: string): string {
  const fn = FROM_PER_LITER_COPY[locale] ?? FROM_PER_LITER_COPY.it;
  return fn(formatStorefrontPrice(perLiterCents, locale));
}

export function formatSavingsLabel(savingsCents: number, locale: string): string {
  const fn = SAVE_COPY[locale] ?? SAVE_COPY.it;
  return fn(formatStorefrontPrice(savingsCents, locale));
}
