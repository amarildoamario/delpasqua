import type { ProductMerch } from "@/generated/prisma";

export function clampInt(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

export function isActiveWithinWindow(args: {
  startsAt: Date | null;
  endsAt: Date | null;
  now?: Date;
}) {
  const now = args.now ?? new Date();
  const startsOk = !args.startsAt || args.startsAt <= now;
  const endsOk = !args.endsAt || args.endsAt >= now;
  return startsOk && endsOk;
}

export function applyProductMerchDiscount(unitPriceCents: number, merch: Pick<ProductMerch, "discountPercent" | "discountCents"> | null) {
  if (!merch) return unitPriceCents;

  let next = unitPriceCents;
  const percent = clampInt(merch.discountPercent ?? 0, 0, 100);
  const fixed = clampInt(merch.discountCents ?? 0, 0, 10_000_000);

  if (percent > 0) {
    next = Math.round((next * (100 - percent)) / 100);
  }

  if (fixed > 0) {
    next = Math.max(0, next - fixed);
  }

  return clampInt(next, 0, 10_000_000);
}
