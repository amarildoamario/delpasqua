import type { PrismaClient } from "@/generated/prisma";
import type Stripe from "stripe";
import { normalizeCommercialTransactions, summarizeCommercialEconomics } from "./commercialTransactions";
import { computeDashboardFinance, type MonthlyFinanceOverride } from "./dashboardFinance";
import { toRomeDateISO } from "./metricsAnalyticsV6";
import { historicalStripeTests, liveStripeAccountingClient, readStripeAccounting } from "./stripeAccounting";
import { readTastingLedger } from "./tastingLedger";
import { paidVouchersInPeriod, readVoucherCheckouts } from "./voucherMetrics";
import { VOUCHER_TEST_AMOUNT_CENTS } from "./voucherTest";

const PAID_STATUSES = [
  "PAGATO", "IN_PREPARAZIONE", "SPEDITO", "CONSEGNATO", "RIMBORSATO", "PARZIALMENTE_RIMBORSATO",
] as const;

type Period = { start: Date; endExclusive: Date };
type LedgerDb = Pick<PrismaClient, "order"> & Partial<Pick<PrismaClient,
  "tastingVoucher" | "tastingVoucherCheckout" | "tastingBooking" | "stripeWebhookEvent">>;

async function readOrderFee(stripe: Stripe, order: {
  stripePaymentIntentId: string | null;
  stripeChargeId: string | null;
}) {
  if (order.stripePaymentIntentId) {
    try {
      const intent = await stripe.paymentIntents.retrieve(order.stripePaymentIntentId, {
        expand: ["latest_charge.balance_transaction"],
      });
      const charge = intent.latest_charge;
      const balance = charge && typeof charge !== "string" ? charge.balance_transaction : null;
      if (balance && typeof balance !== "string" && balance.currency === "eur") return balance.fee;
    } catch (error) {
      console.warn("[FINANCE LEDGER] Stripe payment fee unavailable", {
        paymentIntentId: order.stripePaymentIntentId, error: error instanceof Error ? error.name : "unknown",
      });
    }
  }
  if (order.stripeChargeId) {
    try {
      const charge = await stripe.charges.retrieve(order.stripeChargeId, { expand: ["balance_transaction"] });
      const balance = charge.balance_transaction;
      if (balance && typeof balance !== "string" && balance.currency === "eur") return balance.fee;
    } catch (error) {
      console.warn("[FINANCE LEDGER] Stripe charge fee unavailable", {
        chargeId: order.stripeChargeId, error: error instanceof Error ? error.name : "unknown",
      });
    }
  }
  return undefined;
}

