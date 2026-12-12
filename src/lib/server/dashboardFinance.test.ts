import assert from "node:assert/strict";
import test from "node:test";
import { computeDashboardFinance } from "./dashboardFinance";
import { readFinanceLedger, summarizeFinanceLedger } from "./financeLedger";
import { historicalStripeTests, readStripeBankMovements, summarizeStripeBalance } from "./stripeAccounting";

const start = new Date("2026-10-27T23:00:00.000Z"); // 2026-10-28 00:00 Europe/Rome
const endExclusive = new Date("2026-11-27T23:00:00.000Z"); // 2026-11-28 00:00 Europe/Rome

const sampleOrder = {
  createdAt: new Date("2026-11-16T10:00:00.000Z"),
  totalCents: 30000,
  subtotalCents: 30000,
  shippingCents: 0,
  vatCents: 1154,
  stripeFeeCents: 475,
};

const sampleVoucher = {
  paidAt: new Date("2026-11-27T12:00:00.000Z"),
  totalCents: 7000,
};

test("computeDashboardFinance does not double-count vouchers when monthly override exists", () => {
  const result = computeDashboardFinance({
    monthlyOrders: [sampleOrder],
    monthlyVouchers: [sampleVoucher],
    overrides: {
      "2026-11": {
        manualGrossCents: 37000,
        manualGlsCents: 0,
        manualVatCents: 1154,
        manualStripeFeeCents: 475,
      },
    },
    vatRatePercent: 4,
    start,
    endExclusive,
  });

  assert.equal(result.revenueCents, 37000);
  assert.equal(result.leonardoCents, 3700);
  assert.equal(result.netCents, 37000 - 475 - 1154 - 0 - 3700);
});

test("computeDashboardFinance includes vouchers in both gross and net when no override exists", () => {
  const result = computeDashboardFinance({
    monthlyOrders: [sampleOrder],
    monthlyVouchers: [sampleVoucher],
    overrides: {},
    vatRatePercent: 4,
    start,
    endExclusive,
  });

  assert.equal(result.revenueCents, 37000);
  assert.equal(result.leonardoCents, 3700);
  // Voucher VAT = 10% included on 7000 -> 636; Voucher Stripe estimate = round(7000 * 0.015 + 25) = 130
  assert.equal(result.vatCents, 1154 + 636);
  assert.equal(result.stripeCents, 475 + 130);
  assert.equal(result.netCents, 37000 - (475 + 130) - (1154 + 636) - 3700);
});

test("computeDashboardFinance prorates monthly override accurately for partial-month ranges", () => {
  const partialEnd = new Date("2026-11-20T23:00:00.000Z");
  const result = computeDashboardFinance({
    monthlyOrders: [sampleOrder],
    monthlyVouchers: [sampleVoucher],
    overrides: {
      "2026-11": {
        manualGrossCents: 37000,
      },
    },
    vatRatePercent: 4,
    start,
    endExclusive: partialEnd,
  });

  assert.equal(result.revenueCents, 30000);
});

test("financial ledger includes a cross-period shop payment and always tracks automatic revenue", async () => {
  const period = { start: new Date("2026-11-07T23:00Z"), endExclusive: new Date("2026-11-28T23:00Z") };
  const quote = {
    ...sampleOrder, id: "quote-order", quoteId: "quote", status: "CONSEGNATO", isTest: false,
    paidAt: sampleOrder.createdAt, countryCode: "IT", refundCents: 0,
  };
  const shop = {
    ...quote, id: "shop", quoteId: null, status: "PAGATO",
    createdAt: new Date("2026-11-07T12:00Z"), paidAt: new Date("2026-11-28T12:52Z"),
    totalCents: 6490, subtotalCents: 5500, shippingCents: 990, vatCents: 212,
    stripeFeeCents: 0, stripePaymentIntentId: "pi_shop",
  };
  const refundedOrder = {
    ...shop, id: "previous", stripePaymentIntentId: "pi_previous", paidAt: new Date("2026-11-06T13:00Z"),
    refundedAt: new Date("2026-11-25T13:00Z"), refundCents: 1900,
  };
  const db = {
    order: { findMany: async () => [quote, shop, { ...shop, id: "retry" }, refundedOrder] },
    tastingVoucher: { findMany: async () => [
      { ...sampleVoucher, checkout: { stripeSessionId: "cs_live_voucher" } },
    ] },
  } as unknown as Parameters<typeof readFinanceLedger>[0];
  // Legacy manualGrossCents in stored settings must never freeze revenue or Quota Leonardo.
  const overrides = { "2026-11": { manualGrossCents: 37000, manualGlsCents: 0 } };
  const summarize = async () => summarizeFinanceLedger(await readFinanceLedger(db, period), period, overrides, 4);
  const result = await summarize();
  assert.deepEqual(await summarize(), result);
  assert.equal(result.economics.grossPaymentsCents, 43490);
  assert.equal(result.economics.paidTransactions, 3);
  assert.equal(result.economics.averageTransactionCents, 14497);
  assert.equal(result.economics.refundsInPeriodCents, 1900);
  assert.equal(result.economics.netCashCents, 41590);
  assert.equal(result.economics.fiscalBreakdown.stripeFeeCents, null);
  assert.equal(result.economics.fiscalBreakdown.refundCoverage, "orders_only");
  assert.equal(result.management.automaticGrossCents, 43490);
  assert.equal(result.management.revenueCents, 43490);
  assert.equal(result.management.leonardoCents, 4349);
  assert.equal(result.management.shippingCents, 0);
  assert.equal(result.managementAovCents, 14497);
  const fullMonth = { start: new Date("2026-10-31T23:00Z"), endExclusive: new Date("2026-11-30T23:00Z") };
  const whole = summarizeFinanceLedger(await readFinanceLedger(db, fullMonth), fullMonth, overrides, 4);
  assert.equal(whole.management.revenueCents, 49980);
  assert.deepEqual(result.revenueByCountry.map(({ country, revenueCents }) => [country, revenueCents]), [["IT", 36490], ["ND", 7000]]);
  assert.equal(result.daily.at(-1)?.revenueCents, 6490);
});

