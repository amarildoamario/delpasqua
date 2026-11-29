import type { readCommerceInsights } from "./commerceInsights";

export function dashboardCommerceFunnel({ sessionFunnel, checkoutCohort }: Awaited<ReturnType<typeof readCommerceInsights>>) {
  return {
    sessions: sessionFunnel.sessions,
    shop: sessionFunnel.shopSessions,
    product: sessionFunnel.productDetailSessions,
    cart: sessionFunnel.addToCartSessions,
    checkout: checkoutCohort.storefrontSessionsWithStripeCheckout,
    purchase: sessionFunnel.purchasingSessions,
  };
}
