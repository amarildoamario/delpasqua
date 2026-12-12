import { metricsMonthKey } from "./salesMetrics";
import type { StripeAccountingEntry } from "./stripeAccounting";
import { estimateStripeFeeCents } from "./tastingLedger";
import { tastingVatCents } from "./tastingVat";
import { calcVatCentsFromSubtotal } from "./vat";

export type DashboardFinanceOrder = {
  createdAt: Date;
  paidAt?: Date | null;
  totalCents: number;
  subtotalCents: number;
  shippingCents: number;
  vatCents: number;
  stripeFeeCents: number;
  resolvedStripeFeeCents?: number;
};

export type DashboardFinanceVoucher = {
  paidAt: Date;
  totalCents: number;
  vatCents?: number;
  stripeFeeCents?: number;
};

export type MonthlyFinanceOverride = {
  manualGrossCents?: number;
  manualGlsCents?: number;
  manualVatCents?: number;
  manualStripeFeeCents?: number;
};

type MonthTotals = {
  gross: number;
  shipping: number;
  vat: number;
  stripe: number;
  stripeCollected: number;
  stripeDebit: number;
  stripeNet: number;
  leonardo: number;
  testReimbursement: number;
  payments: number;
  tastingPayments: number;
  tastingGross: number;
  tastingVat: number;
};

function deriveOrderVatCents(
  order: Pick<DashboardFinanceOrder, "vatCents" | "subtotalCents">,
  vatRatePercent: number,
) {
  if (order.vatCents > 0) return order.vatCents;
  return calcVatCentsFromSubtotal(order.subtotalCents, vatRatePercent / 100);
}

function emptyMonth(): MonthTotals {
  return {
    gross: 0, shipping: 0, vat: 0, stripe: 0, stripeCollected: 0, stripeDebit: 0, stripeNet: 0, leonardo: 0,
    testReimbursement: 0, payments: 0, tastingPayments: 0, tastingGross: 0, tastingVat: 0,
  };
}

function addToMonth(map: Record<string, MonthTotals>, monthKey: string, entry: MonthTotals) {
  const bucket = (map[monthKey] ??= emptyMonth());
  bucket.gross += entry.gross;
  bucket.shipping += entry.shipping;
  bucket.vat += entry.vat;
  bucket.stripe += entry.stripe;
  bucket.stripeCollected += entry.stripeCollected;
  bucket.stripeDebit += entry.stripeDebit;
  bucket.stripeNet += entry.stripeNet;
  bucket.leonardo += entry.leonardo;
  bucket.testReimbursement += entry.testReimbursement;
  bucket.payments += entry.payments;
  bucket.tastingPayments += entry.tastingPayments;
  bucket.tastingGross += entry.tastingGross;
  bucket.tastingVat += entry.tastingVat;
}

export function computeDashboardFinance(args: {
  monthlyOrders: readonly DashboardFinanceOrder[];
  monthlyVouchers: readonly DashboardFinanceVoucher[];
  stripeAccounting?: readonly StripeAccountingEntry[] | null;
  recordedStripeTests?: readonly StripeAccountingEntry[];
  overrides: Record<string, MonthlyFinanceOverride | undefined>;
  vatRatePercent: number;
  start: Date;
  endExclusive: Date;
}) {
  const { monthlyOrders, monthlyVouchers, overrides, vatRatePercent, start, endExclusive } = args;
  const stripeOfficial = args.stripeAccounting != null;

  const entries: Array<{ at: Date } & MonthTotals> = [
    ...monthlyOrders.map((order) => ({
      ...emptyMonth(),
      at: order.paidAt ?? order.createdAt,
      gross: order.totalCents,
      shipping: order.shippingCents,
      vat: deriveOrderVatCents(order, vatRatePercent),
      stripe: stripeOfficial ? 0 : (order.resolvedStripeFeeCents ??
        (order.stripeFeeCents > 0 ? order.stripeFeeCents : estimateStripeFeeCents(order.totalCents))),
      leonardo: Math.round(order.totalCents * 0.1),
      payments: 1,
    })),
    ...monthlyVouchers.map((voucher) => ({
      ...emptyMonth(),
      at: new Date(voucher.paidAt),
      gross: voucher.totalCents,
      vat: voucher.vatCents ?? tastingVatCents(voucher.totalCents),
      stripe: stripeOfficial ? 0 : (voucher.stripeFeeCents ?? estimateStripeFeeCents(voucher.totalCents)),
      leonardo: Math.round(voucher.totalCents * 0.1),
      payments: 1,
      tastingPayments: 1,
      tastingGross: voucher.totalCents,
      tastingVat: voucher.vatCents ?? tastingVatCents(voucher.totalCents),
    })),
    ...(args.stripeAccounting ?? args.recordedStripeTests ?? []).map((entry) => ({
      ...emptyMonth(),
      at: entry.at,
      stripe: entry.feeCents,
      stripeCollected: entry.collectedCents,
      stripeDebit: entry.debitCents,
      stripeNet: entry.netCents,
      leonardo: entry.testCents,
      testReimbursement: entry.testCents,
    })),
  ];

  const monthsDbTotals: Record<string, MonthTotals> = {};
  const rangeDbTotals: Record<string, MonthTotals> = {};

  for (const entry of entries) {
    const monthKey = metricsMonthKey(entry.at);
    addToMonth(monthsDbTotals, monthKey, entry);
    if (entry.at >= start && entry.at < endExclusive) {
      addToMonth(rangeDbTotals, monthKey, entry);
    }
  }

  let revenueCents = 0;
  let shippingCents = 0;
  let vatCents = 0;
  let stripeCents = 0;
  let leonardoCents = 0;
  let testReimbursementCents = 0;
  let automaticGrossCents = 0;
  let paidTransactions = 0;

  for (const [monthKey, rDb] of Object.entries(rangeDbTotals)) {
    automaticGrossCents += rDb.gross;
    paidTransactions += rDb.payments;
    revenueCents += rDb.gross;
    leonardoCents += rDb.leonardo;
    testReimbursementCents += rDb.testReimbursement;

    const ov = overrides[monthKey] ?? {};
    const mDb = monthsDbTotals[monthKey];
    const hasCostOverrides =
      ov.manualGlsCents !== undefined ||
      ov.manualVatCents !== undefined ||
      (!stripeOfficial && ov.manualStripeFeeCents !== undefined);

    if (!hasCostOverrides) {
      shippingCents += rDb.shipping;
      vatCents += rDb.vat;
      stripeCents += rDb.stripe;
      continue;
    }

    const monthRatio = mDb && mDb.gross > 0 ? rDb.gross / mDb.gross : 0;
    const actualMonthShipping = ov.manualGlsCents !== undefined ? ov.manualGlsCents : mDb.shipping;
    const actualMonthVat = ov.manualVatCents !== undefined ? ov.manualVatCents : mDb.vat;

    shippingCents += Math.round(actualMonthShipping * monthRatio);
    vatCents += Math.round(actualMonthVat * monthRatio);
    stripeCents += !stripeOfficial && ov.manualStripeFeeCents !== undefined && mDb.gross > 0
      ? Math.round(ov.manualStripeFeeCents * monthRatio) : rDb.stripe;
  }

  // The principal advanced for trials is absent from commercial revenue.
  const netCents = revenueCents - stripeCents - vatCents - shippingCents - (leonardoCents - testReimbursementCents);

  return {
    revenueCents,
    stripeCents,
    vatCents,
    shippingCents,
    leonardoCents,
    testReimbursementCents,
    stripeOfficial,
    netCents,
    automaticGrossCents,
    paidTransactions,
    monthsDbTotals,
  };
}
