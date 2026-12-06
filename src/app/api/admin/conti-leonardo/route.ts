export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { prisma } from "@/lib/server/prisma";
import { requireAdminApi } from "@/lib/server/adminAuth";
import { getStoreSettings } from "@/lib/server/settings";
import { readFinanceLedger } from "@/lib/server/financeLedger";
import { computeDashboardFinance } from "@/lib/server/dashboardFinance";
import { metricsMonthKey } from "@/lib/server/salesMetrics";
import { TASTING_VAT_PERCENT } from "@/lib/server/tastingVat";
import { NextResponse } from "next/server";

export async function GET(req: Request) {
  const guard = await requireAdminApi(req, { csrf: false });
  if (!guard.ok) return guard.response;

  try {
    const [settings, overridesRow, ledger] = await Promise.all([
      getStoreSettings(),
      prisma.setting.findUnique({ where: { key: "leonardo_conti_data" } }),
      readFinanceLedger(prisma),
    ]);
    const vatRate = settings.vatRatePercent;
    const overrides = overridesRow ? JSON.parse(overridesRow.value) : {};
    const { monthsDbTotals } = computeDashboardFinance({
      ...ledger,
      // The Accounts page displays the complete automatic ledger by month.
      overrides: {},
      vatRatePercent: vatRate,
      start: new Date(0),
      endExclusive: new Date(),
    });
    const refundsByMonth = new Map<string, number>();
    for (const transaction of ledger.transactions) {
      if (!transaction.refundedAt || !transaction.refundCents) continue;
      const month = metricsMonthKey(transaction.refundedAt);
      refundsByMonth.set(month, (refundsByMonth.get(month) ?? 0) + transaction.refundCents);
    }
    const months = new Set([...Object.keys(monthsDbTotals), ...refundsByMonth.keys()]);
    const monthsData = Object.fromEntries([...months].map((month) => {
      const row = monthsDbTotals[month];
      const orderCount = (row?.payments ?? 0) - (row?.tastingPayments ?? 0);
      return [month, {
        autoGrossCents: row?.gross ?? 0,
        autoShippingCents: row?.shipping ?? 0,
        autoVatCents: row?.vat ?? 0,
        autoStripeFeeCents: row?.stripe ?? 0,
        orderCount,
        tastingCount: row?.tastingPayments ?? 0,
        autoTastingGrossCents: row?.tastingGross ?? 0,
        autoTastingVatCents: row?.tastingVat ?? 0,
        autoLeonardoShareCents: row?.leonardo ?? 0,
        leonardoShareCents: overrides[month]?.manualGrossCents !== undefined
          ? Math.round(overrides[month].manualGrossCents * 0.1)
          : row?.leonardo ?? 0,
        recordedOrderRefundCents: refundsByMonth.get(month) ?? 0,
      }];
    }));

    return guard.attach(
      NextResponse.json(
        {
          ok: true,
          vatRate,
          tastingVatRate: TASTING_VAT_PERCENT,
          unresolvedTastingPayments: ledger.unresolvedTastingPayments,
          monthsData,
          overrides,
          hierarchy: ["manual", "stripe", "database", "estimate"],
        },
        { headers: { "Cache-Control": "no-store" } },
      )
    );
  } catch (error) {
    console.error("[CONTI LEONARDO GET ERROR]", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const guard = await requireAdminApi(req, { csrf: true });
  if (!guard.ok) return guard.response;

  try {
    const json = await req.json().catch(() => null);
    if (!json || typeof json.overrides !== "object") {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }

    const { overrides } = json;

    await prisma.setting.upsert({
      where: { key: "leonardo_conti_data" },
      update: { value: JSON.stringify(overrides) },
      create: { key: "leonardo_conti_data", value: JSON.stringify(overrides) },
    });

    return guard.attach(NextResponse.json({ ok: true }));
  } catch (error) {
    console.error("[CONTI LEONARDO POST ERROR]", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
