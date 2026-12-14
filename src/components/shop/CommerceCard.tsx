"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ShoppingCart } from "lucide-react";
import { useCart } from "@/context/CartContext";
import { Link } from "@/i18n/routing";
import { track } from "@/lib/analytics/track";
import { formatStorefrontPrice } from "@/lib/money";
import { getLocalizedProductHref, getCleanSize } from "@/lib/productSlugs";
import { italyShippingCost } from "@/lib/shippingConfig";
import { formatPricePerLiter, getVariantDiscountInfo, getVariantPricePerLiterCents } from "@/lib/variantPricing";
import Image from "next/image";
import { FavoriteButton } from "./FavoriteButton";
import ProductCardImage from "../ProductCardImage";

export function useCatalogStock() {
  const { refreshCatalogStock } = useCart();
  useEffect(() => { void refreshCatalogStock(); }, [refreshCatalogStock]);
}

export function ShippingNote({ productId, cents, qty = 1 }: { productId: string; cents: number; qty?: number }) {
  const { catalog, lines, countryCode, shippingRule, promoApplied } = useCart();
  const t = useTranslations("Cart.commerce");
  const locale = useLocale();
  if (countryCode !== "IT") return <>{t("italyOnly")}</>;
  let subtotal = cents * qty;
  let waived = !!catalog.find(p => p.id === productId)?.freeShipping;
  for (const line of lines) {
    const product = catalog.find(p => p.id === line.productId);
    const variant = product?.variants.find(v => v.id === line.variantId);
    if (!variant) return <>{t("italyOnly")}</>;
    subtotal += variant.priceCents * line.qty;
    waived ||= !!product?.freeShipping;
  }
  const fee = italyShippingCost(shippingRule, subtotal, waived || promoApplied?.freeShipping);
  return fee === 0 ? <strong>{t("free")}</strong> : <>{t("shipping", {
    fee: formatStorefrontPrice(fee, locale),
    threshold: formatStorefrontPrice(shippingRule.freeShippingThresholdCents, locale),
  })}</>;
}

type CardProps = {
  productId: string;
  source: "landing" | "shop" | "related" | "cart";
  fixedVariant?: string;
  list?: boolean;
};

