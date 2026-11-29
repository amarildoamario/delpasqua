import { parseCartSnapshot } from "@/lib/analytics/cartSnapshot";

export const CART_BALANCE_TYPES = ["add_to_cart", "remove_from_cart", "update_cart_quantity", "clear_cart", "cart_snapshot"] as const;

type CartEvent = { cartId?: string | null; createdAt: Date; type: string; data?: unknown };

export function summarizeCartBalances(events: readonly CartEvent[]) {
  const carts = new Map<string, { lastMutation: number; at: number; contents: ReturnType<typeof parseCartSnapshot> }>();
  let addedUnits = 0;
  let removedUnits = 0;
  let unquantifiedMutations = 0;
  for (const event of events) {
    if (!event.cartId || !CART_BALANCE_TYPES.some((type) => type === event.type)) continue;
    const { type, createdAt } = event;
    const data = (event.data ?? {}) as { qty?: number; delta?: number; lines?: unknown };
    const cart = carts.get(event.cartId) ?? { lastMutation: -Infinity, at: -Infinity, contents: null };
    if (type === "cart_snapshot") {
      if (+createdAt >= cart.at) {
        cart.at = +createdAt;
        cart.contents = parseCartSnapshot(data.lines);
      }
    } else {
      cart.lastMutation = Math.max(cart.lastMutation, +createdAt);
      const quantity = type === "update_cart_quantity" ? data.delta : data.qty;
      if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || Math.abs(quantity) > 10_000) {
        unquantifiedMutations++;
      } else if (type === "add_to_cart" || type === "update_cart_quantity") {
        addedUnits += Math.max(0, quantity);
        if (type === "update_cart_quantity") removedUnits += Math.max(0, -quantity);
      } else {
        removedUnits += Math.max(0, quantity);
      }
    }
    carts.set(event.cartId, cart);
  }
  const observed = [...carts.values()].flatMap((cart) => cart.contents && cart.at >= cart.lastMutation ? [cart.contents] : []);
  const priced = observed.filter((lines) => lines.every((line) => line.unitPriceCents !== null));
  return {
    trackedCarts: carts.size,
    cartsWithFinalSnapshot: observed.length,
    cartsWithPricedFinalSnapshot: priced.length,
    finalObservedUnits: observed.length ? observed.flat().reduce((total, line) => total + line.qty, 0) : null,
    finalObservedListValueCents: priced.length
      ? priced.flat().reduce((total, line) => total + line.qty * (line.unitPriceCents ?? 0), 0) : null,
    addedUnits,
    removedUnits,
    unquantifiedMutations,
  };
}
