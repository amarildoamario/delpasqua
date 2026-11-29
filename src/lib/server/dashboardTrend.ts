import type { OrderStatus, PrismaClient } from "@/generated/prisma";
import type { TrafficScope } from "@/lib/analytics/traffic";
import { closedCheckoutWhere } from "./checkoutMetrics";
import { toRomeDateISO } from "./metricsAnalyticsV6";
import type { summarizeVoucherCheckouts } from "./voucherMetrics";

type TrendRow = {
  day: string;
  orders: number;
  paidOrders: number;
  paidGrossCents: number;
  closedCheckouts: number;
  excludedCheckouts: number;
};

export async function readDashboardTrend(
  db: Pick<PrismaClient, "order">,
  start: Date,
  endExclusive: Date,
  market: string | null,
  paidStatuses: readonly OrderStatus[],
  vouchers?: ReturnType<typeof summarizeVoucherCheckouts>,
  traffic: TrafficScope = "commercial",
  closedByCreationDay?: readonly { day: string; closed: number; internal: number }[],
) {
  const country = market ? { countryCode: market } : {};
  const paid = { in: [...paidStatuses] };
  const [orders, closed, excluded] = await Promise.all([
    db.order.findMany({
      where: {
        ...country,
        createdAt: { gte: start, lt: endExclusive },
        isTest: false,
        OR: [{ orderNumber: { not: null } }, { status: paid }],
      },
      select: { createdAt: true, orderNumber: true, status: true, totalCents: true },
    }),
    closedByCreationDay ? Promise.resolve([]) : db.order.findMany({
      where: { ...closedCheckoutWhere(start, endExclusive, traffic), ...country },
      select: { createdAt: true },
    }),
    !closedByCreationDay && traffic === "all" ? db.order.findMany({
      where: { ...closedCheckoutWhere(start, endExclusive, "internal"), ...country },
      select: { createdAt: true },
    }) : Promise.resolve([]),
  ]);

  const rows = new Map<string, TrendRow>();
  function rowFor(day: string) {
    const existing = rows.get(day);
    if (existing) return existing;
    const row = { day, orders: 0, paidOrders: 0, paidGrossCents: 0, closedCheckouts: 0, excludedCheckouts: 0 };
    rows.set(day, row);
    return row;
  }

  for (const order of orders) {
    const row = rowFor(toRomeDateISO(order.createdAt));
    if (order.orderNumber !== null) row.orders++;
    if (paidStatuses.includes(order.status)) {
      row.paidOrders++;
      row.paidGrossCents += order.totalCents;
    }
  }
  for (const checkout of closed) rowFor(toRomeDateISO(checkout.createdAt)).closedCheckouts++;
  for (const checkout of excluded) rowFor(toRomeDateISO(checkout.createdAt)).excludedCheckouts++;
  for (const date of closedByCreationDay ?? []) {
    const row = rowFor(date.day);
    row.closedCheckouts = date.closed;
    if (traffic === "all") row.excludedCheckouts = date.internal;
  }
  if (!market && vouchers) {
    for (const voucher of vouchers.paid) {
      const row = rowFor(toRomeDateISO(voucher.paidAt));
      row.orders++;
      row.paidOrders++;
      row.paidGrossCents += voucher.totalCents;
    }
    if (!closedByCreationDay) for (const checkout of vouchers.closed) rowFor(toRomeDateISO(checkout.createdAt)).closedCheckouts++;
  }

  return [...rows.values()].sort((a, b) => a.day.localeCompare(b.day));
}
