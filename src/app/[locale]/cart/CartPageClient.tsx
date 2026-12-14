"use client";
import type { CartStatusTemplates, CountryItem } from "./cartData";

import Image from "next/image";
import { Link } from "@/i18n/routing";
import { useEffect, useMemo, useState, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CheckCircle2, Tag, ShoppingCart, MapPin, ChevronDown } from "lucide-react";
import FlagIcon from "@/components/FlagIcon";

import Footer from "@/components/Footer";
import ToggleMessage from "@/components/ui/ToggleMessage";
import { useCart } from "@/context/CartContext";
import { track } from "@/lib/analytics/track";
import { translateCartCheckoutError, translateCartPromoError } from "@/lib/cartI18n";
import { getLocalizedProductHref } from "@/lib/productSlugs";
import type { Product } from "@/lib/shopTypes";
import { convertStorefrontCents, formatMoney, formatStorefrontPrice, storefrontCurrency } from "@/lib/money";
import { goToCassa } from "@/lib/client/goToCassa";
import { CommerceCard, useCatalogStock } from "@/components/shop/CommerceCard";
import { useCartQuote } from "@/components/shop/useCartQuote";
import { cn } from "@/lib/utils";

function productHref(product: Product | undefined, locale: string, variantId?: string) {
  return product ? { ...getLocalizedProductHref(product, locale), query: { v: variantId ?? product.variants[0]?.id } } : "/shop";
}

function getFlagLocale(country: string): string {
  const c = country.toLowerCase();
  if (c === "gb") return "en";
  if (c === "dk") return "da";
  return c;
}

