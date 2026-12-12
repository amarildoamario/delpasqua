import Stripe from "stripe";
import type { PrismaClient } from "@/generated/prisma";
import { z } from "zod";
import type { StripeBankMovement } from "../contiLeonardo";
import { databasePolicy } from "./databaseSafety.mjs";

type Period = { start: Date; endExclusive: Date };
type BalanceRow = Pick<Stripe.BalanceTransaction,
  "id" | "source" | "type" | "reporting_category" | "created" | "currency" | "amount" | "fee" | "net">;
type TestPayments = { charges: ReadonlySet<string>; intents: ReadonlySet<string> };

// Live card payments identified by Leonardo in the Stripe transfer export.
// The Stripe charge ID also identifies refunds for trials older than the shop records.
const historicalTests = [
  { charge: "ch_3TbdhfRo8s7gPfsQ0qSMTPXQ", at: new Date("2026-05-27T09:24:00Z"), cents: 52, fee: 26 },
  { charge: "ch_3UZYV0Ro8s7gPfsQ07zVAcDz", at: new Date("2026-11-08T15:59:00Z"), cents: 50, fee: 26 },
  { charge: "ch_3UgCNBRo8s7gPfsQ0YW9HNXE", at: new Date("2026-11-26T23:46:00Z"), cents: 50, fee: 26 },
];
const historicalChargeIds = new Set(historicalTests.map(({ charge }) => charge));
const refunds = new Set(["refund", "payment_refund", "refund_failure", "payment_failure_refund", "payment_reversal"]);
const standaloneFees = new Set(["stripe_fee", "stripe_fx_fee", "tax_fee", "network_cost", "fee_credit"]);
const bankMovements = new Set(["payout", "payout_cancel", "payout_failure"]);
export const stripePayoutEvents = [
  "payout.created", "payout.updated", "payout.paid", "payout.canceled", "payout.failed", "payout.reconciliation_completed",
];
const storedMovementSchema = z.object({
  id: z.string().regex(/^po_[A-Za-z0-9]+$/),
  createdAt: z.iso.datetime(),
  arrivalDate: z.iso.datetime(),
  amountCents: z.number().int(),
  status: z.string(),
  reconciledCents: z.number().int().nullable(),
});

export type StripeAccountingEntry = {
  at: Date;
  collectedCents: number;
  feeCents: number;
  debitCents: number;
  netCents: number;
  testCents: number;
};

export function liveStripeAccountingClient() {
  const key = process.env.STRIPE_SECRET_KEY;
  return key && /^(sk|rk)_live_/.test(key) && databasePolicy().mode === "deployed-production"
    ? new Stripe(key, { apiVersion: "2026-01-28.clover", timeout: 8000, maxNetworkRetries: 1 })
    : null;
}

function objectId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id;
}

export function summarizeStripeBalance(rows: readonly BalanceRow[], test: TestPayments): StripeAccountingEntry[] {
  const seen = new Set<string>();
  const chargeToIntent = new Map<string, string>();
  for (const { source } of rows) {
    if (!source || typeof source === "string" || source.object !== "charge") continue;
    const intent = objectId(source.payment_intent);
    if (intent) chargeToIntent.set(source.id, intent);
  }
  return rows.flatMap((row) => {
    if (row.currency !== "eur" || seen.has(row.id)) return [];
    seen.add(row.id);
    const charge = row.type === "charge" || row.type === "payment";
    const refund = refunds.has(row.type) || row.reporting_category === "refund";
    const source = row.source;
    const expanded = source && typeof source !== "string" ? source : null;
    const chargeId = expanded?.object === "refund" ? objectId(expanded.charge) : objectId(source);
    const intent = expanded && (expanded.object === "charge" || expanded.object === "refund")
      ? objectId(expanded.payment_intent) : undefined;
    const linkedIntent = intent ?? (chargeId ? chargeToIntent.get(chargeId) : undefined);
    const isTrial = (chargeId && (historicalChargeIds.has(chargeId) || test.charges.has(chargeId)))
      || (linkedIntent && test.intents.has(linkedIntent))
      || (expanded?.object === "charge" && expanded.metadata?.orderType === "test");
    const standaloneFee = standaloneFees.has(row.reporting_category) || standaloneFees.has(row.type);
    const stripeBalanceDebit = row.type === "stripe_balance_payment_debit"
      || row.type === "stripe_balance_payment_debit_reversal";
    return [{
      at: new Date(row.created * 1000),
      collectedCents: charge ? row.amount : 0,
      feeCents: row.fee + (standaloneFee ? -row.amount : 0),
      // Invoice settlement can cover fees Stripe already recorded. Show it as a balance movement.
      debitCents: stripeBalanceDebit ? -row.amount : 0,
      netCents: bankMovements.has(row.type) ? 0 : row.net,
      testCents: isTrial && (charge || refund) ? row.amount : 0,
    }];
  });
}

