"use client";

import Script from "next/script";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { browserAnalyticsExcluded } from "@/lib/analytics/exclusion";

const GA4_ID = process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID?.trim() || "";
const GOOGLE_ADS_ID = process.env.NEXT_PUBLIC_GOOGLE_ADS_ID?.trim() || "";
const META_PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID?.trim() || "";

const SAFE_GOOGLE_ID_RE = /^(?:G|AW|GT)-[A-Z0-9-]+$/i;
const SAFE_META_ID_RE = /^[0-9]{6,25}$/;

export default function AdPlatforms() {
  const pathname = usePathname();
  const ga4Id = SAFE_GOOGLE_ID_RE.test(GA4_ID) ? GA4_ID : "";
  const googleAdsId = SAFE_GOOGLE_ID_RE.test(GOOGLE_ADS_ID) ? GOOGLE_ADS_ID : "";
  const metaPixelId = SAFE_META_ID_RE.test(META_PIXEL_ID) ? META_PIXEL_ID : "";
  const primaryGoogleTagId = ga4Id || googleAdsId;

  useEffect(() => {
    if (!primaryGoogleTagId && !metaPixelId) return;
    if (browserAnalyticsExcluded()) return;
    if (/(?:^|;\s*)internal=1(?:;|$)/.test(document.cookie)) return;
    if (/(?:^|;\s*)analytics_consent=0(?:;|$)/.test(document.cookie)) return;

    if (ga4Id && typeof window.gtag === "function") {
      window.gtag("config", ga4Id, { page_path: pathname });
    }
    if (metaPixelId && typeof window.fbq === "function") {
      window.fbq("track", "PageView");
    }
  }, [pathname, primaryGoogleTagId, ga4Id, metaPixelId]);

  if (!primaryGoogleTagId && !metaPixelId) return null;

  return (
    <>
      {primaryGoogleTagId ? (
        <>
          <Script
            src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(primaryGoogleTagId)}`}
            strategy="afterInteractive"
          />
          <Script id="google-ads-ga4-init" strategy="afterInteractive">
            {`
              window.dataLayer = window.dataLayer || [];
              function gtag(){dataLayer.push(arguments);}
              window.gtag = gtag;
              var internalTraffic = /(?:^|;\\s*)(?:internal=1|analytics_excluded=1|analytics_consent=0)(?:;|$)/.test(document.cookie);
              if (!internalTraffic) {
                gtag('js', new Date());
                ${ga4Id ? `gtag('config', '${ga4Id}', { send_page_view: false });` : ""}
                ${googleAdsId ? `gtag('config', '${googleAdsId}');` : ""}
              }
            `}
          </Script>
        </>
      ) : null}

      {metaPixelId ? (
        <Script id="meta-pixel-init" strategy="afterInteractive">
          {`
            var internalMeta = /(?:^|;\\s*)(?:internal=1|analytics_excluded=1|analytics_consent=0)(?:;|$)/.test(document.cookie);
            if (!internalMeta) {
              !function(f,b,e,v,n,t,s)
              {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
              n.callMethod.apply(n,arguments):n.queue.push(arguments)};
              if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
              n.queue=[];t=b.createElement(e);t.async=!0;
              t.src=v;s=b.getElementsByTagName(e)[0];
              s.parentNode.insertBefore(t,s)}(window, document,'script',
              'https://connect.facebook.net/en_US/fbevents.js');
              fbq('init', '${metaPixelId}');
            }
          `}
        </Script>
      ) : null}
    </>
  );
}
