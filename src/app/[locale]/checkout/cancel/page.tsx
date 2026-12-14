import { setRequestLocale } from 'next-intl/server';
import Stripe from "stripe";
import { redirect } from "next/navigation";
import { checkoutLocalePrefix } from "@/lib/checkoutLocale";
import { formatMoney } from "@/lib/money";
import { storedCheckoutPayment } from "@/lib/server/checkoutPayment";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/routing";
import { prisma } from "@/lib/server/prisma";
import { releaseReserved } from "@/lib/server/inventory";
import CancelTrack from "./_components/CancelTrack";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getStripeOrNull() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || !key.startsWith("sk_")) return null;
  return new Stripe(key);
}

function getOne(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0] : v;
}

function clampId(id: string) {
  if (id.length <= 18) return id;
  return `${id.slice(0, 8)}...${id.slice(-8)}`;
}

async function CancelPage({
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
  const t = await getTranslations({ locale, namespace: "Cart.cancel" });
  const sp = await Promise.resolve(searchParams);
  const sessionId = getOne(sp.session_id) ?? null;

  const order = sessionId ? await prisma.order.findUnique({
    where: { stripeCheckoutSessionId: sessionId }, include: { items: true },
  }) : null;
  let stripeCustomerEmail: string | null = null;
  let session: Stripe.Checkout.Session | null = null;
  const stripe = getStripeOrNull();
  if (order && sessionId && stripe) {
    try {
      session = await stripe.checkout.sessions.retrieve(sessionId);
      stripeCustomerEmail = session.customer_details?.email ?? null;
      // Do not release stock while a customer could still pay for this session.
      if (order.status === "IN_ATTESA" && session.status === "open" && session.payment_status === "unpaid") {
        session = await stripe.checkout.sessions.expire(sessionId);
      }
    } catch { /* Leave the reservation to the signed webhook if Stripe cannot confirm expiry. */ }

    if (order.paidAt || order.status === "PAGATO" || session?.status === "complete" || session?.payment_status === "paid") {
      redirect(checkoutLocalePrefix(locale) + "/checkout/success/?session_id=" + encodeURIComponent(sessionId));
    }
    if (session?.status === "expired" && session.payment_status === "unpaid") {
      await prisma.$transaction(async tx => {
        const updated = await tx.order.updateMany({
          where: { id: order.id, stripeCheckoutSessionId: sessionId, status: "IN_ATTESA", paidAt: null },
          data: { status: "ANNULLATO", canceledAt: new Date() },
        });
        if (!updated.count) return;
        await releaseReserved(tx, { orderId: order.id, lines: order.items });
        await tx.orderEvent.create({ data: {
          orderId: order.id, type: "ORDER_CANCELED",
          message: "Pagamento annullato dall'utente (redirect da Stripe)",
          metaJson: JSON.stringify({ stripeCheckoutSessionId: sessionId }),
        } });
      });
    }
  }

  const visibleId = order?.orderNumber
    ? `#${order.orderNumber}`
    : order?.id
      ? clampId(order.id)
      : null;

  const payment = storedCheckoutPayment(order?.paymentPricing);
  const currency = payment?.currency ?? "EUR";
  const totalCents = payment?.totalCents ?? order?.totalCents ?? 0;
  const itemsCount = order?.items?.reduce((sum, it) => sum + it.qty, 0) ?? 0;

  return (
    <main className="min-h-[75vh] bg-gradient-to-b from-neutral-50 via-white to-white">
      <CancelTrack
        orderId={order?.id ?? null}
        itemsCount={itemsCount}
        totalCents={totalCents}
        currency={currency}
        hasOrder={!!order && !order.isTest}
      />

      <div className="mx-auto max-w-4xl px-4 py-10 sm:py-12">
        <div className="mb-6 flex items-center justify-between gap-4">
          <div className="text-xs tracking-[0.22em] text-neutral-500">
            {t("eyebrow")}
          </div>
        </div>

        <div className="overflow-hidden rounded-[5px] border border-neutral-200 bg-white shadow-sm">
          <div className="h-1.5 w-full bg-gradient-to-r from-rose-500 via-amber-400 to-neutral-900" />

          <div className="p-6 sm:p-8">
            <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0">
                <div className="flex items-start gap-4">
                  <div className="grid h-12 w-12 shrink-0 place-items-center rounded-[5px] bg-rose-50 text-rose-700 ring-1 ring-rose-200">
                    <CancelIcon className="h-6 w-6" />
                  </div>

                  <div className="min-w-0">
                    <h1 className="text-2xl font-semibold text-neutral-900">
                      {t("title")}
                    </h1>

                    <p className="mt-1 text-sm text-neutral-600">
                      {visibleId ? (
                        <>
                          {t("description_with_order_before")}{" "}
                          <code className="rounded-[5px] bg-neutral-100 px-1.5 py-0.5">
                            {visibleId}
                          </code>{" "}
                          {t("description_with_order_after")}
                        </>
                      ) : (
                        t("description_no_order")
                      )}
                    </p>

                    <div className="mt-4 rounded-[5px] border border-neutral-200 bg-neutral-50 p-4 text-sm text-neutral-700">
                      <div className="flex items-start gap-3">
                        <InfoIcon className="mt-0.5 h-5 w-5 shrink-0 text-neutral-500" />
                        <div className="space-y-1">
                          <p className="font-medium text-neutral-900">
                            {t("cart_kept_title")}
                          </p>
                          <p className="text-neutral-600">
                            {t("cart_kept_body")}
                          </p>
                        </div>
                      </div>
                    </div>

                    <p className="mt-4 text-xs text-neutral-500">
                      {t("retry_tip")}
                    </p>
                  </div>
                </div>
              </div>

              <div className="w-full lg:w-[320px]">
                <div className="rounded-[5px] border border-neutral-200 bg-white p-5 shadow-sm">
                  <div className="text-xs font-semibold tracking-[0.16em] text-neutral-500">
                    {t("summary")}
                  </div>

                  <div className="mt-3 space-y-2 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-neutral-600">{t("status_label")}</span>
                      <span className="inline-flex items-center rounded-[5px] bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 ring-1 ring-rose-200">
                        {t("cancelled_status")}
                      </span>
                    </div>

                    {order ? (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="text-neutral-600">{t("items_label")}</span>
                          <span className="font-medium text-neutral-900">
                            {itemsCount}
                          </span>
                        </div>

                        <div className="flex items-center justify-between">
                          <span className="text-neutral-600">{t("order_total")}</span>
                          <span className="font-semibold text-neutral-900">
                            {formatMoney(totalCents, currency, locale)}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="text-xs text-neutral-500">
                        {t("order_details_unavailable")}
                      </div>
                    )}

                    {stripeCustomerEmail ? (
                      <div className="pt-2 text-xs text-neutral-500">
                        {t("email_label")}{" "}
                        <code className="rounded-[5px] bg-neutral-100 px-1.5 py-0.5">
                          {stripeCustomerEmail}
                        </code>
                      </div>
                    ) : null}
                  </div>

                  <div className="mt-5 grid gap-3">
                    <Link
                      href="/cart"
                      className="inline-flex h-11 w-full items-center justify-center rounded-[5px] bg-neutral-900 px-4 text-sm font-medium text-white hover:opacity-90"
                    >
                      {t("back_to_cart")}
                    </Link>

                    <Link
                      href="/"
                      className="inline-flex h-11 w-full items-center justify-center rounded-[5px] border border-neutral-200 bg-white px-4 text-sm font-medium text-neutral-900 hover:bg-neutral-50"
                    >
                      {t("continue_shopping")}
                    </Link>
                  </div>

                  <div className="mt-4 flex items-start gap-2 rounded-[5px] bg-neutral-50 p-3 text-xs text-neutral-600">
                    <LockIcon className="mt-0.5 h-4 w-4 shrink-0 text-neutral-500" />
                    <p>{t("no_payment_note")}</p>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link
                href="/cart"
                className="inline-flex h-11 flex-1 items-center justify-center rounded-[5px] border border-neutral-200 bg-white px-4 text-sm font-medium text-neutral-900 hover:bg-neutral-50"
              >
                {t("edit_cart")}
              </Link>
              <Link
                href="/contatti"
                className="inline-flex h-11 flex-1 items-center justify-center rounded-[5px] bg-rose-600 px-4 text-sm font-medium text-white hover:opacity-90"
              >
                {t("need_help")}
              </Link>
            </div>
          </div>
        </div>

        <p className="mt-6 text-center text-xs text-neutral-500">
          {t("footer_note")}
        </p>
      </div>
    </main>
  );
}

function CancelIcon({ className }: { className?: string }) {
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
      <path d="M18 6 6 18" />
      <path d="M6 6l12 12" />
    </svg>
  );
}

function InfoIcon({ className }: { className?: string }) {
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
      <path d="M12 10v7" />
      <path d="M12 7h.01" />
    </svg>
  );
}

function LockIcon({ className }: { className?: string }) {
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
      <path d="M7 11V8a5 5 0 0 1 10 0v3" />
      <path d="M6 11h12v10H6z" />
    </svg>
  );
}


// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default async function CancelPageWrapper(props: any) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  return <CancelPage {...props} />;
}
