import { setRequestLocale } from 'next-intl/server';
import { Link } from "@/i18n/routing";
import Image from "next/image";
import Stripe from "stripe";
import { formatMoney } from "@/lib/money";
import { storedCheckoutPayment, storedCheckoutPaymentItem } from "@/lib/server/checkoutPayment";
import { getTranslations } from "next-intl/server";

import SuccessAutoRefresh from "./SuccessAutoRefresh";
import { prisma } from "@/lib/server/prisma";
import type * as Prisma from "@/generated/prisma/client";
import ClearCartOnSuccess from "./ClearCartOnSuccess";
import Footer from "@/components/Footer";
import { isUniformProductImage } from "@/lib/productImageFit";

// ✅ aggiunti per fallback immagini
import { readCatalog } from "@/lib/server/catalog";
import type { Product } from "@/lib/shopTypes";

type OrderWithItems = Prisma.Prisma.OrderGetPayload<{ include: { items: true } }>;
type Item = OrderWithItems["items"][number];

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function getStripeOrNull() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || !key.startsWith("sk_")) return null;
  return new Stripe(key, { apiVersion: "2026-01-28.clover" as never });
}

function getOne(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0] : v;
}

function inferPaymentMethodLabel(methodTypes: string[] | null | undefined) {
  const types = (methodTypes ?? []).map((x) => x.toLowerCase());
  if (types.includes("customer_balance")) return "Bonifico / Bank transfer";
  if (types.includes("us_bank_account")) return "Bonifico bancario";
  if (types.includes("sepa_debit")) return "Addebito SEPA (non immediato)";
  if (types.includes("bank_transfer")) return "Bonifico / Bank transfer";
  if (types.includes("card")) return "Carta";
  if (types.includes("paypal")) return "PayPal";
  return types.length ? types.join(", ") : "—";
}

function isLikelyDelayed(methodTypes: string[] | null | undefined, paymentStatus?: string | null) {
  const status = (paymentStatus ?? "").toLowerCase();
  if (status === "paid") return false;

  if (status === "unpaid" || status === "processing" || status === "requires_payment_method") {
    return true;
  }

  const types = (methodTypes ?? []).map((x) => x.toLowerCase());
  if (types.includes("customer_balance")) return true;
  if (types.includes("us_bank_account")) return true;
  if (types.includes("sepa_debit")) return true;
  if (types.includes("bank_transfer")) return true;

  return false;
}

function formatDateTime(d: Date | string | null | undefined, locale: string) {
  if (!d) return null;
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleString(locale === "us" ? "en-US" : locale);
}

function sumQty(items: Item[]) {
  return items.reduce((s, it) => s + (it.qty ?? 0), 0);
}

/** -------------------- PAYMENT METHOD (REAL USED) -------------------- **/

