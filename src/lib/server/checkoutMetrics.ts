import type { Prisma } from "@/generated/prisma";
import type { TrafficScope } from "@/lib/analytics/traffic";
import { checkoutAudienceWhere } from "./checkoutAudience";

// A cancellation remains an observed checkout exit after Stripe expires the
// session. Use the order history as well as the latest status, once per order.
export function closedCheckoutWhere(
  start: Date,
  endExclusive: Date,
  audience: TrafficScope = "commercial",
): Prisma.OrderWhereInput {
  return {
    createdAt: { gte: start, lt: endExclusive },
    isTest: false,
    orderNumber: null,
    stripeCheckoutSessionId: { not: null },
    paidAt: null,
    AND: [checkoutAudienceWhere(audience)],
    OR: [
      {
        status: { in: ["ANNULLATO", "SCADUTO", "FALLITO"] },
        updatedAt: { lt: endExclusive },
      },
      {
        events: {
          some: {
            createdAt: { gte: start, lt: endExclusive },
            OR: [
              { type: { in: ["ORDER_CANCELED", "ORDER_EXPIRED"] } },
              { toStatus: { in: ["ANNULLATO", "SCADUTO", "FALLITO"] } },
            ],
          },
        },
      },
    ],
  };
}