export function historicalStripeTests(period?: Period): StripeAccountingEntry[] {
  return historicalTests
    .filter(({ at }) => !period || (at >= period.start && at < period.endExclusive))
    .map(({ at, cents, fee }) => ({
      at, collectedCents: cents, feeCents: fee, debitCents: 0, netCents: cents - fee, testCents: cents,
    }));
}

export async function readStripeAccounting(stripe: Stripe | null, test: TestPayments, period?: Period) {
  if (!stripe) return null;
  try {
    const rows: BalanceRow[] = [];
    const created = period && {
      gte: Math.ceil(+period.start / 1000),
      lt: Math.ceil(+period.endExclusive / 1000),
    };
    for await (const row of stripe.balanceTransactions.list({
      currency: "eur", created, expand: ["data.source"], limit: 100,
    })) {
      rows.push(row);
    }
    return summarizeStripeBalance(rows, test);
  } catch (error) {
    console.warn("[STRIPE ACCOUNTING] Balance history unavailable", { type: (error as Error).name });
    return null;
  }
}

export function stripeBankMovement(payout: Stripe.Payout, reconciledCents: number | null = null): StripeBankMovement {
  return {
    id: payout.id,
    createdAt: new Date(payout.created * 1000).toISOString(),
    arrivalDate: new Date(payout.arrival_date * 1000).toISOString(),
    amountCents: payout.amount,
    status: payout.status,
    reconciledCents,
  };
}

export async function readRecordedBankMovements(db: Pick<PrismaClient, "stripeWebhookEvent">) {
  const rows = await db.stripeWebhookEvent.findMany({
    where: { type: { in: stripePayoutEvents }, livemode: true, outcome: "processed" },
    select: { payloadSnippet: true },
    orderBy: [{ created: "desc" }, { receivedAt: "desc" }],
  });
  const latest = new Map<string, StripeBankMovement>();
  for (const { payloadSnippet } of rows) {
    if (!payloadSnippet) continue;
    try {
      const { payout } = JSON.parse(payloadSnippet);
      const result = storedMovementSchema.safeParse(payout);
      if (result.success && !latest.has(result.data.id)) latest.set(result.data.id, result.data);
    } catch { /* Older events may contain a truncated payload. */ }
  }
  return [...latest.values()].sort((first, second) => second.createdAt.localeCompare(first.createdAt));
}

export async function readStripeBankMovements(stripe: Stripe | null): Promise<StripeBankMovement[] | null> {
  if (!stripe) return null;
  try {
    const payouts: Stripe.Payout[] = [];
    for await (const payout of stripe.payouts.list({ limit: 100 })) {
      if (payout.livemode && payout.currency === "eur") payouts.push(payout);
    }
    const result: StripeBankMovement[] = [];
    for (let offset = 0; offset < payouts.length; offset += 5) {
      const batch = await Promise.all(payouts.slice(offset, offset + 5).map(async (payout) => {
        let reconciledCents: number | null = null;
        if (payout.automatic && payout.reconciliation_status === "completed" &&
            (payout.status === "paid" || payout.status === "in_transit")) {
          try {
            let total = 0;
            for await (const row of stripe.balanceTransactions.list({ payout: payout.id, limit: 100 })) {
              if (row.currency !== payout.currency || bankMovements.has(row.type)) continue;
              total += row.net;
            }
            reconciledCents = total;
          } catch (error) {
            console.warn("[STRIPE ACCOUNTING] Payout details unavailable", { type: (error as Error).name });
          }
        }
        return stripeBankMovement(payout, reconciledCents);
      }));
      result.push(...batch);
    }
    return result;
  } catch (error) {
    console.warn("[STRIPE ACCOUNTING] Payout list unavailable", { type: (error as Error).name });
    return null;
  }
}