function titleCase(s: string) {
  return s
    .replace(/_/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

function formatPaymentMethodLabelFromStripe(paymentIntent: Stripe.PaymentIntent | unknown): string | null {
  const pi = paymentIntent as Stripe.PaymentIntent;
  const pm = pi?.payment_method as Stripe.PaymentMethod;
  const pmd = pi?.latest_charge ? (pi.latest_charge as Stripe.Charge).payment_method_details : undefined;

  if (pm?.type === "card") {
    const brand = pm.card?.brand ? titleCase(pm.card.brand) : "Carta";
    const last4 = pm.card?.last4 ? `•••• ${pm.card.last4}` : "";
    return `${brand} ${last4}`.trim();
  }
  if (pmd?.type === "card") {
    const brand = pmd.card?.brand ? titleCase(pmd.card.brand) : "Carta";
    const last4 = pmd.card?.last4 ? `•••• ${pmd.card.last4}` : "";
    return `${brand} ${last4}`.trim();
  }

  if (pm?.type === "paypal" || pmd?.type === "paypal") return "PayPal";
  if (pm?.type === "link" || pmd?.type === "link") return "Link";

  if (pm?.type === "sepa_debit") {
    const last4 = pm.sepa_debit?.last4 ? `•••• ${pm.sepa_debit.last4}` : "";
    return `Addebito SEPA ${last4}`.trim();
  }
  if (pmd?.type === "sepa_debit") {
    const last4 = pmd.sepa_debit?.last4 ? `•••• ${pmd.sepa_debit.last4}` : "";
    return `Addebito SEPA ${last4}`.trim();
  }

  const map: Record<string, string> = {
    ideal: "iDEAL",
    bancontact: "Bancontact",
    giropay: "Giropay",
    eps: "EPS",
    sofort: "Sofort",
    klarna: "Klarna",
    afterpay_clearpay: "Afterpay / Clearpay",
    affirm: "Affirm",
    alipay: "Alipay",
    wechat_pay: "WeChat Pay",
    revolut_pay: "Revolut Pay",
    blik: "BLIK",
    p24: "Przelewy24",
    boleto: "Boleto",
    oxxo: "OXXO",
    pix: "Pix",
    grabpay: "GrabPay",
    paynow: "PayNow",
    promptpay: "PromptPay",
    customer_balance: "Bonifico / Bank transfer",
    bank_transfer: "Bonifico / Bank transfer",
  };

  const typeFromPm: string | undefined = pm?.type;
  if (typeFromPm) return map[typeFromPm] ?? titleCase(typeFromPm);

  const typeFromPmd: string | undefined = pmd?.type;
  if (typeFromPmd) return map[typeFromPmd] ?? titleCase(typeFromPmd);

  return null;
}

/** ------------------------------------------------------------------- **/

async function CheckoutSuccessPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams:
  | Record<string, string | string[] | undefined>
  | Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "Cart" });
  const tp = await getTranslations({ locale, namespace: "Products" });
  const sp = await Promise.resolve(searchParams);
  const sessionId = getOne(sp.session_id);

  const catalog = (await readCatalog()) as unknown as Product[];

  const order = sessionId ? await prisma.order.findUnique({
    where: { stripeCheckoutSessionId: sessionId }, include: { items: true },
  }) : null;

  let stripeSession: Stripe.Checkout.Session | null = null;
  let paymentMethodTypes: string[] | null | undefined;
  let stripePaymentStatus: string | null = null;

  // ✅ metodo reale “live” (se non ancora salvato)
  let realMethodLabelFromStripe: string | null = null;

  const stripe = order && sessionId ? getStripeOrNull() : null;
  if (sessionId && stripe) {
    try {
      stripeSession = await stripe.checkout.sessions.retrieve(sessionId, {
        expand: ["payment_intent"],
      });

      stripePaymentStatus = stripeSession.payment_status ?? null;

      paymentMethodTypes =
        stripeSession.payment_method_types ??
        (typeof stripeSession.payment_intent === "object"
          ? ((stripeSession.payment_intent as Stripe.PaymentIntent)?.payment_method_types as string[] | undefined)
          : undefined);

      // ✅ recupero PaymentIntent completo con payment_method espanso => metodo USATO
      const piId =
        typeof stripeSession.payment_intent === "string"
          ? stripeSession.payment_intent
          : (stripeSession.payment_intent as Stripe.PaymentIntent)?.id ?? null;

      if (piId) {
        const pi = await stripe.paymentIntents.retrieve(piId, {
          expand: ["payment_method", "latest_charge"],
        });

        realMethodLabelFromStripe = formatPaymentMethodLabelFromStripe(pi);
      }
    } catch {
      // ignore
    }
  }

  if (!order) {
    return (
      <>
        <main className="min-h-[70vh] bg-gradient-to-b from-neutral-50 to-white">
          <div className="mx-auto max-w-4xl px-4 py-12">
            <div className="rounded-3xl border border-neutral-200 bg-white p-8 shadow-sm">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-semibold text-neutral-900">{t("cancel.order_details_unavailable")}</h1>
                  <p className="mt-2 text-sm text-neutral-600">
                    {t("commerce.unconfirmed")}
                  </p>
                </div>
              </div>

              <div className="mt-6">
                <Link
                  href="/shop"
                  className="inline-flex items-center justify-center rounded-xl bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:opacity-90"
                >
                  {t("page.back_to_shop")}
                </Link>
              </div>
            </div>
          </div>
        </main>
        <Footer />
      </>
    );
  }

  const payment = storedCheckoutPayment(order.paymentPricing);
  const formatAmount = (cents: number) => formatMoney(cents, payment?.currency ?? "EUR", locale);
  const isPaid = !!order.paidAt || order.status === "PAGATO";
  const shouldClearCart = isPaid || (stripePaymentStatus ?? "").toLowerCase() === "paid";

  // ✅ METODO:
  // 1) DB (salvato dal webhook) 2) live Stripe (PI.payment_method) 3) inferenza methodTypes
  const methodLabel =
    ((order as Record<string, unknown>).paymentMethod as string | null | undefined) ??
    realMethodLabelFromStripe ??
    inferPaymentMethodLabel(paymentMethodTypes);

  const delayed = isLikelyDelayed(paymentMethodTypes, stripePaymentStatus);
  const maxAutoSeconds = delayed ? 120 : 20; // delayed = aspettati più tempo
  const qtyTotal = sumQty(order.items);

  const statusPillClass = isPaid
    ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
    : "bg-amber-50 text-amber-800 ring-1 ring-amber-200";

  return (
    <>
      <main className="min-h-[75vh] bg-gradient-to-b from-neutral-50 via-white to-white">
        <div className="mx-auto max-w-4xl px-4 py-10 sm:py-12">
          <ClearCartOnSuccess
            shouldClear={shouldClearCart}
            paidTotalCents={order.paidAt && !order.isTest ? order.totalCents : undefined}
            purchase={
              shouldClearCart && !order.isTest
                ? {
                    orderId: order.id,
                    valueEur: (payment?.totalCents ?? order.totalCents) / 100,
                    currency: payment?.currency ?? (order.currency || "eur").toUpperCase(),
                    itemsCount: qtyTotal,
                    items: order.items.map((it) => ({
                      id: it.sku || `${it.productId}:${it.variantId}`,
                      name: it.title,
                      quantity: it.qty,
                      priceEur: (storedCheckoutPaymentItem(it.pricingSnapshot)?.unitPriceCents ?? it.unitPriceCents) / 100,
                    })),
                  }
                : null
            }
          />

          {!isPaid ? (
            <SuccessAutoRefresh
              isPaid={isPaid}
              delayed={delayed}
              maxAutoSeconds={maxAutoSeconds}
            />
          ) : null}

          {/* TOP CARD */}
          <div className="overflow-hidden rounded-3xl border border-neutral-200 bg-white shadow-sm">
            <div className="h-1.5 w-full bg-gradient-to-r from-emerald-500 via-emerald-300 to-neutral-900" />
            <div className="p-6 sm:p-8">
              <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
                {/* LEFT */}
                <div className="min-w-0">
                  <div className="flex items-start gap-4">
                    <div
                      className={[
                        "grid h-12 w-12 shrink-0 place-items-center rounded-2xl ring-1",
                        isPaid
                          ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                          : "bg-amber-50 text-amber-900 ring-amber-200",
                      ].join(" ")}
                    >
                      {isPaid ? <CheckIcon className="h-6 w-6" /> : <ClockIcon className="h-6 w-6" />}
                    </div>

                    <div className="min-w-0">
                      <h1 className="text-2xl font-semibold text-neutral-900">
                        {isPaid ? t("commerce.paid") : t("commerce.pending")}
                      </h1>

                      <p className="mt-1 text-sm text-neutral-600">
                        {isPaid ? (
                          <>
                            {t("commerce.thanks")}
                            {order.orderNumber ? (
                              <>
                                {" "}
                                ·{" "}
                                <span className="font-semibold text-neutral-900">
                                  #{order.orderNumber}
                                </span>
                              </>
                            ) : null}
                          </>
                        ) : (
                          <>{t("commerce.checkingPayment")}</>
                        )}
                      </p>

                      {order.paidAt ? (
                        <p className="mt-3 text-xs text-neutral-500">
                          {t("commerce.paidOn")}{" "}
                          <span className="font-medium text-neutral-900">
                            {formatDateTime(order.paidAt, locale)}
                          </span>
                        </p>
                      ) : null}

                      {!isPaid ? (
                        <div className="mt-4 rounded-2xl border border-neutral-200 bg-neutral-50 p-4 text-sm text-neutral-700">
                          {delayed ? t("commerce.delayed") : t("commerce.checkingPayment")}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>

                {/* RIGHT */}
                <div className="w-full lg:w-[320px]">
                  <div className="flex items-center justify-between gap-4">
                    {/* ✅ ThemeToggle RIMOSSO */}
                    <div className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${statusPillClass}`}>
                      {isPaid ? t("commerce.paid") : t("commerce.pending")}
                    </div>
                  </div>

                  <div className="mt-4 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
                    <div className="text-xs font-semibold tracking-[0.16em] text-neutral-500">
                      {t("page.summary")}
                    </div>

                    <div className="mt-3 space-y-2 text-sm">
                      <div className="flex items-center justify-between">
                        <span className="text-neutral-600">{t("common.quantity")}</span>
                        <span className="font-medium text-neutral-900">{qtyTotal}</span>
                      </div>

                      <div className="flex items-center justify-between">
                        <span className="text-neutral-600">{t("common.total")}</span>
                        <span className="text-lg font-semibold text-neutral-900">
                          {formatAmount(payment?.totalCents ?? order.totalCents)}
                        </span>
                      </div>

                      <div className="pt-2 text-xs text-neutral-500">
                        {t("commerce.method")} ·{" "}
                        <span className="font-medium text-neutral-900">{methodLabel === "Carta" ? t("commerce.card") : methodLabel.startsWith("Bonifico") ? t("commerce.bank") : methodLabel.startsWith("Addebito") ? "SEPA" : methodLabel}</span>
                      </div>
                    </div>

                    <div className="mt-5 grid gap-3">
                      <Link
                        href="/shop"
                        className="inline-flex h-11 w-full items-center justify-center rounded-xl bg-neutral-900 px-4 text-sm font-medium text-white hover:opacity-90"
                      >
                        {t("common.continue_shopping")}
                      </Link>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* LISTA PRODOTTI */}
          <div className="mt-6 rounded-3xl border border-neutral-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold tracking-wide text-neutral-900">
                {t("commerce.products")}
              </h2>
              <span className="text-xs text-neutral-500">
                {t("drawer.items_count", { count: order.items.length })}
              </span>
            </div>

            <div className="mt-4 divide-y divide-neutral-200 overflow-hidden rounded-2xl border border-neutral-200">
              {order.items.map((it: Item) => {
                const titleKey = it.productId + ".title";
                const labelKey = it.productId + ".variants." + it.variantId;
                const snap = it.productSnapshot ?? null;
                const paidItem = storedCheckoutPaymentItem(it.pricingSnapshot);
                const p = catalog.find((x) => x.id === it.productId);
                const v = p?.variants.find((vv) => vv.id === it.variantId);

                const img =
                  it.imageUrl ??
                  (snap as Record<string, unknown>)?.variantImageSrc as string | undefined ??
                  (v as Record<string, unknown>)?.imageSrc as string | undefined ??
                  (snap as Record<string, unknown>)?.imageSrc as string | undefined ??
                  (p as Record<string, unknown>)?.imageSrc as string | undefined ??
                  null;

                return (
                  <div key={it.id} className="flex items-start gap-4 p-4">
                    <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50">
                      {img ? (
                        <Image
                          src={img}
                          alt={it.title}
                          fill
                          sizes="64px"
                          className={isUniformProductImage(img) ? "object-contain" : "object-cover"}
                        />
                      ) : (
                        <div className="h-full w-full bg-neutral-100" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate font-medium text-neutral-900">{tp.has(titleKey) ? tp(titleKey) : it.title}</div>
                          <div className="mt-1 truncate text-sm text-neutral-600">
                            {tp.has(labelKey) ? tp(labelKey) : it.variantLabel}
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          <div className="font-semibold text-neutral-900">
                            {formatAmount(paidItem?.lineTotalCents ?? it.lineTotalCents)}
                          </div>
                        </div>
                      </div>

                      <div className="mt-2 inline-flex items-center gap-2 rounded-full bg-neutral-100 px-2.5 py-1 text-xs font-medium text-neutral-700">
                        <span>{t("common.quantity")} {it.qty}</span>
                        <span>•</span>
                        <span>{t("common.per_item_with_price", { price: formatAmount(paidItem?.unitPriceCents ?? it.unitPriceCents) })}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <p className="mt-4 text-xs text-neutral-500">
              {t("page.email_confirmation")}
            </p>
          </div>
        </div>
      </main>

      <Footer />
    </>
  );
}

/* ---------- Icons ---------- */

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function ClockIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6l4 2" />
    </svg>
  );
}


// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default async function CheckoutSuccessPageWrapper(props: any) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  return <CheckoutSuccessPage {...props} />;
}
