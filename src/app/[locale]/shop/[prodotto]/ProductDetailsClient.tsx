"use client";

import { convertStorefrontCents, formatMoney, formatStorefrontPrice, storefrontCurrency } from "@/lib/money";
import {
  formatPricePerLiter,
  formatSavingsLabel,
  getVariantDiscountInfo,
  getVariantPricePerLiterCents,
} from "@/lib/variantPricing";

import { isUniformProductImage, shouldContainProductImage } from "@/lib/productImageFit";

import Image from "next/image";
import { useMemo, useState, useEffect, useRef } from "react";
import { track } from "@/lib/analytics/track";
import { motion, AnimatePresence } from "motion/react";
import { useLocale, useTranslations } from "next-intl";
import { useCart } from "@/context/CartContext";
import {
  Minus,
  Plus,
  ShoppingCart,
  Truck,
  Check,
  X,
  Droplets,
  Warehouse,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  ChevronDown,
  Leaf,
} from "lucide-react";
import Link from "next/link";

import type { Locale } from "@/i18n/pathnames";
import { getPathname } from "@/i18n/routing";
import { CommerceCard, ShippingNote, useCatalogStock } from "@/components/shop/CommerceCard";
import type { ProductSpecData, SensoryIndicator, TechSpec, ProductDetailsLabels, ProductDetailsDetailLabels } from "./productDetailsData";
import { getCleanSize, getLocalizedProductHref } from "@/lib/productSlugs";
import { goToCassa } from "@/lib/client/goToCassa";
import { translateCartCheckoutError } from "@/lib/cartI18n";

type Specs = Record<string, string>;

type ProductVariant = {
  id: string;
  label: string;
  description?: string;
  priceCents: number;
  compareAtPriceCents?: number;
  sku?: string;
  imageSrc?: string;
  imageAlt?: string;
  specs?: Specs;
  stock?: number;
  title?: string;
};

type PurchaseInfo = {
  caratteristiche?: string;
  imballaggio?: string;
  spedizione?: string;
  resi?: string;
};

type Product = {
  id: string;
  slug: string;
  category: string;
  title: string;
  subtitle?: string;
  badge?: string;
  merchBadge?: string | null;
  imageSrc: string;
  imageAlt: string;
  description: string;
  variants: ProductVariant[];
  specsTitle?: string;
  specs?: Specs;
  purchaseInfo?: PurchaseInfo;
};

type FormatNavItem = {
  productId: string;
  variantId: string;
  label: string;
};

type GalleryImageItem = {
  src: string;
  alt: string;
  productId: string;
  variantId: string;
  label: string;
};

function buildProductUrl(product: Product, locale: string) {
  return getPathname({ locale: locale as Locale, href: getLocalizedProductHref(product, locale) });
}

