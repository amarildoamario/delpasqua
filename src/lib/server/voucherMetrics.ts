import type { PrismaClient } from "@/generated/prisma";
import type { TrafficScope } from "@/lib/analytics/traffic";
import { checkoutMatchesScope } from "./checkoutAudience";
import { readInternalVoucherCheckouts } from "./tastingTraffic";
import { VOUCHER_TEST_AMOUNT_CENTS } from "./voucherTest";

export async function readVoucherCheckouts(
  db: Partial<Pick<PrismaClient, "tastingVoucherCheckout" | "analyticsEvent">>,
  start: Date,
  endExclusive: Date,
) {
  if (!db.tastingVoucherCheckout) return [];
  const range = { gte: start, lt: endExclusive };
  const checkouts = await db.tastingVoucherCheckout.findMany({
    where: {
      livemode: true,
      proposal: { totalCents: { not: VOUCHER_TEST_AMOUNT_CENTS } },
      AND: [
        { OR: [{ voucher: null }, { voucher: { isTest: false, totalCents: { not: VOUCHER_TEST_AMOUNT_CENTS } } }] },
        { OR: [{ createdAt: range }, { voucher: { paidAt: range } }] },
      ],
    },
    select: {
      id: true, createdAt: true, failedAt: true, stripeSessionId: true, internal: true,
      proposal: { select: { id: true, tastingTitle: true, totalCents: true } },
      voucher: { select: { email: true, fullName: true, paidAt: true, totalCents: true, stripePaymentIntentId: true } },
    },
  }).catch((error: unknown) => {
    // Older read-only database snapshots may predate the voucher tables.
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2021") return [];
    throw error;
  });
  const internalByHistory = await readInternalVoucherCheckouts(db, checkouts.filter((row) => row.internal === false).map((row) => row.id));
  return checkouts.map(({ id, createdAt, failedAt, stripeSessionId, internal, proposal, voucher }) => ({
    id: `voucher:${id}`,
    proposalId: proposal.id,
    tastingTitle: proposal.tastingTitle,
    createdAt,
    failedAt,
    stripeCheckoutSessionId: stripeSessionId,
    stripePaymentIntentId: voucher?.stripePaymentIntentId ?? null,
    totalCents: voucher?.totalCents ?? proposal.totalCents,
    paidAt: voucher?.paidAt ?? null,
    email: voucher?.email ?? null,
    fullName: voucher?.fullName ?? null,
    isTest: false,
    internal: Boolean(internal || internalByHistory.has(id)),
    userAgent: null,
    events: [],
    channel: "voucher" as const,
  }));
}

export function paidVouchersInPeriod(
  checkouts: Awaited<ReturnType<typeof readVoucherCheckouts>>,
  start: Date,
  endExclusive: Date,
) {
  return checkouts.flatMap((checkout) =>
    checkout.paidAt && checkout.paidAt >= start && checkout.paidAt < endExclusive
      ? [{ ...checkout, paidAt: checkout.paidAt }]
      : [],
  );
}

export function summarizeVoucherCheckouts(
  checkouts: Awaited<ReturnType<typeof readVoucherCheckouts>>,
  start: Date,
  endExclusive: Date,
  scope: TrafficScope = "commercial",
) {
  const started = checkouts.filter((row) => row.createdAt >= start && row.createdAt < endExclusive && checkoutMatchesScope(row, scope));
  const paid = paidVouchersInPeriod(checkouts, start, endExclusive);
  return {
    started,
    paid,
    grossCents: paid.reduce((total, voucher) => total + voucher.totalCents, 0),
    closed: started.filter(({ failedAt, paidAt }) => failedAt && failedAt < endExclusive && (!paidAt || paidAt >= endExclusive)),
  };
}
