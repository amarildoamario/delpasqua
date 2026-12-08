"use client";

import React, { useMemo, useState } from "react";
import { buildCampaignUrl } from "@/lib/analytics/campaign";
import type { CampaignMetricsSummary } from "@/lib/server/campaignMetrics";
import InfoTooltip from "./InfoTooltip";
import Kpi from "./Kpi";

const SPEND_STORAGE_KEY = "delpasqua_admin_campaign_spend_v1";

const DESTINATIONS = [
  { label: "Shop (Catalogo completo)", path: "/shop/" },
  { label: "Homepage", path: "/" },
  { label: "Olio 5 Litri (Latte)", path: "/olio-5-litri/" },
  { label: "Olio EVO", path: "/shop/evo/" },
  { label: "Fruttato Medio", path: "/shop/fruttato-medio/" },
  { label: "Fruttato Intenso", path: "/shop/fruttato-intenso/" },
  { label: "Olio Biologico", path: "/olio-biologico/" },
  { label: "Olio Toscano IGP", path: "/olio-toscano/" },
  { label: "Nuovo Raccolto", path: "/nuovo-raccolto/" },
  { label: "Degustazioni in Frantoio", path: "/degustazioni/" },
  { label: "Percorso personalizzato…", path: "__custom__" },
] as const;

const PLATFORM_PRESETS = [
  { id: "instagram_ads", label: "Instagram Ads (Meta)", source: "instagram", medium: "paid_social" },
  { id: "facebook_ads", label: "Facebook Ads (Meta)", source: "facebook", medium: "paid_social" },
  { id: "meta_ads", label: "Meta Ads (FB + IG)", source: "meta", medium: "paid_social" },
  { id: "google_ads", label: "Google Ads (Search / Shopping)", source: "google", medium: "cpc" },
  { id: "tiktok_ads", label: "TikTok Ads", source: "tiktok", medium: "paid_social" },
  { id: "newsletter", label: "Newsletter / Email", source: "newsletter", medium: "email" },
  { id: "qr", label: "QR / Volantino / Bottiglia", source: "qr", medium: "offline" },
] as const;

const eurFormatter = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" });
const intFormatter = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 0 });
const pctFormatter = new Intl.NumberFormat("it-IT", { style: "percent", maximumFractionDigits: 1 });

function formatEur(cents: number | null | undefined) {
  if (cents === null || cents === undefined) return "—";
  return eurFormatter.format(cents / 100);
}

function formatPct(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return pctFormatter.format(value);
}

function readStoredSpend(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(SPEND_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const safe: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") safe[k] = v;
    }
    return safe;
  } catch {
    return {};
  }
}