export function CommerceCard({ productId, fixedVariant, source, list = true }: CardProps) {
  const { catalog, add, getAvailableQty, lines, stockFailed, refreshCatalogStock } = useCart();
  const locale = useLocale();
  const t = useTranslations("Cart.commerce");
  const [selected, select] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState(false);
  const product = catalog.find(p => p.id === productId);
  if (!product) return null;
  const variants = product.variants.filter(v => v.id && Number.isSafeInteger(v.priceCents)
    && (!fixedVariant || v.id === fixedVariant)).sort((a,b) => a.priceCents - b.priceCents);
  const variant = variants.find(v => v.id === selected) ?? variants[0];
  if (!variant) return null;

  const dark = source === "landing";
  const { id, priceCents, compareAtPriceCents, label } = variant;
  const href = { ...getLocalizedProductHref(product, locale), query: { v: id } };
  const perLiter = getVariantPricePerLiterCents(priceCents, id, label);
  const discount = getVariantDiscountInfo(priceCents, compareAtPriceCents);
  const stock = getAvailableQty(productId, id);
  const inCart = lines.find(line => line.productId === productId && line.variantId === id)?.qty ?? 0;
  const limit = stock !== null && stock > 0 && inCart >= Math.min(99, stock);
  const image = variant.imageSrc || product.imageSrc;
  const eventKeys = { productKey: productId, variantKey: id };
  const muted = dark ? "text-stone-300" : "text-[#695c50]";
  const accent = dark ? "text-[#D5B27F]" : "text-[#244333]";
  const onOpen = () => track({ type: "product_click", ...eventKeys });
  const title = product.title;
  const family = productId.replace(/-latta$/, "");
  const guide = ["evo", "fruttato-leggero", "fruttato-medio", "fruttato-intenso"].includes(family)
    ? t(family) : null;

  async function onAdd() {
    setAdding(true);
    setError(false);
    try {
      const result = await add({ productId, variantId: id, qty: 1 }, { title, variantLabel: label });
      if (!result.addedQty) { setError(true); return; }
      track({ type: "add_to_cart", ...eventKeys, data: {
        source, selectionMethod: selected ? "explicit" : "direct", qty: result.addedQty, unitPriceCents: priceCents,
      } });
    } catch { setError(true); }
    finally { setAdding(false); }
  }

  return (
    <article data-commerce={productId} className={`group flex min-w-0 flex-col rounded-[5px] border shadow-sm ${dark
      ? "border-[#354536] bg-[#111b13] text-stone-100"
      : "border-[#e8dfd5] bg-white text-[#1f1a17]"}`}>
      <div className={`grid flex-1 items-center sm:block ${list ? "grid-cols-[32%_minmax(0,1fr)]" : "grid-cols-1"}`}>
        <div className="relative">
        <Link data-testid="product-card" data-slug={product.slug} href={href} prefetch={false} onClick={onOpen}
          aria-label={title + " · " + label}
          className={`relative block overflow-hidden rounded-[5px] sm:h-56 lg:h-60 ${list ? "h-40" : "h-52"}`}>
          {image && (dark ? <Image fill src={image} alt={title + " · " + label} className="object-contain p-2 transition-transform duration-500 group-hover:scale-105" sizes="(max-width:639px) 140px, 320px" /> : <ProductCardImage src={image} alt={title + " · " + label} sizes="(max-width:639px) 140px, 320px" />)}
        </Link>
        {source === "shop" && <FavoriteButton />}
        </div>
        <div className="min-w-0 px-3 pt-3 sm:px-4">
          <h3 className="font-serif text-xl leading-tight [overflow-wrap:anywhere] sm:text-2xl">
            <Link href={href} prefetch={false} onClick={onOpen}>{title}</Link>
          </h3>
          <p className={`mt-1 text-xs leading-snug ${muted}`}>{product.subtitle}{guide && <> · {guide}</>}</p>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-2 text-sm" aria-live="polite">
            <strong className={`text-xl ${accent}`}>{formatStorefrontPrice(priceCents, locale)}</strong>
            {discount && <><del className={muted}>{formatStorefrontPrice(discount.compareAtPriceCents, locale)}</del>
              <span className={dark ? "text-[#D5B27F]" : "text-[#9E3B2E]"}>−{discount.discountPct}%</span></>}
          </div>
          <p className={`text-xs ${muted}`}>{perLiter !== null && formatPricePerLiter(perLiter, locale) + " · "}{t("vat")}</p>
          <p className="mt-2 text-xs font-semibold">{label}</p>
        </div>
      </div>
      <div className="px-3 pb-3 sm:px-4 sm:pb-4">
        {variants.length > 1 && <div role="group" aria-label={t("format")} className="mt-2 flex flex-wrap gap-1">
          {variants.map(v => (
            <button type="button" key={v.id} aria-pressed={id === v.id} disabled={adding}
              className={`min-h-10 flex-1 whitespace-nowrap rounded-[5px] border px-1 text-xs font-semibold transition-colors ${id === v.id
                ? dark ? "border-[#d5b27f] bg-[#d5b27f] text-[#111b13]" : "border-[#244333] bg-[#244333] text-white"
                : dark ? "border-[#58695a]" : "border-[#d7cbbb]"}`}
              onClick={() => {
                if (id === v.id) return;
                select(v.id);
                setError(false);
                track({ type: "select_variant", productKey: productId, variantKey: v.id });
              }}>{getCleanSize(v.id, locale) || v.label}</button>
          ))}
        </div>}
        <div className="my-2 flex items-center justify-between gap-1 text-xs">
          {stock === null && stockFailed ?
            <button type="button" className="underline" onClick={() => void refreshCatalogStock()}>{t("again")}</button> :
          <span>{stock === null ? t("checking") : stock <= 0 ? t("sold") : limit ? t("limit") : t("available")}</span>}
          <Link href={href} prefetch={false} onClick={onOpen} className={`py-1 underline underline-offset-4 ${accent}`}>{t("details")}</Link>
        </div>
        <button type="button" disabled={adding || stock === null || stock <= 0 || limit} onClick={onAdd}
          className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-[5px] px-2 py-2 text-xs font-semibold tracking-wide text-white transition-colors disabled:opacity-60 ${dark
            ? "bg-[#3D5A3D] hover:bg-[#486948]" : "bg-[#132c1c] hover:bg-[#244333]"}`}>
          <ShoppingCart className="size-4" />{t("add")}
        </button>
        {error && <p role="alert" className="mt-1 text-xs">{t("failed")}</p>}
        <p className={`mt-2 text-center text-xs ${muted}`}><ShippingNote productId={productId} cents={priceCents} /></p>
      </div>
    </article>
  );
}

export function LandingProducts({ ids, fixedVariant }: { ids: string[]; fixedVariant?: string }) {
  const { catalog } = useCart();
  const t = useTranslations("Cart.commerce");
  const sent = useRef(false);
  useCatalogStock();
  const products = catalog.filter(p => ids.includes(p.id) && p.variants.some(v => !fixedVariant || v.id === fixedVariant));
  useEffect(() => {
    if (products.length && !sent.current) {
      sent.current = true;
      track({ type: "view_item_list", data: { itemsCount: products.length } });
    }
  }, [products.length]);
  if (!products.length) return null;
  return (
    <section className="relative border-b border-[#2D3E30] bg-[#0D130E] px-3 py-5 sm:px-6 lg:py-8">
      <div className={`mx-auto grid gap-4 sm:grid-cols-2 ${products.length === 2 ? "max-w-3xl" : "max-w-6xl lg:grid-cols-3"}`}>
        {products.map(p => <CommerceCard key={p.id} source="landing" productId={p.id} fixedVariant={fixedVariant} />)}
      </div>
      <p className="mx-auto mt-5 max-w-3xl text-center text-sm text-[#D5B27F]">{t("direct")}</p>
    </section>
  );
}