export default function CartPageClient({
  statusTemplates,
  countryList,
}: {
  statusTemplates: CartStatusTemplates;
  countryList: CountryItem[];
}) {
  const t = useTranslations("Cart");
  const locale = useLocale();
  const formatPrice = (cents: number) => formatStorefrontPrice(cents, locale);
  const currency = storefrontCurrency(locale);
  const formatPayment = (cents: number) => formatMoney(cents, currency, locale);
  const statusText = useMemo(() => ({
    lineReduced: (title: string, qty: number) => statusTemplates.lineReduced.replace("{title}", title).replace("{qty}", String(qty)),
    lineRemoved: (title: string) => statusTemplates.lineRemoved.replace("{title}", title),
    lineMigrated: (title: string) => statusTemplates.lineMigrated.replace("{title}", title),
    invalidRemoved: statusTemplates.invalidRemoved,
    addRejected: (title: string) => statusTemplates.addRejected.replace("{title}", title),
    addAdjusted: (title: string, addedQty: number, availableQty: number | null) => {
      if (availableQty != null) {
        return statusTemplates.addAdjusted
          .replace("{title}", title)
          .replace("{availableQty}", String(availableQty))
          .replace("{addedQty}", String(addedQty));
      }
      const fallbacks: Record<string, string> = {
        it: `${title}: quantita ridotta per disponibilita limitata.`,
        en: `${title}: quantity reduced because of limited stock.`,
        de: `${title}: Menge wegen begrenztem Bestand reduziert.`,
        nl: `${title}: aantal verlaagd door beperkte voorraad.`,
        da: `${title}: antallet blev reduceret pga. begraenset lager.`,
        no: `${title}: antallet ble redusert paa grunn av begrenset lager.`,
      };
      return fallbacks[locale] || fallbacks.en;
    }
  }), [statusTemplates, locale]);

  const cart = useCart();
  useCatalogStock();
  const { getAvailableQty, catalog, lastAvailabilityNotice, clearAvailabilityNotice } = cart;

  const [payError, setPayError] = useState<string | null>(null);
  const [payLoading, setPayLoading] = useState(false);

  const [promoInput, setPromoInput] = useState("");
  const [promoLoading, setPromoLoading] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  const { countryCode, setCountryCode, shippingRule, promoApplied, setPromoApplied } = cart;
  const [cartToast, setCartToast] = useState("");
  const [cartToastOpen, setCartToastOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handleClickOutside = (event: PointerEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("pointerdown", handleClickOutside);
    return () => document.removeEventListener("pointerdown", handleClickOutside);
  }, [dropdownOpen]);

  const isCheckoutBlocked = countryCode !== "IT";

  const cartLines = cart.lines;
  const lines = useMemo(() => cartLines ?? [], [cartLines]);
  const empty = lines.length === 0;

  const recommendations = useMemo(() => {
    const inCartIds = lines.map((line) => line.productId);
    return catalog.filter((prod) => !inCartIds.includes(prod.id)).slice(0, 3);
  }, [catalog, lines]);

  const viewed = useRef(false);
  useEffect(() => {
    if (!cart.hydrated || viewed.current) return;
    viewed.current = true;
    track({ type: "view_cart", data: { itemsCount: lines.length, isTest: lines.length > 0 && lines.every(line => line.productId === "prodotto-test") } });
  }, [cart.hydrated, lines]);

  const computed = useMemo(() => {
    return lines.map((line) => {
      const product = catalog.find((item) => item.id === line.productId);
      const variant = product?.variants.find((item) => item.id === line.variantId);

      const title = product?.title ?? t("common.product_fallback");
      const subtitle = variant?.label ?? product?.subtitle ?? "";
      const unitPriceCents = variant?.priceCents ?? 0;
      const imageSrc = variant?.imageSrc ?? product?.imageSrc ?? "";
      const imageAlt = variant?.imageAlt ?? product?.imageAlt ?? title;
      const href = productHref(product, locale, line.variantId);

      return {
        productId: line.productId,
        variantId: line.variantId,
        qty: line.qty,
        title,
        subtitle,
        unitPriceCents,
        compareAt: variant?.compareAtPriceCents,
        lineTotalCents: unitPriceCents * line.qty,
        imageSrc,
        imageAlt,
        href,
        valid: Boolean(product && variant),
      };
    });
  }, [catalog, lines, locale, t]);

  const { totals, payment, pricingItems, awaitingPayment, failed, remainingForFreeShipping, setPreviewVersion } = useCartQuote(true);

  const pricingItemsByKey = useMemo(() => {
    return new Map(
      (pricingItems ?? []).map((item) => [`${item.productId}:${item.variantId}`, item] as const)
    );
  }, [pricingItems]);

  useEffect(() => {
    if (!lastAvailabilityNotice) return;
    const product = catalog.find((item) => item.id === lastAvailabilityNotice.productId);
    const variant = product?.variants.find((item) => item.id === lastAvailabilityNotice.variantId);
    const title = [product?.title, variant?.label].filter(Boolean).join(" - ") || t("common.product_fallback");
    const message =
      lastAvailabilityNotice.kind === "invalid_removed"
        ? statusText.invalidRemoved
        : lastAvailabilityNotice.kind === "migrated"
          ? statusText.lineMigrated(title)
          : lastAvailabilityNotice.kind === "removed"
            ? statusText.lineRemoved(title)
            : statusText.lineReduced(title, lastAvailabilityNotice.nextQty);

    setCartToast(message);
    setCartToastOpen(true);
    clearAvailabilityNotice();
  }, [catalog, clearAvailabilityNotice, lastAvailabilityNotice, statusText, t]);

  async function handleApplyPromo() {
    const code = promoInput.trim();
    if (!code) return;

    setPromoLoading(true);
    setPromoError(null);
    setPromoApplied(null);

    try {
      const response = await fetch("/api/promotions/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code,
          items: lines.map((item) => ({
            productId: item.productId,
            variantId: item.variantId,
            qty: item.qty,
          })),
        }),
      });
      const data = await response.json();

      if (data.valid) {
        setPromoApplied({
          code: data.code,
          discountCents: data.discountCents,
          percent: data.percent,
          freeShipping: data.freeShipping,
        });
        setPromoInput("");
      } else {
        setPromoError(translateCartPromoError(data.reason, t));
      }
    } catch {
      setPromoError(t("errors.network_retry"));
    } finally {
      setPromoLoading(false);
    }
  }

  async function handleCheckout() {
    if (!payment || payLoading || isCheckoutBlocked || promoLoading) return;
    setPayError(null);
    setPayLoading(true);
    const result = await goToCassa(lines, {
      promotionCode: promoApplied?.code, countryCode, totalCents: totals.totalCents,
      expectedPayment: { currency, totalCents: payment.totalCents },
    });
    if (!result.ok) {
      if (result.message === "CHECKOUT_PRICE_CHANGED") setPreviewVersion(v => v + 1);
      setPayError(translateCartCheckoutError(result.message, t));
      setPayLoading(false);
    }
  }

  return (
    <>
      <ToggleMessage open={cartToastOpen} message={cartToast} onClose={() => setCartToastOpen(false)} />
      <section className="bg-zinc-50 min-h-[calc(100vh-80px)]" data-testid="cart-page">
        <div className="mx-auto max-w-6xl px-3 pb-16 pt-6 sm:px-6 md:pt-10">
          <div className="flex items-end justify-between gap-4">
            <div>
              <div className="text-xs tracking-[0.22em] text-zinc-500 uppercase">{t("page.eyebrow")}</div>
              <h1 className="mt-2 font-serif text-3xl tracking-[0.06em] text-zinc-900">{t("page.title")}</h1>
            </div>

            <Link href="/shop" className="text-sm tracking-[0.10em] text-zinc-600 hover:text-zinc-900">
              {t("page.back_to_shop")}
            </Link>
          </div>

          {empty ? (
            <div className="mt-10 flex flex-col gap-8">
              {/* Sleek Minimalist empty state banner */}
              <div className="rounded-[5px] border border-black/[0.05] bg-white p-8 text-center shadow-[0_8px_24px_rgba(24,24,27,0.04)]">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-zinc-50">
                  <ShoppingCart className="h-6 w-6 text-zinc-400" strokeWidth={1.5} />
                </div>
                <h2 className="mt-4 font-serif text-xl font-medium text-zinc-900">{t("page.empty_title")}</h2>
                <p className="mt-2 text-sm text-zinc-500 max-w-md mx-auto">
                  {t("page.empty_desc")}
                </p>
                <Link 
                  href="/shop" 
                  className="mt-6 inline-flex h-10 items-center justify-center rounded-[5px] bg-zinc-900 px-6 text-xs font-medium tracking-wider text-white uppercase transition-colors hover:bg-zinc-700 active:scale-95"
                >
                  {t("page.back_to_shop")}
                </Link>
              </div>

              {/* GORGEOUS QUICK PURCHASE CARDS FOR EMPTY STATE */}
              <div className="rounded-[5px] border border-black/[0.05] bg-white p-6 shadow-[0_8px_24px_rgba(24,24,27,0.04)]">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-zinc-100 pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-900 tracking-wider uppercase">
                      {t("page.bestsellers_title")}
                    </h3>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      {t("page.bestsellers_desc")}
                    </p>
                  </div>
                  <div className="mt-2 sm:mt-0 flex items-center gap-1.5 rounded-full border border-black/5 bg-zinc-50 px-2.5 py-1 text-[10px] text-zinc-600">
                    <span>{t("commerce.shipping", { fee: formatPrice(shippingRule.shippingFlatCents), threshold: formatPrice(shippingRule.freeShippingThresholdCents) })}</span>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {recommendations.map(prod => (
                      <CommerceCard key={prod.id} productId={prod.id} source="cart" />
                    ))}
                </div>
              </div>
            </div>
          ) : (
            <div>
              <div className="mt-8 grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_360px]">
                <div className="flex flex-col gap-5 md:gap-6">
                  {/* SHIPPING CALCULATOR SECTION FOR INTERNATIONAL LOCALES */}
                  {locale !== "it" && (
                    <div className="rounded-[5px] border border-[#132c1c]/10 bg-[#132c1c]/[0.01] p-5 shadow-[0_4px_12px_rgba(19,44,28,0.02)]">
                      <h2 className="font-serif text-base font-semibold text-zinc-900 flex items-center gap-2">
                        <MapPin className="h-5 w-5 text-[#132c1c]" strokeWidth={1.5} />
                        {t("commerce.destination")}
                      </h2>
                      <p className="mt-1 text-xs text-zinc-500 max-w-xl">
                        {t("commerce.italyOnly")}
                      </p>
                    
                    <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-end">
                      {/* Custom Flag Dropdown */}
                      <div className="w-full sm:w-64" ref={dropdownRef}>
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setDropdownOpen(!dropdownOpen)}
                            className="w-full h-10 flex items-center justify-between rounded-[5px] border border-black/10 bg-white px-3 text-xs tracking-wider font-semibold text-zinc-800 transition-colors focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 hover:border-black/20"
                          >
                            <span className="flex items-center gap-2">
                              {countryCode && (
                                <FlagIcon 
                                  locale={getFlagLocale(countryCode)} 
                                  className="h-3 w-5 rounded-[1px] shadow-sm" 
                                />
                              )}
                              <span>
                                {countryList.find((c) => c.code === countryCode)?.name || countryCode}
                              </span>
                            </span>
                            <ChevronDown className={cn("h-4 w-4 text-zinc-400 transition-transform", dropdownOpen && "rotate-180")} />
                          </button>
                          
                          {dropdownOpen && (
                            <div className="absolute left-0 right-0 z-50 mt-1 max-h-60 overflow-y-auto rounded-[5px] border border-stone-200 bg-white shadow-lg">
                              {countryList.map((c) => (
                                <button
                                  key={c.code}
                                  type="button"
                                  onClick={() => {
                                    setCountryCode(c.code);
                                    setDropdownOpen(false);
                                  }}
                                  className={cn(
                                    "w-full h-10 flex items-center gap-2 px-3 text-left text-xs font-semibold uppercase tracking-wider transition-colors border-b border-zinc-50 last:border-0",
                                    c.code === countryCode 
                                      ? "bg-emerald-50 text-emerald-700" 
                                      : "text-zinc-700 hover:bg-zinc-50"
                                  )}
                                >
                                  <FlagIcon locale={getFlagLocale(c.code)} className="h-2.5 w-4 shrink-0 rounded-[1px] shadow-sm" />
                                  <span>{c.name}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      </div>
                    </div>
                  )}

                {computed.map((line) => (
                  (() => {
                    const pricingItem = pricingItemsByKey.get(`${line.productId}:${line.variantId}`);
                    const displayUnitPriceCents = pricingItem?.unitPriceCents ?? convertStorefrontCents(line.unitPriceCents, locale);
                    const displayLineTotalCents = pricingItem?.lineSubtotalCents ?? displayUnitPriceCents * line.qty;
                    const maxQty = Math.min(99, getAvailableQty(line.productId, line.variantId) ?? 99);
                    return (
                      <div
                        key={`${line.productId}:${line.variantId}`}
                        className="flex gap-2 rounded-[5px] border border-black/[0.06] bg-white p-3 sm:p-5 shadow-[0_8px_24px_rgba(24,24,27,0.06)] sm:gap-6"
                      >
                        <Link
                          href={line.href}
                          className="relative h-24 w-16 shrink-0 overflow-hidden rounded-[5px] bg-transparent sm:h-32 sm:w-28"
                          aria-label={t("page.open_product", { title: line.title })}
                        >
                          {line.imageSrc ? (
                            <Image
                              src={line.imageSrc}
                              alt={line.imageAlt}
                              fill
                              sizes="(max-width: 640px) 96px, 112px"
                              className="object-contain p-1"
                            />
                          ) : (
                            <div className="h-full w-full bg-transparent" />
                          )}
                        </Link>

                        <div className="flex min-w-0 flex-1 flex-col justify-between py-1">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <Link href={line.href} className="font-serif text-[17px] leading-tight text-zinc-900 hover:underline sm:text-xl">
                                {line.title}
                              </Link>
                              {line.subtitle ? (
                                <div className="mt-1 text-[11px] tracking-wide text-zinc-500 sm:text-[13px]">
                                  {line.subtitle}
                                </div>
                              ) : null}
                            </div>

                            <div className="shrink-0 text-right">
                              <div className="text-sm font-medium tracking-[0.08em] text-zinc-900 sm:text-base">
                                {formatPayment(displayLineTotalCents)}
                              </div>
                              <div className="mt-1 text-[10px] text-zinc-400 sm:text-xs sm:text-zinc-500">
                                {line.compareAt && line.compareAt > line.unitPriceCents ? <del className="mr-1">{formatPrice(line.compareAt)}</del> : null}
                                {t("common.per_item_with_price", { price: formatPayment(displayUnitPriceCents) })}
                              </div>
                            </div>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 sm:mt-6">
                            <div className="flex h-9 items-center overflow-hidden rounded-[5px] border border-black/10 bg-white shadow-sm sm:h-10">
                              <button
                                type="button"
                                className="h-9 w-9 text-zinc-700 transition-colors hover:bg-black/5 disabled:opacity-30 sm:h-10 sm:w-10 border-r border-black/5"
                                onClick={() => {
                                  const nextQty = Math.max(1, line.qty - 1);
                                  const delta = nextQty - line.qty;

                                  track({
                                    type: "update_cart_quantity",
                                    productKey: line.productId,
                                    variantKey: line.variantId,
                                    data: {
                                      fromQty: line.qty,
                                      toQty: nextQty,
                                      delta,
                                      unitPriceCents: line.unitPriceCents,
                                    },
                                  });

                                  cart.setQty(line.productId, line.variantId, nextQty);
                                }}
                                disabled={line.qty <= 1}
                                aria-label={t("actions.decrease_quantity")}
                              >
                                -
                              </button>

                              <div className="flex h-9 w-10 items-center justify-center bg-transparent text-center text-[13px] font-medium text-zinc-900 sm:h-10 sm:w-12 sm:text-sm">
                                {line.qty}
                              </div>

                              <button
                                type="button"
                                className="h-9 w-9 text-zinc-700 transition-colors hover:bg-black/5 disabled:opacity-30 sm:h-10 sm:w-10 border-l border-black/5"
                                onClick={() => {
                                  const nextQty = Math.min(maxQty, line.qty + 1);
                                  const delta = nextQty - line.qty;

                                  track({
                                    type: "update_cart_quantity",
                                    productKey: line.productId,
                                    variantKey: line.variantId,
                                    data: {
                                      fromQty: line.qty,
                                      toQty: nextQty,
                                      delta,
                                      unitPriceCents: line.unitPriceCents,
                                    },
                                  });

                                  cart.setQty(line.productId, line.variantId, nextQty);
                                }}
                                disabled={line.qty >= maxQty}
                                aria-label={t("actions.increase_quantity")}
                              >
                                +
                              </button>
                            </div>

                            <button
                              type="button"
                              className="inline-flex shrink-0 items-center gap-2 rounded-[5px] bg-red-50 px-3 py-1.5 text-[10px] font-medium tracking-[0.18em] text-red-600 transition-colors hover:bg-red-100 sm:px-4 sm:py-2 sm:text-[11px]"
                              onClick={() => {
                                track({
                                  type: "remove_from_cart",
                                  productKey: line.productId,
                                  variantKey: line.variantId,
                                  data: {
                                    qty: line.qty,
                                    unitPriceCents: line.unitPriceCents,
                                    lineTotalCents: line.lineTotalCents,
                                  },
                                });

                                cart.remove(line.productId, line.variantId);
                              }}
                              aria-label={t("page.remove_from_cart_aria")}
                            >
                              {t("common.remove")}
                            </button>
                          </div>

                          {!line.valid ? <div className="mt-3 text-xs text-red-600">{t("page.invalid_line")}</div> : null}
                        </div>
                      </div>
                    );
                  })()
                ))}

                <div className="mt-2 flex items-center justify-between gap-3 px-2 py-2">
                  <button
                    type="button"
                    className="text-xs tracking-[0.12em] text-zinc-500 transition-colors hover:text-zinc-900 sm:text-sm"
                    onClick={() => {
                      track({
                        type: "clear_cart",
                        data: {
                          itemsCount: lines.length,
                          qty: lines.reduce((total, line) => total + line.qty, 0),
                          totalCents: totals.totalCents,
                        },
                      });

                      cart.clear();
                    }}
                  >
                    {t("page.clear_cart")}
                  </button>

                  <Link href="/shop" className="text-xs tracking-[0.12em] text-zinc-500 transition-colors hover:text-zinc-900 sm:text-sm">
                    {t("common.continue_shopping")} →
                  </Link>
                </div>

              </div>

              <aside className="h-fit rounded-[5px] border border-black/[0.06] bg-white p-6 shadow-[0_8px_24px_rgba(24,24,27,0.06)] lg:sticky lg:top-28">
                <div className="text-sm tracking-[0.12em] text-zinc-700">{t("page.summary")}</div>

                {failed && (
                  <button type="button" className="my-2 text-sm underline" onClick={() => setPreviewVersion(v => v + 1)}>
                    {t("errors.network_retry")} {t("commerce.retry")}
                  </button>
                )}
                {!awaitingPayment && (
                  <p role="status" className="my-2 text-xs font-medium text-[#244333]">
                    {totals.shippingCents === 0 ? t("commerce.earned") :
                      t("commerce.missing", { amount: formatPrice(remainingForFreeShipping) })}
                  </p>
                )}

                <div className="mt-5">
                  {promoApplied ? (
                    <div className="flex items-center justify-between rounded-[12px] border border-emerald-200 bg-emerald-50 px-4 py-2.5">
                      <div className="flex items-center gap-2 text-emerald-700">
                        <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                        <span className="text-sm font-medium">{promoApplied.code}</span>
                        {promoApplied.percent ? <span className="text-xs text-emerald-600">-{promoApplied.percent}%</span> : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => setPromoApplied(null)}
                        className="text-xs text-emerald-700 underline underline-offset-2 transition-colors hover:text-red-600"
                      >
                        {t("common.remove")}
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <Tag className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" strokeWidth={1.5} />
                          <input
                            type="text"
                            value={promoInput}
                            onChange={(event) => {
                              setPromoInput(event.target.value.toUpperCase());
                              setPromoError(null);
                            }}
                            onKeyDown={(event) => event.key === "Enter" && handleApplyPromo()}
                            placeholder={t("common.discount_code_placeholder")}
                            className="h-10 w-full rounded-[5px] border border-black/10 bg-white pl-9 pr-3 text-base text-zinc-900 placeholder-zinc-400 transition-colors focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                            disabled={promoLoading}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={handleApplyPromo}
                          disabled={promoLoading || !promoInput.trim()}
                          className="h-10 whitespace-nowrap rounded-[5px] bg-zinc-900 px-4 text-xs tracking-[0.12em] text-white transition-colors hover:bg-zinc-700 disabled:opacity-40"
                        >
                          {promoLoading ? "..." : t("common.apply")}
                        </button>
                      </div>
                      {promoError ? <p className="mt-2 text-xs text-red-600">{promoError}</p> : null}
                    </>
                  )}
                </div>

                <div className="mt-6 space-y-3">
                  <div className="flex items-center justify-between text-zinc-600">
                    <span className="text-[13px]">{t("common.subtotal")}</span>
                    <span className="text-sm text-zinc-900">{awaitingPayment ? "—" : formatPayment(payment?.subtotalCents ?? totals.subtotalCents)}</span>
                  </div>

                  {!awaitingPayment && (payment?.discountCents ?? totals.discountCents) > 0 ? (
                    <div className="flex items-center justify-between text-emerald-700">
                      <span className="text-[13px]">
                        {t("common.discount_with_code", { code: promoApplied?.code ?? totals.promotionApplied?.code ?? "" })}
                      </span>
                      <span className="text-sm font-medium">-{formatPayment(payment?.discountCents ?? totals.discountCents)}</span>
                    </div>
                  ) : null}

                  <div className="flex items-center justify-between text-zinc-600">
                    <span className="text-[13px]">{t("common.shipping")}</span>
                    <span className="text-sm text-zinc-900">{awaitingPayment ? "—" : formatPayment(payment?.shippingCents ?? totals.shippingCents)}</span>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-black/5 pt-4">
                    <span className="font-medium tracking-[0.08em] text-zinc-900">{t("common.total")}</span>
                    <span className="text-lg font-medium tracking-[0.08em] text-zinc-900">{awaitingPayment ? "—" : formatPayment(payment?.totalCents ?? totals.totalCents)}</span>
                  </div>
                </div>

                {payError ? (
                  <div className="mt-4 text-sm text-red-600" data-testid="cart-pay-error">
                    {payError}
                  </div>
                ) : null}

                <button
                  type="button"
                  className="mt-6 inline-flex h-12 w-full items-center justify-center rounded-[5px] bg-[#132c1c] px-4 text-sm font-medium tracking-[0.10em] text-white shadow-sm transition-all duration-200 hover:bg-[#244333] disabled:opacity-50"
                  onClick={handleCheckout}
                  disabled={payLoading || promoLoading || empty || isCheckoutBlocked || awaitingPayment}
                >
                  {payLoading ? t("page.opening_checkout") : t("page.go_to_checkout")}
                </button>

                {isCheckoutBlocked && (
                  <p className="mt-2 text-center text-xs text-amber-600 font-semibold">
                    {t("commerce.italyOnly")}
                  </p>
                )}

                <p className="mt-6 text-center text-[11px] text-zinc-400">
                  {t("page.secure_payment")}
                  <br />
                  {t("page.email_confirmation")}
                </p>
              </aside>

              {recommendations.length > 0 && (
                <div className="rounded-[5px] border border-black/[0.06] bg-white p-6 shadow-[0_8px_24px_rgba(24,24,27,0.06)] lg:col-start-1">
                  <h3 className="text-sm font-semibold tracking-wider text-zinc-900 uppercase">
                    {t("page.you_may_also_like")}
                  </h3>
                  <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {recommendations.map(prod => (
                      <CommerceCard key={prod.id} productId={prod.id} source="cart" />
                    ))}
                  </div>
                </div>
              )}
            </div>
            </div>
          )}
        </div>
      </section>

      <Footer />
    </>
  );
}