function parseSpendEur(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export default function CampaignMetricsSection({
  report,
}: {
  report: CampaignMetricsSummary;
}) {
  const [spendByKey, setSpendByKey] = useState<Record<string, string>>(() => readStoredSpend());
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  // UTM Builder state
  const [destination, setDestination] = useState<string>("/shop/");
  const [customPath, setCustomPath] = useState<string>("/shop/");
  const [platformId, setPlatformId] = useState<string>("instagram_ads");
  const [campaignName, setCampaignName] = useState<string>("campagna-olio-evo");
  const [creativeName, setCreativeName] = useState<string>("");
  const [copied, setCopied] = useState(false);

  const selectedPreset = useMemo(
    () => PLATFORM_PRESETS.find((p) => p.id === platformId) ?? PLATFORM_PRESETS[0],
    [platformId],
  );

  const generatedUrl = useMemo(() => {
    const path = destination === "__custom__" ? customPath || "/" : destination;
    if (!campaignName.trim()) return "";
    try {
      return buildCampaignUrl({
        baseUrl: "https://delpasqua.com",
        path,
        utmSource: selectedPreset.source,
        utmMedium: selectedPreset.medium,
        utmCampaign: campaignName,
        utmContent: creativeName || undefined,
      });
    } catch {
      return "";
    }
  }, [destination, customPath, selectedPreset, campaignName, creativeName]);

  const handleSpendChange = (key: string, value: string) => {
    const next = { ...spendByKey, [key]: value };
    setSpendByKey(next);
    try {
      window.localStorage.setItem(SPEND_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors in restricted browsers.
    }
  };

  const handleCopy = async () => {
    if (!generatedUrl) return;
    try {
      await navigator.clipboard.writeText(generatedUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const { totals, shareOfPeriod, campaigns, trackingReadiness, attributionWindowDays } = report;

  return (
    <section
      id="campagne-ads"
      aria-labelledby="campagne-ads-title"
      className="scroll-mt-6 rounded-2xl border border-neutral-200 bg-white p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="campagne-ads-title" className="flex items-center gap-1 text-sm font-extrabold text-neutral-900 sm:text-base">
            Campagne ADS e Link UTM
            <InfoTooltip
              label="Campagne ADS e Link UTM"
              description={`Traccia tutte le visite arrivate da link con parametri UTM (utm_source, utm_medium, utm_campaign, utm_content) o auto-tagging Google Ads (gclid). Gli ordini pagati nel periodo sono attribuiti sia quando avvengono nella stessa sessione (diretti) sia quando il cliente torna e acquista fino a ${attributionWindowDays} giorni dopo il clic sull'annuncio (post-clic, visibili anche dopo la fine della campagna).`}
            />
          </h2>
          <p className="mt-0.5 text-xs text-neutral-600">
            Misura visite, carrelli, ordini e fatturato reale di ogni campagna — inclusi gli acquisti completati fino a{" "}
            <strong>{attributionWindowDays} giorni dopo</strong> il clic sull&apos;annuncio.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
          <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-800 ring-1 ring-emerald-200">
            UTM &amp; Click ID interni: Attivi
          </span>
          <span
            className={`rounded-full px-2.5 py-1 ring-1 ${
              trackingReadiness.googleAdsPurchaseConfigured || trackingReadiness.ga4Configured
                ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
                : "bg-neutral-100 text-neutral-600 ring-neutral-200"
            }`}
          >
            Google Ads / GA4: {trackingReadiness.googleAdsPurchaseConfigured ? "Attivo" : trackingReadiness.ga4Configured ? "Solo GA4" : "Pronto (manca ID)"}
          </span>
          <span
            className={`rounded-full px-2.5 py-1 ring-1 ${
              trackingReadiness.metaPixelConfigured
                ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
                : "bg-neutral-100 text-neutral-600 ring-neutral-200"
            }`}
          >
            Meta Pixel: {trackingReadiness.metaPixelConfigured ? "Attivo" : "Pronto (manca ID)"}
          </span>
        </div>
      </div>

      {/* KPI riepilogo campagne */}
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Kpi
          title="Sessioni campagne"
          value={intFormatter.format(totals.sessions)}
          subtitle={
            shareOfPeriod.campaignSessionShare !== null
              ? `${formatPct(shareOfPeriod.campaignSessionShare)} delle visite (${intFormatter.format(totals.paidSessions)} ADS)`
              : "Nessuna visita nel periodo"
          }
        />
        <Kpi
          title="Schede prodotto"
          value={intFormatter.format(totals.productViewSessions)}
          subtitle={
            totals.sessions > 0
              ? `${formatPct(totals.productViewSessions / totals.sessions)} delle sessioni`
              : "—"
          }
        />
        <Kpi
          title="Add-to-Cart"
          value={intFormatter.format(totals.addToCartSessions)}
          subtitle={totals.addToCartRate !== null ? `Tasso: ${formatPct(totals.addToCartRate)}` : "—"}
        />
        <Kpi
          title="Checkout avviati"
          value={intFormatter.format(totals.checkoutSessions)}
          subtitle={
            totals.contactSessions > 0
              ? `+ ${intFormatter.format(totals.contactSessions)} clic contatti`
              : "Sessioni verso cassa"
          }
        />
        <Kpi
          title="Ordini da campagne"
          value={intFormatter.format(totals.orders)}
          subtitle={
            totals.orders > 0
              ? `${totals.directOrders} diretti · ${totals.delayedOrders} post-clic 30gg`
              : shareOfPeriod.totalPaidOrders > 0
                ? `Su ${shareOfPeriod.totalPaidOrders} ordini totali`
                : "Nessun ordine nel periodo"
          }
        />
        <Kpi
          title="Fatturato campagne"
          value={formatEur(totals.grossRevenueCents)}
          subtitle={
            shareOfPeriod.campaignRevenueShare !== null && totals.grossRevenueCents > 0
              ? `${formatPct(shareOfPeriod.campaignRevenueShare)} del fatturato · AOV ${formatEur(totals.aovCents)}`
              : totals.conversionRate !== null
                ? `Conv: ${formatPct(totals.conversionRate)}`
                : "—"
          }
        />
      </div>

      {/* Tabella rendimento campagne */}
      <div className="mt-4">
        {campaigns.length > 0 ? (
          <div className="overflow-x-auto rounded-xl border border-neutral-200">
            <table className="w-full border-collapse text-left text-xs tabular-nums">
              <thead className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-bold uppercase tracking-wide text-neutral-600">
                <tr>
                  <th scope="col" className="px-3 py-2">Campagna</th>
                  <th scope="col" className="px-2.5 py-2 text-right">Sessioni</th>
                  <th scope="col" className="px-2.5 py-2 text-right">Carrelli</th>
                  <th scope="col" className="px-2.5 py-2 text-right">Checkout</th>
                  <th scope="col" className="px-2.5 py-2 text-right">Ordini</th>
                  <th scope="col" className="px-2.5 py-2 text-right">Fatturato</th>
                  <th scope="col" className="px-2.5 py-2 text-right">Conv.</th>
                  <th scope="col" className="px-2.5 py-2 text-right">Spesa ADS (€)</th>
                  <th scope="col" className="px-2.5 py-2 text-right">CPC / CPA / ROAS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {campaigns.map((row) => {
                  const spendInput = spendByKey[row.key] ?? "";
                  const spendEur = parseSpendEur(spendInput);
                  const grossEur = row.grossRevenueCents / 100;
                  const cpc = spendEur !== null && row.sessions > 0 ? spendEur / row.sessions : null;
                  const cpa = spendEur !== null && row.orders > 0 ? spendEur / row.orders : null;
                  const roas = spendEur !== null ? grossEur / spendEur : null;
                  const isExpanded = expandedKey === row.key;
                  const hasDetails = row.creatives.length > 0 || row.landingPages.length > 0;

                  return (
                    <React.Fragment key={row.key}>
                      <tr className="hover:bg-neutral-50/70">
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-neutral-900">{row.label}</span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                row.isPaid
                                  ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                                  : "bg-neutral-100 text-neutral-700"
                              }`}
                            >
                              {row.channelLabel}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-neutral-500">
                            <span>
                              {row.source} / {row.medium}
                            </span>
                            {row.avgDaysToPurchase !== null && row.orders > 0 ? (
                              <span>· decisione media {row.avgDaysToPurchase.toFixed(1)} gg</span>
                            ) : null}
                            {hasDetails ? (
                              <button
                                type="button"
                                onClick={() => setExpandedKey(isExpanded ? null : row.key)}
                                className="font-semibold text-neutral-700 underline hover:text-neutral-900"
                              >
                                {isExpanded ? "Nascondi dettagli" : `Dettagli (${row.creatives.length} creatività)`}
                              </button>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-2.5 py-2.5 text-right">
                          <div className="font-bold text-neutral-900">{intFormatter.format(row.sessions)}</div>
                          <div className="text-[10px] text-neutral-500">{intFormatter.format(row.visitors)} utenti</div>
                        </td>
                        <td className="px-2.5 py-2.5 text-right">
                          <div className="font-semibold text-neutral-900">{intFormatter.format(row.addToCartSessions)}</div>
                          <div className="text-[10px] text-neutral-500">{formatPct(row.addToCartRate)}</div>
                        </td>
                        <td className="px-2.5 py-2.5 text-right">
                          <div className="font-semibold text-neutral-900">{intFormatter.format(row.checkoutSessions)}</div>
                          <div className="text-[10px] text-neutral-500">{formatPct(row.checkoutRate)}</div>
                        </td>
                        <td className="px-2.5 py-2.5 text-right">
                          <div className="font-bold text-emerald-700">{intFormatter.format(row.orders)}</div>
                          {row.delayedOrders > 0 ? (
                            <div className="text-[10px] font-semibold text-sky-700">
                              +{row.delayedOrders} post-clic
                            </div>
                          ) : null}
                        </td>
                        <td className="px-2.5 py-2.5 text-right">
                          <div className="font-bold text-neutral-900">{formatEur(row.grossRevenueCents)}</div>
                          {row.netRevenueCents !== row.grossRevenueCents ? (
                            <div className="text-[10px] text-neutral-500">netto {formatEur(row.netRevenueCents)}</div>
                          ) : row.aovCents !== null ? (
                            <div className="text-[10px] text-neutral-500">AOV {formatEur(row.aovCents)}</div>
                          ) : null}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-semibold text-neutral-800">
                          {formatPct(row.conversionRate)}
                        </td>
                        <td className="px-2.5 py-2.5 text-right">
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Spesa ADS in euro per ${row.label}`}
                            placeholder="es. 150"
                            value={spendInput}
                            onChange={(e) => handleSpendChange(row.key, e.target.value)}
                            className="w-20 rounded-lg border border-neutral-300 bg-white px-2 py-1 text-right text-xs font-semibold text-neutral-900 focus:border-neutral-900 focus:outline-none"
                          />
                        </td>
                        <td className="px-2.5 py-2.5 text-right">
                          {spendEur !== null ? (
                            <div className="space-y-0.5 text-[11px]">
                              <div>
                                <span className="text-neutral-500">ROAS </span>
                                <strong
                                  className={
                                    roas !== null && roas >= 3
                                      ? "text-emerald-700"
                                      : roas !== null && roas >= 1.5
                                        ? "text-amber-700"
                                        : "text-rose-700"
                                  }
                                >
                                  {roas !== null ? `${roas.toFixed(2)}x` : "—"}
                                </strong>
                              </div>
                              <div className="text-[10px] text-neutral-600">
                                CPC {cpc !== null ? eurFormatter.format(cpc) : "—"} · CPA{" "}
                                {cpa !== null ? eurFormatter.format(cpa) : "—"}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[11px] text-neutral-400">Inserisci spesa</span>
                          )}
                        </td>
                      </tr>
                      {isExpanded && hasDetails ? (
                        <tr className="bg-neutral-50/70">
                          <td colSpan={9} className="px-4 py-3">
                            <div className="grid gap-4 md:grid-cols-2">
                              {row.creatives.length > 0 ? (
                                <div>
                                  <h4 className="text-[11px] font-bold uppercase tracking-wide text-neutral-600">
                                    Rendimento per creatività (utm_content)
                                  </h4>
                                  <table className="mt-1.5 w-full text-xs">
                                    <thead className="text-neutral-500">
                                      <tr>
                                        <th className="py-1 text-left font-medium">Annuncio</th>
                                        <th className="py-1 text-right font-medium">Sessioni</th>
                                        <th className="py-1 text-right font-medium">Carrelli</th>
                                        <th className="py-1 text-right font-medium">Ordini</th>
                                        <th className="py-1 text-right font-medium">Fatturato</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-neutral-200/70">
                                      {row.creatives.map((c) => (
                                        <tr key={c.content}>
                                          <td className="py-1 font-medium text-neutral-800">{c.content}</td>
                                          <td className="py-1 text-right">{intFormatter.format(c.sessions)}</td>
                                          <td className="py-1 text-right">{intFormatter.format(c.addToCartSessions)}</td>
                                          <td className="py-1 text-right font-semibold text-emerald-700">{intFormatter.format(c.orders)}</td>
                                          <td className="py-1 text-right font-semibold">{formatEur(c.grossRevenueCents)}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              ) : null}
                              {row.landingPages.length > 0 ? (
                                <div>
                                  <h4 className="text-[11px] font-bold uppercase tracking-wide text-neutral-600">
                                    Pagine di atterraggio
                                  </h4>
                                  <table className="mt-1.5 w-full text-xs">
                                    <thead className="text-neutral-500">
                                      <tr>
                                        <th className="py-1 text-left font-medium">Percorso</th>
                                        <th className="py-1 text-right font-medium">Sessioni</th>
                                        <th className="py-1 text-right font-medium">Ordini</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-neutral-200/70">
                                      {row.landingPages.map((l) => (
                                        <tr key={l.path}>
                                          <td className="py-1 font-mono text-[11px] text-neutral-800">{l.path}</td>
                                          <td className="py-1 text-right">{intFormatter.format(l.sessions)}</td>
                                          <td className="py-1 text-right font-semibold text-emerald-700">{intFormatter.format(l.orders)}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-neutral-300 bg-neutral-50/70 p-4 text-xs text-neutral-700">
            <p className="font-semibold text-neutral-900">Nessuna visita da campagne UTM o ADS nel periodo selezionato.</p>
            <p className="mt-1 text-neutral-600">
              Crea il link della tua campagna con il generatore qui sotto (oppure attiva l&apos;auto-tagging su Google Ads): vedrai automaticamente visite, aggiunte al carrello, ordini, fatturato e ROAS sia durante la campagna sia nei 30 giorni successivi.
            </p>
          </div>
        )}
      </div>

      {/* Generatore Link Campagna (UTM Builder) */}
      <details open={campaigns.length === 0} className="mt-4 rounded-xl border border-neutral-200 bg-neutral-50/60 p-3 sm:p-4">
        <summary className="cursor-pointer text-xs font-bold text-neutral-900 sm:text-sm">
          Generatore link tracciato per ADS (Google, Instagram, Facebook, Newsletter)
        </summary>
        <p className="mt-1 text-xs text-neutral-600">
          Usa sempre un link generato qui come URL di destinazione nei tuoi annunci: in questo modo ogni clic e ogni acquisto (anche giorni dopo) verrà associato alla campagna giusta.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-xs">
            <span className="font-semibold text-neutral-700">Pagina di destinazione</span>
            <select
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900"
            >
              {DESTINATIONS.map((d) => (
                <option key={d.path} value={d.path}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          {destination === "__custom__" ? (
            <label className="block text-xs">
              <span className="font-semibold text-neutral-700">Percorso personalizzato</span>
              <input
                type="text"
                value={customPath}
                onChange={(e) => setCustomPath(e.target.value)}
                placeholder="/shop/evo/"
                className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900"
              />
            </label>
          ) : null}
          <label className="block text-xs">
            <span className="font-semibold text-neutral-700">Piattaforma</span>
            <select
              value={platformId}
              onChange={(e) => setPlatformId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900"
            >
              {PLATFORM_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs">
            <span className="font-semibold text-neutral-700">Nome campagna (utm_campaign)</span>
            <input
              type="text"
              value={campaignName}
              onChange={(e) => setCampaignName(e.target.value)}
              placeholder="es. natale-latte-5l"
              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900"
            />
          </label>
          <label className="block text-xs">
            <span className="font-semibold text-neutral-700">Creatività / Annuncio (opzionale)</span>
            <input
              type="text"
              value={creativeName}
              onChange={(e) => setCreativeName(e.target.value)}
              placeholder="es. video-frantoio-1"
              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900"
            />
          </label>
        </div>

        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <code className="block min-w-0 flex-1 overflow-x-auto rounded-lg border border-neutral-200 bg-white px-3 py-2 text-[11px] text-neutral-800">
            {generatedUrl || "Inserisci un nome campagna per generare il link"}
          </code>
          <button
            type="button"
            disabled={!generatedUrl}
            onClick={() => void handleCopy()}
            className="shrink-0 rounded-lg bg-neutral-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-neutral-800 disabled:opacity-40"
          >
            {copied ? "Link copiato!" : "Copia link"}
          </button>
        </div>
      </details>
    </section>
  );
}