test("the Stripe transfer export changes fees and Leonardo's credit without changing sales", () => {
  const stripeAccounting = [
    ...historicalStripeTests(),
    ...[
      { at: sampleOrder.createdAt, collectedCents: 30000, feeCents: 475 },
      { at: sampleVoucher.paidAt, collectedCents: 7000, feeCents: 130 },
      { at: new Date("2026-11-28T12:52:00Z"), collectedCents: 6490, feeCents: 122 },
    ].map((row) => ({ ...row, debitCents: 0, netCents: row.collectedCents - row.feeCents, testCents: 0 })),
  ];
  const result = computeDashboardFinance({
    monthlyOrders: [
      sampleOrder,
      { ...sampleOrder, createdAt: new Date("2026-11-28T12:52:00Z"), totalCents: 6490, stripeFeeCents: 122 },
    ],
    monthlyVouchers: [sampleVoucher],
    stripeAccounting,
    overrides: { "2026-11": { manualStripeFeeCents: 475 } },
    vatRatePercent: 4,
    start: new Date("2026-01-01T00:00:00Z"),
    endExclusive: new Date("2027-01-01T00:00:00Z"),
  });
  assert.equal(result.revenueCents, 43490);
  assert.equal(result.paidTransactions, 3);
  assert.equal(result.stripeCents, 805);
  assert.equal(result.testReimbursementCents, 152);
  assert.equal(result.leonardoCents, 4501);
  assert.equal(result.monthsDbTotals["2026-05"].testReimbursement, 52);
  const stripeGross = Object.values(result.monthsDbTotals).reduce((sum, month) => sum + month.stripeCollected, 0);
  assert.equal(stripeGross, 43642);
  assert.equal(stripeGross - result.stripeCents, 42837);
  assert.equal(Object.values(result.monthsDbTotals).reduce((sum, month) => sum + month.stripeNet, 0), 42837);
  assert.equal(result.netCents, 43490 - 805 - result.vatCents - 4349);
});

test("Stripe refunds and standalone charges appear at movement date without duplicating fees", () => {
  const trial = {
    id: "txn_trial", type: "charge", reporting_category: "charge", source: "ch_known",
    created: 1795824000, currency: "eur", amount: 50, fee: 26, net: 24,
  } as const;
  const refund = {
    ...trial, id: "txn_refund", type: "refund", reporting_category: "refund", amount: -20, fee: 0, net: -20,
  } as const;
  const fee = {
    ...trial, id: "txn_fee", type: "stripe_fee", reporting_category: "stripe_fee", source: null,
    amount: -100, fee: 0, net: -100,
  } as const;
  const paymentDebit = {
    ...fee, id: "txn_debit", type: "stripe_balance_payment_debit", reporting_category: "other",
  } as const;
  const rows = summarizeStripeBalance([trial, trial, refund, fee, paymentDebit, { ...trial, id: "txn_usd", currency: "usd" }], {
    charges: new Set(["ch_known"]), intents: new Set(),
  });
  assert.equal(rows.reduce((sum, row) => sum + row.collectedCents, 0), 50);
  assert.equal(rows.reduce((sum, row) => sum + row.feeCents, 0), 126);
  assert.equal(rows.reduce((sum, row) => sum + row.debitCents, 0), 100);
  assert.equal(rows.reduce((sum, row) => sum + row.testCents, 0), 30);
});

test("the Stripe payout uses every settled row and excludes the payout transfer itself", async () => {
  const sent = {
    id: "po_report", livemode: true, automatic: true, currency: "eur", amount: 42837, status: "paid",
    created: 1796100000, arrival_date: 1796272800, reconciliation_status: "completed",
  };
  const stripe = {
    payouts: {
      async *list() {
        yield sent;
        yield { ...sent, id: "po_debit", amount: -100, status: "in_transit", reconciliation_status: "in_progress" };
        yield { ...sent, id: "po_test", livemode: false };
      },
    },
    balanceTransactions: {
      async *list({ payout }: { payout: string }) {
        assert.equal(payout, sent.id);
        for (const net of [26, 24, 29525, 24, 6870, 6368]) yield { type: "charge", currency: "eur", net };
        yield { type: "payout", currency: "eur", net: -42837 };
      },
    },
  } as unknown as Parameters<typeof readStripeBankMovements>[0];
  const movements = await readStripeBankMovements(stripe);
  assert.deepEqual(movements?.map(({ id, amountCents, reconciledCents }) => [id, amountCents, reconciledCents]), [
    ["po_report", 42837, 42837],
    ["po_debit", -100, null],
  ]);
});
