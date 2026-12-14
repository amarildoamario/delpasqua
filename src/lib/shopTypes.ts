// src/lib/shopTypes.ts

export type ProductVariant = {
  id: string;
  label: string;
  priceCents: number;
  compareAtPriceCents?: number;

  // ✅ aggiunti (sono presenti nel products.json)
  cartAliases?: Array<{ productId: string; variantId: string }>;
  sku?: string;
  imageSrc?: string;
  imageAlt?: string;
  specs?: Record<string, string>;
  stock?: number;
  title?: string;
};

export type Product = {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  badge?: string;
  imageSrc: string;
  imageAlt: string;
  description?: string;
  specs?: Record<string, string>;
  variants: ProductVariant[];
  excludeFromSeo?: boolean;
  isPublished?: boolean;
  isPurchasable?: boolean;
  isTestProduct?: boolean;
  freeShipping?: boolean;
  homeVariantId?: string;
};

export type CartLine = {
  productId: string;
  variantId: string;
  qty: number;
};

export type CustomerInfo = {
  fullName: string;
  email: string;
  address: string;
  city: string;
  zip: string;
};