export default function ProductDetailsClient({
  product,
  initialVariantId,
  relatedProducts = [],
  labels,
  detailLabels,
  specsMap,
}: {
  product: Product;
  initialVariantId?: string;
  relatedProducts?: Product[];
  labels: ProductDetailsLabels;
  detailLabels: ProductDetailsDetailLabels;
  specsMap: Record<string, ProductSpecData>;
}) {
  const locale = useLocale();
  const text = labels;
  const detailText = detailLabels;
  const { add, lines, count: cartCount, catalog, getAvailableQty, stockFailed, refreshCatalogStock, shippingRule, promoApplied, countryCode } = useCart();
  const t = useTranslations("Cart");
  useCatalogStock();

  const allTranslatedProducts = useMemo(() => [product, ...relatedProducts], [product, relatedProducts]);

  const [currentProduct, setCurrentProduct] = useState<Product>(product);


  // Varianti e logica di selezione iniziale
  const variants = useMemo(() => (currentProduct.variants?.length ? currentProduct.variants : []), [currentProduct.variants]);
  const firstVariantId = variants[0]?.id;
  const safeInitialVariantId =
    initialVariantId && variants.some((v) => String(v.id) === String(initialVariantId))
      ? initialVariantId
      : firstVariantId;

  const [selectedVariantId, setSelectedVariantId] = useState<string | undefined>(safeInitialVariantId);
  const explicitSelection = useRef<string | null>(null);

  const selectedVariant = useMemo(() => {
    return variants.find((v) => String(v.id) === String(selectedVariantId)) ?? variants[0];
  }, [variants, selectedVariantId]);

  const formatNavGroups = useMemo(() => {
    const family = currentProduct.id.replace(/-latta$/, "");
    const bottle = allTranslatedProducts.find(p => p.id === family);
    const can = allTranslatedProducts.find(p => p.id === family + "-latta");
    const options = (p?: Product) => p?.variants.map(v => ({
      productId: p.id, variantId: v.id, label: getCleanSize(v.id, locale) || v.label,
    })) ?? [];
    return can ? { bottle: options(bottle), can: options(can) } : null;
  }, [allTranslatedProducts, currentProduct.id, locale]);

  function trackVariantSelection(productKey: string, variantKey: string) {
    const key = `${productKey}:${variantKey}`;
    if (explicitSelection.current === key) return;
    explicitSelection.current = key;
    track({ type: "select_variant", productKey, variantKey });
  }

  function handleFormatSelect(item: FormatNavItem) {
    const target = allTranslatedProducts.find(p => p.id === item.productId);
    if (!target || (target.id === currentProduct.id && item.variantId === selectedVariantId)) return;
    trackVariantSelection(item.productId, item.variantId);
    setCurrentProduct(target);
    setSelectedVariantId(item.variantId);
    setAdded(false);
    const url = new URL(window.location.href);
    url.pathname = buildProductUrl(target, locale);
    url.searchParams.set("v", item.variantId);
    window.history.replaceState(null, "", url);
  }


  // Gestione Galleria Immagini
  const galleryItems = useMemo<GalleryImageItem[]>(() => {
    const items: GalleryImageItem[] = [];
    const addedSrcs = new Set<string>();

    const addImage = (src: string, alt: string, prodId: string, varId: string, label: string) => {
      if (!src || addedSrcs.has(src)) return;
      addedSrcs.add(src);
      items.push({ src, alt, productId: prodId, variantId: varId, label });
    };

    if (formatNavGroups) {
      // It belongs to a format family! Let's pull from all family items
      const allFamilyItems: FormatNavItem[] = [
        ...(formatNavGroups.bottle || []),
        ...(formatNavGroups.can || []),
      ];

      allFamilyItems.forEach((item) => {
        // Find corresponding product in catalog
        const rawProd = (catalog as Product[]).find((p) => p.id === item.productId);
        if (!rawProd) return;
        const rawVar = rawProd.variants?.find((v) => String(v.id) === String(item.variantId));
        if (rawVar && rawVar.imageSrc) {
          addImage(
            rawVar.imageSrc,
            rawVar.imageAlt || rawVar.label || rawProd.title,
            item.productId,
            item.variantId,
            item.label
          );
        } else if (rawProd.imageSrc) {
          addImage(
            rawProd.imageSrc,
            rawProd.imageAlt || rawProd.title,
            item.productId,
            item.variantId,
            item.label
          );
        }
      });
    } else {
      // Normal single product, just map its own variants
      variants.forEach((v) => {
        if (v.imageSrc) {
          const cleanLabel = v.label
            .replace(/Bottiglia|Latta|Can/gi, "")
            .replace("ml", " ml")
            .replace("lt", " L")
            .replace("L", " L")
            .trim();
          addImage(v.imageSrc, v.imageAlt || v.label, currentProduct.id, v.id, cleanLabel);
        }
      });
      // Fallback to main product image if no images added
      if (items.length === 0 && currentProduct.imageSrc) {
        addImage(currentProduct.imageSrc, currentProduct.imageAlt || currentProduct.title, currentProduct.id, selectedVariantId || "", "");
      }
    }

    return items;
  }, [formatNavGroups, currentProduct, variants, selectedVariantId, catalog]);

  const galleryImages = useMemo(() => galleryItems.map((item) => item.src), [galleryItems]);

  const activeImage = selectedVariant?.imageSrc || currentProduct.imageSrc;

  // Gestione Quantità
  const [qty, setQty] = useState(1);
  const [isAdding, setIsAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [checkoutLoading, setCheckoutLoading] = useState(false);


  const cartAmounts = useMemo(() => {
    return lines.reduce((totals, line) => {
      const cartProduct = catalog.find((item) => item.id === line.productId);
      const cartVariant = cartProduct?.variants.find((item) => item.id === line.variantId);
      const cents = cartVariant?.priceCents ?? 0;
      return {
        eurCents: totals.eurCents + cents * line.qty,
        localCents: totals.localCents + convertStorefrontCents(cents, locale) * line.qty,
      };
    }, { eurCents: 0, localCents: 0 });
  }, [lines, catalog, locale]);

  const viewedVariant = useRef<string | null>(null);
  useEffect(() => {
    const key = `${currentProduct.id}:${selectedVariant.id}`;
    if (viewedVariant.current === key) return;
    viewedVariant.current = key;
    track({
      type: "product_view", productKey: currentProduct.id, variantKey: selectedVariant.id,
      data: { unitPriceCents: selectedVariant.priceCents },
    });
  }, [currentProduct.id, selectedVariant.id, selectedVariant.priceCents]);
  const availableStock = getAvailableQty(currentProduct.id, selectedVariant.id);
  const inCart = lines.find(line => line.productId === currentProduct.id && line.variantId === selectedVariant.id)?.qty ?? 0;
  const loadingAvail = availableStock === null;
  const maxQty = Math.max(0, Math.min(99, availableStock ?? 0) - inCart);
  const isOutOfStock = maxQty === 0;

  useEffect(() => {
    setQty((q) => {
      if (maxQty <= 0) return 1;
      return Math.min(Math.max(1, q), maxQty);
    });
    setAdded(false);
    setErrorMessage("");
  }, [maxQty, selectedVariantId]);

  // Gestione Tabs Descrizione Sotto
  const [activeTab, setActiveTab] = useState("descrizione");

  // Carrello ed Acquisto Diretto
  const handleAddToCart = async () => {
    if (isOutOfStock || isAdding) return;
    setIsAdding(true);
    setErrorMessage("");
    const safeQty = Math.min(Math.max(1, qty), maxQty);


    try {
      const result = await add(
        {
          productId: currentProduct.id,
          variantId: selectedVariant.id,
          qty: safeQty,
        },
        {
          title: currentProduct.title,
          variantLabel: selectedVariant.label,
        }
      );
      if (result.status === "rejected") {
        setErrorMessage(text.outOfStock);
        return;
      }
      if (result.addedQty > 0) track({
        type: "add_to_cart", productKey: currentProduct.id, variantKey: selectedVariant.id,
        data: {
          source: "product", qty: result.addedQty, unitPriceCents: selectedVariant.priceCents,
          selectionMethod: explicitSelection.current === `${currentProduct.id}:${selectedVariant.id}` ? "explicit" : "default",
        },
      });
      setAdded(true);
      setTimeout(() => setAdded(false), 2200);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : text.outOfStock);
    } finally {
      setIsAdding(false);
    }
  };

  const handleDirectCheckout = async () => {
    if (isAdding || checkoutLoading || !lines.length) return;
    if (countryCode !== "IT") return setErrorMessage(t("commerce.italyOnly"));
    setCheckoutLoading(true);
    setErrorMessage("");
    try {
      const promotionCode = promoApplied?.code;
      const response = await fetch("/api/checkout/", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: lines, promotionCode, locale, countryCode }),
      });
      if (!response.ok) throw new Error();
      const quote = await response.json();
      if (!quote.payment || (promotionCode && !quote.promotionApplied)) {
        setErrorMessage(t("errors.price_changed"));
        return;
      }
      const { currency, totalCents } = quote.payment;
      const result = await goToCassa(lines, { countryCode, promotionCode, totalCents: quote.totalCents,
        expectedPayment: { currency, totalCents } });
      if (!result.ok) setErrorMessage(translateCartCheckoutError(result.message, t));
    } catch { setErrorMessage(t("errors.checkout_unavailable")); }
    finally { setCheckoutLoading(false); }
  };

  // Prezzo calcolato
  const variantPriceCents = selectedVariant?.priceCents ?? variants[0]?.priceCents ?? 0;
  const totalPriceFormatted = formatMoney(convertStorefrontCents(variantPriceCents, locale) * qty, storefrontCurrency(locale), locale);


  // Lightbox Immagini Gallery
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);

  const openLightbox = (index: number) => {
    setLightboxIndex(index);
    setIsLightboxOpen(true);
  };

  const nextLightboxImage = () => {
    setLightboxIndex((prev) => (prev + 1) % galleryImages.length);
  };

  const prevLightboxImage = () => {
    setLightboxIndex((prev) => (prev - 1 + galleryImages.length) % galleryImages.length);
  };


  // Dati statici personalizzati per gli oli principali
  const isEvo = currentProduct.id === "evo" || currentProduct.id === "evo-latta";

  const descriptionParagraph = selectedVariant?.description || currentProduct.description;



  // Icona personalizzata dell'Italia in SVG circolare ad alta qualità
  const ItalyIcon = (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none">
      <clipPath id="italy-circle-clip">
        <circle cx="12" cy="12" r="10" />
      </clipPath>
      <g clipPath="url(#italy-circle-clip)">
        <rect x="2" y="2" width="6.7" height="20" fill="#009246" />
        <rect x="8.7" y="2" width="6.7" height="20" fill="#ffffff" />
        <rect x="15.4" y="2" width="6.7" height="20" fill="#ce2b37" />
      </g>
      <circle cx="12" cy="12" r="10" stroke="#e5e5e5" strokeWidth="1" />
    </svg>
  );

  const currentTabContent = useMemo(() => {
    const specsData = (specsMap[currentProduct.id] || specsMap[currentProduct.id.replace('-latta', '')] || {
      sensory: [],
      techSpecs: [],
      caratteristiche: descriptionParagraph || detailText.defaultDescription,
      abbinamenti: "",
      ingredienti: "",
      valoriNutrizionali: [],
    }) as ProductSpecData;

    if (activeTab === "specifiche") {
      const mergedSpecs = {
        ...(currentProduct.specs || {}),
        ...(selectedVariant?.specs || {}),
      };

      const rows = Object.entries(mergedSpecs)
        .filter(([, v]) => v != null && String(v).trim().length > 0)
        .map(([k, v]) => ({ k, v: String(v) }));

      if (rows.length === 0) {
        return (
          <p className="text-neutral-500 text-sm italic">
            {detailText.noSpecs}
          </p>
        );
      }

      return (
        <div className="animate-in fade-in duration-300">
          <div className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white">
            {rows.map((r) => (
              <div key={r.k} className="grid grid-cols-2 gap-4 px-4 py-3 text-sm">
                <div className="text-neutral-700 font-medium">{r.k}</div>
                <div className="text-right text-neutral-900">{r.v}</div>
              </div>
            ))}
          </div>
        </div>
      );
    }

    switch (activeTab) {
      case "descrizione":
        return (
          <div className="animate-in fade-in duration-300">
            <p className="text-[#1a1a1a] text-[15px] font-normal leading-relaxed mb-8">
              {descriptionParagraph || detailText.defaultDescription}
            </p>

            {/* Indicatori Sensoriali */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-6 py-6 border-y border-neutral-200 mb-8">
              {specsData.sensory.map((indicator: SensoryIndicator, idx: number) => (
                <div key={idx}>
                  <h5 className="text-[11px] font-bold tracking-widest text-neutral-500 uppercase">
                    {indicator.label}
                  </h5>
                  <div className="text-sm font-bold text-neutral-800 mt-1">
                    {indicator.value}
                  </div>
                  {indicator.type === "dots" ? (
                    <div className="flex items-center gap-1.5 mt-2">
                      {Array.from({ length: 5 }).map((_, i) => {
                        const dotsVal = indicator.dots || 0;
                        const isFull = i < Math.floor(dotsVal);
                        const isHalf = !isFull && (i < dotsVal);
                        return (
                          <span
                            key={i}
                            className={`h-2.5 w-2.5 rounded-full ${
                              isFull
                                ? "bg-[#B5945B]"
                                : isHalf
                                  ? "bg-[#B5945B]/65"
                                  : "bg-neutral-200"
                            }`}
                          />
                        );
                      })}
                    </div>
                  ) : (
                    <div className="mt-2.5">
                      <span
                        className="inline-block h-3.5 w-3.5 rounded-full border border-neutral-100/85 shadow-sm animate-in zoom-in duration-300"
                        style={{ backgroundColor: indicator.color }}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Informazioni di Raccolta e Cultivar */}
            <div className="grid grid-cols-2 gap-3 pt-2 sm:grid-cols-3 sm:gap-6 [overflow-wrap:anywhere]">
              {specsData.techSpecs.map((spec: TechSpec, idx: number) => (
                <div key={idx}>
                  <div className="text-[11px] font-bold text-neutral-500 tracking-wider">
                    {spec.label}
                  </div>
                  <div className="text-sm font-bold text-neutral-900 mt-1">
                    {spec.value}
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      case "caratteristiche":
        return (
          <p className="text-[#1a1a1a] text-[15px] font-normal leading-relaxed animate-in fade-in duration-300">
            {specsData.caratteristiche}
          </p>
        );
      case "abbinamenti":
        return (
          <p className="text-[#1a1a1a] text-[15px] font-normal leading-relaxed animate-in fade-in duration-300">
            {specsData.abbinamenti}
          </p>
        );
      case "ingredienti":
        return (
          <p className="text-[#1a1a1a] text-[15px] font-normal leading-relaxed animate-in fade-in duration-300">
            {specsData.ingredienti}
          </p>
        );
      case "valori nutrizionali":
        return (
          <div className="overflow-x-auto animate-in fade-in duration-300">
            <table className="min-w-full divide-y divide-neutral-200 text-sm text-[#1a1a1a] font-normal">
              <thead>
                <tr className="border-b border-neutral-200">
                  <th className="py-2.5 text-left font-bold text-neutral-900">
                    {detailText.averageValues}
                  </th>
                  <th className="py-2.5 text-right font-bold text-neutral-900">
                    {detailText.quantityLabel}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {specsData.valoriNutrizionali.map((row: { k: string; v: string }, idx: number) => (
                  <tr key={idx}>
                    <td className={`py-3 ${row.k.startsWith("-") ? "pl-4 text-neutral-500 font-medium" : "font-semibold text-neutral-800"}`}>
                      {row.k}
                    </td>
                    <td className="py-3 text-right font-bold text-neutral-900">
                      {row.v}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      default:
        return null;
    }
  }, [activeTab, descriptionParagraph, currentProduct, selectedVariant, detailText, specsMap]);

  const recommendations = allTranslatedProducts.filter(p => p.id !== currentProduct.id && p.id !== "prodotto-test")
    .slice(0, isEvo ? 3 : 4);

  // FAQ State
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(null);

  const toggleFaq = (idx: number) => {
    setOpenFaqIndex(openFaqIndex === idx ? null : idx);
  };

  const currentFaqs = text.faqs || [];
  const italyShippingThreshold = formatStorefrontPrice(shippingRule.freeShippingThresholdCents, locale);
  const italyShippingFee = formatStorefrontPrice(shippingRule.shippingFlatCents, locale);

  const shopLabel = detailText.shopLabel;
  const homePath = locale === "it" ? "/" : `/${locale}`;
  const shopPath = getPathname({ locale: locale as Locale, href: "/shop" });
  const breadcrumbTitle = selectedVariant?.title
    ? selectedVariant.title
    : (selectedVariant?.label ? `${currentProduct.title} - ${selectedVariant.label}` : currentProduct.title);

  const categoryLabel = currentProduct.id === "vino" ? detailText.vinoCategory : detailText.oilCategory;

  return (
    <>
      {/* Breadcrumb sottile reattivo */}
      <nav className="mb-2 flex items-center gap-2 text-[10px] font-medium tracking-[0.2em] text-[#8B7355] uppercase">
        <Link href={homePath} className="hover:text-[#B5945B] transition-colors">Home</Link>
        <span className="text-[#D6D3D1]">/</span>
        <Link href={shopPath} className="hover:text-[#B5945B] transition-colors">{shopLabel}</Link>
        <span className="text-[#D6D3D1]">/</span>
        <span className="truncate text-neutral-900 font-bold">{breadcrumbTitle}</span>
      </nav>

      {/* SEZIONE SUPERIORE: FOTO & ACQUISTO */}
      <div className="grid min-w-0 items-start gap-2 lg:grid-cols-2 lg:gap-x-12 lg:gap-y-3">
        <div className="lg:col-start-2">
          {/* Categoria */}
          <div className="hidden lg:flex items-center gap-2 mb-1.5">
            <span className="text-[10px] font-bold tracking-[0.2em] text-[#B5945B] uppercase">
              {categoryLabel}
            </span>
          </div>

          <div>
            <h1 className="font-serif text-balance text-2xl sm:text-3xl lg:text-4xl font-light leading-[1.1] tracking-tight text-[#0F0E0C]">
              {(selectedVariant?.title || currentProduct.title).replace(/(\d) (ml|lt|L)$/i, "$1\u00a0$2")}
              {selectedVariant?.label && !selectedVariant?.title ? ` - ${selectedVariant.label}` : ""}
            </h1>
          </div>
        </div>
        <div className="min-w-0 lg:col-start-1 lg:row-start-1 lg:row-span-2">
          {/* Visualizzatore Principale */}
          <div className="relative overflow-hidden rounded-[5px] bg-[#FAF7F2] border border-[#E7DEC8] h-44 sm:h-60 lg:h-auto lg:aspect-[4/5] shadow-[0_12px_40px_rgba(0,0,0,0.03)] group">
            {/* Badges in alto a sinistra/destra */}
            <div className="absolute left-4 right-4 top-4 z-10 flex items-center justify-between pointer-events-none select-none w-[calc(100%-32px)]">
              {(() => {
                const defaultBadgesMap: Record<string, string> = {
                  "fruttato-medio": currentProduct.badge || "",
                  "fruttato-intenso": currentProduct.badge || "",
                  "evo": currentProduct.badge || "",
                  "tartufo": currentProduct.badge || "",
                  "peperoncino": currentProduct.badge || "",
                };

                const rawDefaultBadge = defaultBadgesMap[currentProduct.id] !== undefined
                  ? defaultBadgesMap[currentProduct.id]
                  : (currentProduct.badge || "");

                if (!rawDefaultBadge) return <div />;

                return (
                  <div className="rounded-[4px] bg-[#d29b46] px-2 py-[3px] text-[9px] font-bold tracking-[0.08em] text-white uppercase shadow-sm">
                    {rawDefaultBadge}
                  </div>
                );
              })()}

              {(() => {
                const rawMerchBadge = currentProduct.merchBadge || "";
                if (!rawMerchBadge) return null;
                const upperMerch = rawMerchBadge.toUpperCase();
                const MERCH_BADGES: Record<string, Record<string, string>> = {
                  PIU_VENDUTO: { it: "Più venduto", en: "Best seller", de: "Bestseller", nl: "Bestseller", da: "Bestseller", no: "Bestseller" },
                  IN_OFFERTA: { it: "In offerta", en: "Special offer", de: "Im Angebot", nl: "Aanbieding", da: "Tilbud", no: "Tilbud" },
                  NOVITA: { it: "Novità", en: "New", de: "Neu", nl: "Nieuw", da: "Nyhed", no: "Nyhet" },
                  HOT: { it: "Hot", en: "Hot", de: "Hot", nl: "Hot", da: "Hot", no: "Hot" },
                  IN_HOME: { it: "In home", en: "Featured", de: "Empfohlen", nl: "Aanbevolen", da: "Udvalgt", no: "Utvalgt" },
                };
                const translatedMerchBadge = MERCH_BADGES[upperMerch]
                  ? (MERCH_BADGES[upperMerch][locale] ?? MERCH_BADGES[upperMerch].en)
                  : rawMerchBadge;

                return (
                  <div className="rounded-[4px] border border-[#ddd7ce] bg-white/92 px-2 py-[3px] text-[9px] font-bold tracking-[0.08em] text-[#1f1a17] uppercase shadow-sm backdrop-blur-sm">
                    {translatedMerchBadge}
                  </div>
                );
              })()}
            </div>

            <AnimatePresence initial={false} mode="wait">
              {activeImage ? (
                <motion.div
                  key={activeImage}
                  initial={{ opacity: 0, filter: "blur(4px)" }}
                  animate={{ opacity: 1, filter: "blur(0px)" }}
                  exit={{ opacity: 0, filter: "blur(4px)" }}
                  transition={{ duration: 0.3 }}
                  className="absolute inset-0"
                >
                  <Image
                    src={activeImage}
                    alt={breadcrumbTitle}
                    fill
                    className={`${isUniformProductImage(activeImage) || shouldContainProductImage(activeImage) ? "object-contain" : "object-cover"} ${shouldContainProductImage(activeImage) ? "p-6 sm:p-8" : ""} cursor-zoom-in transition-transform duration-500 group-hover:scale-[1.02]`}
                    sizes="(max-width: 1024px) 100vw, 50vw"
                    priority
                    onClick={() => openLightbox(galleryImages.indexOf(activeImage))}
                  />
                </motion.div>
              ) : (
                <div className="absolute inset-0 grid place-items-center">
                  <div className="text-center text-xs font-semibold text-neutral-400">
                    {currentProduct.title}
                  </div>
                </div>
              )}
            </AnimatePresence>
          </div>

          {/* Miniature */}
          {galleryItems.length > 1 && (
            <div className="flex flex-wrap justify-center gap-1 mt-1 lg:gap-2 lg:mt-3">
              {galleryItems.map((item, idx) => {
                const isActive = item.src === activeImage;
                const thumbLabel = item.label
                  .replace(/Bottiglia|Latta|Can/gi, "")
                  .trim();

                return (
                  <motion.button
                    key={idx}
                    type="button"
                    whileHover={{ scale: 1.04 }}
                    whileTap={{ scale: 0.96 }}
                    onClick={() => handleFormatSelect(item)}
                    className="relative flex flex-col items-center gap-1 cursor-pointer group/thumb w-10 lg:w-14"
                  >
                    <div className={`relative aspect-square w-full overflow-hidden rounded-[5px] bg-[#FAF7F2] border transition-all ${
                      isActive ? "border-2 border-[#B5945B] ring-1 ring-[#B5945B]/20" : "border-neutral-200 hover:border-neutral-400"
                    }`}>
                      <Image
                        src={item.src}
                        alt={item.alt || `${idx + 1}`}
                        fill
                        className={`${isUniformProductImage(item.src) || shouldContainProductImage(item.src) ? "object-contain" : "object-cover"} ${shouldContainProductImage(item.src) ? "p-1.5" : ""} transition-transform duration-300 group-hover/thumb:scale-105`}
                        sizes="72px"
                      />
                    </div>
                    {thumbLabel && (
                      <span className={`hidden lg:block text-[9px] font-semibold tracking-wide text-center truncate w-full transition-colors ${
                        isActive ? "text-[#B5945B] font-bold" : "text-neutral-500 group-hover/thumb:text-neutral-700"
                      }`}>
                        {thumbLabel}
                      </span>
                    )}
                  </motion.button>
                );
              })}
            </div>
          )}
        </div>

        {/* COLONNA DESTRA: DETTAGLI PRODOTTO E ACQUISTO */}
        <div className="min-w-0 lg:col-start-2">
          {/* Prezzo e Informazioni Fiscali */}
          {(() => {
            const selectedDiscount = getVariantDiscountInfo(variantPriceCents, selectedVariant?.compareAtPriceCents);
            const selectedPerLiterCents = selectedVariant
              ? getVariantPricePerLiterCents(variantPriceCents, selectedVariant.id, selectedVariant.label)
              : null;

            return (
              <div className="mt-1 flex flex-col gap-1">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-sans text-2xl sm:text-3xl font-extrabold text-[#0A0A0A] tracking-tight">
                    {formatStorefrontPrice(variantPriceCents, locale)}
                  </span>
                  {selectedDiscount && (
                    <>
                      <span className="font-sans text-lg sm:text-xl font-medium text-neutral-400 line-through">
                        {formatStorefrontPrice(selectedDiscount.compareAtPriceCents, locale)}
                      </span>
                      <span className="inline-flex items-center self-center rounded-[5px] bg-[#9E3B2E] px-3 py-1 text-sm sm:text-base font-extrabold tracking-wide text-white shadow-xs">
                        -{selectedDiscount.discountPct}%
                      </span>
                      <span className="hidden sm:inline text-base font-extrabold tracking-tight text-[#9E3B2E]">
                        {formatSavingsLabel(selectedDiscount.savingsCents, locale)}
                      </span>
                    </>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold uppercase tracking-[0.15em] text-[#8B7355]">
                    {selectedVariant.label}
                  </span>
                  {selectedPerLiterCents != null && (
                    <span className={`font-bold ${selectedDiscount ? "text-[#9E3B2E]" : "text-neutral-700"}`}>
                      · {formatPricePerLiter(selectedPerLiterCents, locale)}
                    </span>
                  )}
                  <span className="text-[11px] text-neutral-600 tracking-wide">
                    | {t("commerce.vat")}
                  </span>
                </div>
              </div>
            );
          })()}


          <p className="mt-2 text-sm leading-snug text-[#51493e]">{descriptionParagraph}</p>
          <div className="mt-3 space-y-2">
            {([["bottle", formatNavGroups ? text.bottleFormat : text.format,
                formatNavGroups?.bottle ?? variants.map(v => ({ productId: currentProduct.id, variantId: v.id, label: getCleanSize(v.id, locale) || v.label }))],
              ["can", text.canFormat, formatNavGroups?.can ?? []]] as const).map(([group, label, items]) =>
              items.length > 0 && (
                <div role="group" aria-label={label} key={group} className="flex items-center gap-2">
                  <span className="w-[28%] shrink-0 text-xs font-semibold text-[#695c50] [overflow-wrap:anywhere]">{label}</span>
                  <div className="flex flex-1 flex-wrap gap-1">
                    {items.map(item => {
                      const active = item.productId === currentProduct.id && item.variantId === selectedVariantId;
                      return (
                        <button key={item.variantId} type="button" aria-pressed={active} disabled={isAdding}
                          onClick={() => handleFormatSelect(item)}
                          className={`min-h-10 min-w-12 flex-1 whitespace-nowrap rounded-[5px] border px-1 text-xs font-semibold transition-colors ${active
                            ? "border-[#244333] bg-[#244333] text-white" : "border-[#d7cbbb] bg-white hover:border-[#8B7355]"}`}>
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )
            )}
          </div>

          <div className="my-3 p-2 border border-[#E7DEC8] rounded-[5px] bg-[#FAF6EE] flex items-center justify-between shadow-sm">
            <div className="flex flex-col">
              <span className="text-xs font-bold uppercase tracking-[0.15em] text-[#8B7355]">
                {text.quantity}
              </span>
              <div className="flex items-center gap-1.5 mt-1.5">
                <span className={`h-1.5 w-1.5 rounded-full ${
                  loadingAvail 
                    ? "bg-neutral-300 animate-pulse" 
                    : isOutOfStock 
                      ? "bg-red-500" 
                      : "bg-[#B5945B]"
                }`} />
                <span className="text-[10px] font-semibold text-neutral-500 leading-none">
                  {loadingAvail 
                    ? stockFailed ? <button type="button" className="underline" onClick={() => void refreshCatalogStock()}>{t("commerce.again")}</button> : text.checking
                    : isOutOfStock 
                      ? text.outOfStock 
                      : maxQty < 15 
                        ? text.maxLimit.replace("{max}", String(maxQty)) 
                        : text.available
                  }
                </span>
              </div>
            </div>

            <div className="flex items-center border border-neutral-300 bg-white rounded-[5px] overflow-hidden shadow-sm">
              <button
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                disabled={qty <= 1 || isOutOfStock}
                className="flex h-11 w-11 items-center justify-center text-neutral-500 transition-colors hover:text-neutral-900 disabled:opacity-20 cursor-pointer"
                aria-label={"− " + text.quantity}
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="w-10 text-center text-sm font-bold tabular-nums text-neutral-800">
                {qty}
              </span>
              <button
                onClick={() => setQty((q) => Math.min(maxQty, q + 1))}
                disabled={qty >= maxQty || isOutOfStock}
                className="flex h-11 w-11 items-center justify-center text-neutral-500 transition-colors hover:text-neutral-900 disabled:opacity-20 cursor-pointer"
                aria-label={"+ " + text.quantity}
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>


          {/* Error Message */}
          {errorMessage && (
            <div className="mb-4 text-xs font-semibold text-red-500 bg-red-50/50 border border-red-100 p-3 rounded-[5px]">
              {errorMessage}
            </div>
          )}

          {/* CTA Buttons */}
          <div className="flex flex-col gap-3">
            {/* Aggiungi al Carrello */}
            <motion.button
              whileHover={!isOutOfStock && !isAdding ? { scale: 1.01 } : {}}
              whileTap={!isOutOfStock && !isAdding ? { scale: 0.99 } : {}}
              onClick={handleAddToCart}
              data-testid="add-to-cart" data-product={currentProduct.id} data-variant={selectedVariant.id}
              disabled={isOutOfStock || isAdding}
              className={`flex items-center justify-center gap-2.5 w-full py-4 text-xs font-bold tracking-[0.15em] rounded-[5px] border border-[#B5945B]/60 transition-all cursor-pointer ${
                isOutOfStock
                  ? "bg-neutral-200 text-neutral-400 cursor-not-allowed border-transparent"
                  : isAdding
                    ? "bg-neutral-200 text-neutral-500 cursor-wait border-transparent"
                    : "bg-[#121212] text-white hover:bg-[#1E1E1E] shadow-[0_8px_24px_rgba(0,0,0,0.18)]"
              }`}
            >
              {added ? (
                <>
                  <Check className="h-4.5 w-4.5 text-white animate-bounce" />
                  {text.added}
                </>
              ) : (
                <>
                  <ShoppingCart className="h-4 w-4" />
                  {loadingAvail ? text.checking : isOutOfStock ? (availableStock ? t("commerce.limit") : text.outOfStock) : `${text.addToCart} • ${totalPriceFormatted}`}
                </>
              )}
            </motion.button>

            {cartCount > 0 && cartAmounts.localCents > 0 ? (
              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.99 }}
                disabled={checkoutLoading}
                onClick={handleDirectCheckout}
                className="flex w-full items-center justify-center gap-2.5 rounded-[5px] border border-neutral-900 bg-white py-4 text-xs font-bold tracking-[0.15em] text-neutral-900 transition-all hover:bg-neutral-900 hover:text-white active:scale-[0.985] disabled:opacity-50 disabled:cursor-wait cursor-pointer"
              >
                {checkoutLoading ? (
                  <>
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent shrink-0" />
                    {detailText.redirecting}
                  </>
                ) : (
                  `${text.goToCheckout}`
                )}
              </motion.button>
            ) : null}
          </div>

          <div className="mt-3 flex items-center justify-center gap-2 text-xs text-neutral-700" aria-live="polite">
            <Truck className="size-4 shrink-0" />
            <ShippingNote productId={currentProduct.id} cents={variantPriceCents} qty={qty} />
          </div>
          <p className="mt-2 text-center text-xs text-[#695c50]">{t("commerce.direct")}</p>
          {/* EVO */}
          {isEvo && (
            <div className="grid grid-cols-4 gap-2 py-4 px-2 border border-[#E7DEC8] bg-[#FAF6EE] rounded-[5px] my-5 text-center shadow-[0_4px_20px_rgba(0,0,0,0.02)]">
              <div className="flex flex-col items-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#121212]/5 text-neutral-900 shrink-0">
                  {ItalyIcon}
                </div>
                <span className="text-[10px] font-bold text-[#121212] tracking-wide mt-2">{t("commerce.italian")}</span>
                <span className="text-[9px] text-neutral-500 mt-0.5 leading-none">{t("commerce.origin")}</span>
              </div>

              <div className="flex flex-col items-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-neutral-900/5 text-[#B5945B] shrink-0">
                  <Droplets className="h-5 w-5" />
                </div>
                <span className="text-[10px] font-bold text-[#121212] tracking-wide mt-2">{t("commerce.cold")}</span>
                <span className="text-[9px] text-neutral-500 mt-0.5 leading-none">{t("commerce.quality")}</span>
              </div>

              <div className="flex flex-col items-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-neutral-900/5 text-[#B5945B] shrink-0">
                  <Leaf className="h-5 w-5" />
                </div>
                <span className="text-[10px] font-bold text-[#121212] tracking-wide mt-2">{t("commerce.early")}</span>
                <span className="text-[9px] text-neutral-500 mt-0.5 leading-none">{t("commerce.taste")}</span>
              </div>

              <div className="flex flex-col items-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-neutral-900/5 text-[#B5945B] shrink-0">
                  <Warehouse className="h-5 w-5" />
                </div>
                <span className="text-[10px] font-bold text-[#121212] tracking-wide mt-2">{t("commerce.family")}</span>
                <span className="text-[9px] text-neutral-500 mt-0.5 leading-none">{t("commerce.since")}</span>
              </div>
            </div>
          )}

        </div>

      </div>

      {/* SEZIONE INFERIORE: SCHEDE DETTAGLIATE & FILOSOFIA */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-12 py-16 border-t border-neutral-200 mt-8 items-start">

        {/* Tab + Contenuto Wrapper per unione a cartella su mobile */}
        <div className="lg:col-span-3 grid grid-cols-1 lg:grid-cols-3 gap-0 lg:gap-12 w-full">
          {/* Schede informative */}
          <div 
            className="flex overflow-x-auto pb-0 self-start lg:col-span-1 lg:flex-col lg:overflow-visible lg:border-b-0 lg:pb-0 lg:pr-4 space-x-[-1px] w-full border-b border-[#E5E3DB] lg:border-b-0 no-scrollbar"
            style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
          >
            {(() => {
              const tabs = [
                { id: "descrizione", label: text.description },
                { id: "caratteristiche", label: text.features },
                { id: "abbinamenti", label: text.pairings },
                { id: "ingredienti", label: text.ingredients },
                { id: "valori nutrizionali", label: text.nutrition },
              ];

              const hasSpecs = (currentProduct.specs && Object.keys(currentProduct.specs).length > 0) || 
                               (selectedVariant?.specs && Object.keys(selectedVariant.specs).length > 0);

              if (hasSpecs) {
                tabs.push({ 
                  id: "specifiche", 
                  label: currentProduct.specsTitle || detailText.specifications
                });
              }

              return tabs.map((tab) => {
                const isActive = activeTab === tab.id;

                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`shrink-0 text-xs font-bold tracking-wider transition-all duration-300 cursor-pointer border border-[#E5E3DB] text-center lg:text-left ${
                      isActive 
                        ? "bg-white text-neutral-900 rounded-t-[5px] border-b-transparent border-t-2 border-t-[#B5945B] z-10 relative px-6 pt-3.5 pb-3.5 lg:bg-transparent lg:border-y-0 lg:border-r-0 lg:border-l-2 lg:border-[#B5945B] lg:text-neutral-900 lg:rounded-none lg:px-0 lg:pl-4 lg:py-3 lg:z-auto lg:border-t-transparent" 
                        : "bg-[#F8F7F4] text-neutral-400 rounded-t-[5px] mt-[4px] px-5 pt-2.5 pb-2.5 hover:bg-[#FAF6EE] hover:text-[#B5945B] lg:bg-transparent lg:border-transparent lg:text-neutral-500 lg:hover:text-neutral-900 lg:rounded-none lg:px-0 lg:pl-4 lg:py-3 lg:mt-0"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              });
            })()}
          </div>

          {/* Contenuto della scheda selezionata (Col 2 e 3) */}
          <div className="lg:col-span-2 flex flex-col justify-start bg-[#FAF8F5] border border-[#E7DEC8] rounded-[5px] p-6 sm:p-8 shadow-[0_8px_30px_rgba(0,0,0,0.02)] -mt-[1px] lg:bg-transparent lg:border-none lg:rounded-none lg:p-0 lg:shadow-none lg:mt-0 lg:px-6">
            <h3 className="text-xs font-bold tracking-[0.2em] text-[#8B7355] mb-6 uppercase lg:block hidden">
              {activeTab === "descrizione" ? text.description :
               activeTab === "caratteristiche" ? text.features :
               activeTab === "abbinamenti" ? text.pairings :
               activeTab === "ingredienti" ? text.ingredients :
               activeTab === "valori nutrizionali" ? text.nutrition :
               activeTab === "specifiche" ? (currentProduct.specsTitle || detailText.specifications) :
               activeTab}
            </h3>

            <div className="animate-in fade-in duration-300">
              {currentTabContent}
            </div>
          </div>
        </div>

        {/* Filosofia Card con Immagine Uliveto (Col 4) - Stretches dynamically to match content height */}
        <div className="flex lg:col-span-1 w-full">
          <div className="relative overflow-hidden rounded-[5px] flex flex-col justify-between p-6 text-white h-[380px] w-full shadow-sm z-0">
            {/* Sfondo uliveto */}
            <Image
              src="/products/del_pasqua_olive_grove.png"
              alt="Uliveto Del Pasqua"
              fill
              className="object-cover -z-20 rounded-[5px]"
              sizes="(max-width: 768px) 100vw, 25vw"
            />
            {/* Gradiente nero */}
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent -z-10 rounded-[5px]" />

            <span className="text-[9px] font-bold tracking-[0.25em] text-[#E0D8C8]">
              {text.philosophylabel}
            </span>

            <div className="mt-auto">
              <h4 className="font-serif text-xl font-light leading-tight mb-5">
                {text.philosophyTitle}
              </h4>

              <Link 
                href={`/${locale}/produzione`}
                className="inline-flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-white hover:text-[#E0D8C8] group transition-colors uppercase"
              >
                <span>{text.philosophyLink}</span>
                <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-1" />
              </Link>
            </div>
          </div>
        </div>

      </div>

      {/* SEZIONE RACCOMANDATI */}
      <div className="border-t border-neutral-200 pt-16 mt-6">
        <h2 className="text-center font-serif text-2xl lg:text-3xl font-light text-neutral-900 tracking-tight mb-8">
          {text.relatedTitle}
        </h2>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {recommendations.map(item => <CommerceCard key={item.id} productId={item.id} source="related" />)}
          </div>
      </div>

      {/* SEZIONE FAQ (DOMANDE FREQUENTI) - IMPORTANT FOR SEO */}
      {currentFaqs.length > 0 && (
        <div className="border-t border-neutral-200 pt-16 mt-16 pb-8">
          <h2 className="text-center font-serif text-2xl lg:text-3xl font-light text-neutral-900 tracking-tight mb-10">
            {text.faqTitle}
          </h2>

          <div className="mx-auto max-w-3xl space-y-4">
            {currentFaqs.map((faq: { q: string; a: string }, idx: number) => {
              const isOpen = openFaqIndex === idx;

              return (
                <div 
                  key={idx} 
                  className="border border-neutral-200 bg-white rounded-[5px] overflow-hidden transition-all shadow-none"
                >
                  <button
                    onClick={() => toggleFaq(idx)}
                    className="w-full flex items-center justify-between p-5 text-left font-serif text-[15px] font-semibold text-neutral-800 hover:bg-neutral-50/50 transition-colors cursor-pointer"
                  >
                    <span>{faq.q}</span>
                    <ChevronDown 
                      className={`h-4 w-4 text-[#3D5A3D] shrink-0 transition-transform duration-300 ${
                        isOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  {isOpen && (
                    <div className="p-5 pt-0 border-t border-neutral-100 text-sm leading-relaxed text-neutral-600 font-light bg-neutral-50/20 animate-in fade-in slide-in-from-top-1 duration-200">
                      {faq.a.replace("{threshold}", italyShippingThreshold).replace("{fee}", italyShippingFee)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* LIGHTBOX POPUP DI GALLERIA */}
      {isLightboxOpen && (
        <div 
          className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center animate-in fade-in duration-300"
          onClick={() => setIsLightboxOpen(false)}
        >
          {/* Bottone Chiudi */}
          <button 
            onClick={() => setIsLightboxOpen(false)}
            className="absolute top-6 right-6 text-white/70 hover:text-white p-2 rounded-[5px] bg-white/5 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="h-6 w-6" />
          </button>

          {/* Bottone Precedente */}
          <button 
            onClick={(e) => { e.stopPropagation(); prevLightboxImage(); }}
            className="absolute left-6 text-white/70 hover:text-white p-3 rounded-[5px] bg-white/5 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>

          {/* Immagine Attiva */}
          <div 
            className="relative w-[90vw] h-[75dvh] md:w-[70vw] md:h-[80dvh]"
            onClick={(e) => e.stopPropagation()}
          >
            <Image
              src={galleryImages[lightboxIndex]}
              alt={`Galleria ${lightboxIndex + 1}`}
              fill
              className="object-contain"
              sizes="90vw"
            />
          </div>

          {/* Bottone Successiva */}
          <button 
            onClick={(e) => { e.stopPropagation(); nextLightboxImage(); }}
            className="absolute right-6 text-white/70 hover:text-white p-3 rounded-[5px] bg-white/5 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <ChevronRight className="h-6 w-6" />
          </button>

          {/* Contatore in basso */}
          <div className="absolute bottom-6 text-white/60 text-xs font-semibold uppercase tracking-widest">
            {lightboxIndex + 1} / {galleryImages.length}
          </div>
        </div>
      )}
    </>
  );
}