export async function readFinanceLedger(
  db: LedgerDb,
  period?: Period,
  voucherCheckouts?: ReturnType<typeof readVoucherCheckouts>,
) {
  const stripe = liveStripeAccountingClient();
  const accounting = stripe && Promise.all([
    db.order.findMany({
      where: { isTest: true, paymentProvider: "stripe" },
      select: { stripeChargeId: true, stripePaymentIntentId: true },
    }),
    db.tastingVoucher?.findMany({
      where: { checkout: { livemode: true }, OR: [{ isTest: true }, { totalCents: VOUCHER_TEST_AMOUNT_CENTS }] },
      select: { stripePaymentIntentId: true },
    }) ?? [],
  ]).then(([orders, vouchers]) => readStripeAccounting(stripe, {
    charges: new Set(orders.flatMap(({ stripeChargeId }) => stripeChargeId ? [stripeChargeId] : [])),
    intents: new Set([...orders, ...vouchers].flatMap(({ stripePaymentIntentId }) =>
      stripePaymentIntentId ? [stripePaymentIntentId] : [])),
  }, period)).catch((error: unknown) => {
    console.warn("[FINANCE LEDGER] Stripe accounting unavailable", { type: (error as Error).name });
    return null;
  });
  const range = period ? { gte: period.start, lt: period.endExclusive } : undefined;
  const paidOrLegacy = [
    { paidAt: range ?? { not: null } },
    { paidAt: null, status: { in: [...PAID_STATUSES] }, createdAt: range },
  ];
  const [orders, tastings] = await Promise.all([
    db.order.findMany({
      where: { isTest: false, OR: range ? [...paidOrLegacy, { refundedAt: range }] : paidOrLegacy },
      orderBy: [{ paidAt: "asc" }, { id: "asc" }],
      select: {
        id: true, quoteId: true, isTest: true, status: true, createdAt: true, paidAt: true,
        refundedAt: true, refundCents: true, countryCode: true, totalCents: true, subtotalCents: true,
        shippingCents: true, discountCents: true, vatCents: true, stripeFeeCents: true,
        stripePaymentIntentId: true, stripeChargeId: true, stripeCheckoutSessionId: true,
      },
    }),
    readTastingLedger(db, stripe, period, period && voucherCheckouts?.then((rows) =>
      paidVouchersInPeriod(rows, period.start, period.endExclusive).map((voucher) => ({
        paidAt: voucher.paidAt, totalCents: voucher.totalCents,
        checkout: { stripeSessionId: voucher.stripeCheckoutSessionId },
        stripePaymentIntentId: voucher.stripePaymentIntentId,
      })),
    )),
  ]);
  const ordersById = new Map(orders.map((order) => [order.id, order]));
  const tastingBySession = new Map(tastings.payments.map((payment) => [payment.sessionId, payment]));
  const tastingInputs = [...tastingBySession.values()].map((payment) => ({
    id: payment.sessionId,
    channel: payment.channel,
    createdAt: payment.paidAt,
    paidAt: payment.paidAt,
    totalCents: payment.grossCents,
    stripeCheckoutSessionId: payment.sessionId,
    stripePaymentIntentId: payment.intent,
    isTest: false,
  }));
  const fees = new Map<string, number>();
  if (stripe) {
    for (let index = 0; index < orders.length; index += 8) {
      await Promise.all(orders.slice(index, index + 8).map(async (order) => {
        if (!order.paidAt || (range && (order.paidAt < range.gte || order.paidAt >= range.lt))) return;
        const fee = await readOrderFee(stripe, order);
        if (fee !== undefined) fees.set(order.id, fee);
      }));
    }
  }
  const transactions = normalizeCommercialTransactions({
    orders: orders.map((order) => ({
      ...order,
      stripeFeeCents: fees.get(order.id) ?? (order.stripeFeeCents > 0 ? order.stripeFeeCents : null),
    })),
    vouchers: tastingInputs.filter((entry) => entry.channel === "voucher"),
    directTastings: tastingInputs.filter((entry) => entry.channel === "tasting"),
  });
  const monthlyOrders = transactions.flatMap((transaction) => {
    const order = ordersById.get(transaction.entityId);
    return transaction.entityType === "order" && order && (order.paidAt || PAID_STATUSES.some((status) => status === order.status))
      ? [{ ...order, resolvedStripeFeeCents: fees.get(order.id) }]
      : [];
  });
  const monthlyVouchers = transactions.flatMap((transaction) => {
    const payment = tastingBySession.get(transaction.entityId);
    if (transaction.entityType === "order" || !payment) return [];
    transaction.vatCents = payment.recordedVatCents;
    transaction.stripeFeeCents = payment.recordedStripeFeeCents;
    return [{ ...payment, totalCents: payment.grossCents }];
  });

  return {
    monthlyOrders, monthlyVouchers, transactions, ordersById,
    stripeAccounting: await accounting,
    recordedStripeTests: stripe ? historicalStripeTests(period) : [],
    unresolvedTastingPayments: tastings.unresolvedBookings,
    unresolvedTastingDates: tastings.unresolvedPaymentDates,
  };
}

type FinanceLedger = Awaited<ReturnType<typeof readFinanceLedger>>;

export function summarizeFinanceLedger(
  ledger: FinanceLedger,
  period: Period,
  overrides: Record<string, MonthlyFinanceOverride>,
  vatRatePercent: number,
) {
  const { transactions, ordersById } = ledger;
  const { start, endExclusive } = period;
  const management = computeDashboardFinance({ ...ledger, ...period, vatRatePercent, overrides });
  const economics = summarizeCommercialEconomics(transactions, start, endExclusive);
  const daily = new Map<string, { paidTransactions: number; revenueCents: number }>();
  const countries = new Map<string, { paidTransactions: number; revenueCents: number }>();
  const add = (map: typeof daily, key: string, amount: number) => {
    const row = map.get(key) ?? { paidTransactions: 0, revenueCents: 0 };
    row.paidTransactions++;
    row.revenueCents += amount;
    map.set(key, row);
  };
  for (const transaction of transactions) {
    if (!transaction.paidAt || transaction.paidAt < start || transaction.paidAt >= endExclusive) continue;
    const country = transaction.entityType === "order" ? ordersById.get(transaction.entityId)?.countryCode : null;
    add(daily, toRomeDateISO(transaction.paidAt), transaction.paidAmountCents);
    add(countries, country?.trim().toUpperCase() || "ND", transaction.paidAmountCents);
  }
  const legacy = ledger.monthlyOrders.filter((order) => !order.paidAt && order.createdAt >= start && order.createdAt < endExclusive);
  return {
    economics,
    management,
    managementAovCents: management.paidTransactions ? Math.round(management.revenueCents / management.paidTransactions) : 0,
    daily: [...daily].sort(([a], [b]) => a.localeCompare(b)).map(([date, row]) => ({ date, ...row })),
    revenueByCountry: [...countries].map(([country, row]) => ({ country, ...row })).sort((a, b) => b.revenueCents - a.revenueCents),
    legacyGrossCents: legacy.reduce((sum, order) => sum + order.totalCents, 0),
    legacyPaidOrders: legacy.length,
    unresolvedTastingPayments: ledger.unresolvedTastingDates.filter((date) => date >= start && date < endExclusive).length,
  };
}
