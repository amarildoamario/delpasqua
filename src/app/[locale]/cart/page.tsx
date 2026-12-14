import { setRequestLocale, getTranslations } from 'next-intl/server';
import { pageMetadata } from "@/lib/seo";
import CartPageClient from "./CartPageClient";
import { cartStatusTemplates, countries } from "./cartData";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);

  const t = await getTranslations({ locale, namespace: "Cart.page" });
  return pageMetadata({
    title: t("title"),
    description: t("title") + " · Frantoio Del Pasqua",
    path: locale === "it" ? "/carrello/" : "/cart/",
    locale,
    index: false,
    hreflang: false,
  });
}

async function CartPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const statusTemplates = cartStatusTemplates[locale as keyof typeof cartStatusTemplates] ?? cartStatusTemplates.en;
  const region = new Intl.DisplayNames([locale === "us" ? "en-US" : locale], { type: "region" });
  const countryList = countries.map(code => ({ code, name: region.of(code) ?? code }));

  return (
    <CartPageClient 
      statusTemplates={statusTemplates}
      countryList={countryList}
    />
  );
}


// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default async function CartPageWrapper(props: any) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  return <CartPage {...props} />;
}
