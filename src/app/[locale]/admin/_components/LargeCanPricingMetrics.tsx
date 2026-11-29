import type { summarizeLargeCanPricing } from "@/lib/server/largeCanPricingMetrics";
import InfoTooltip from "./InfoTooltip";

const dateFmt = new Intl.DateTimeFormat("it-IT", { dateStyle: "long", timeZone: "Europe/Rome" });
const shortDate = new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Rome" });
const rateFmt = new Intl.NumberFormat("it-IT", { style: "percent", maximumFractionDigits: 1 });
const eurFmt = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const phases = { before: "Prima", after: "Dopo" };

export default function LargeCanPricingMetrics({
  report,
}: {
  report: ReturnType<typeof summarizeLargeCanPricing>;
}) {
  const afterPeriod = report.periods.find((p) => p.phase === "after");

  return (
    <section
      id="sconti-latte-grandi"
      aria-labelledby="titolo-sconti-latte-grandi"
      className="scroll-mt-4 rounded-2xl border border-neutral-200 bg-white p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="titolo-sconti-latte-grandi" className="flex items-center gap-1 text-sm font-bold">
          Sconti latte grandi (3 L e 5 L)
          <InfoTooltip
            label="Sconti latte grandi (3 L e 5 L)"
            description={`Confronta l’andamento delle latte da 3 L e 5 L prima e dopo l’introduzione dei prezzi scontati dal ${dateFmt.format(new Date(report.introductionDate))} (ora italiana). Misura quante sessioni che selezionano 3 L o 5 L aggiungono al carrello, la quota sul totale delle latte e gli ordini pagati.`}
          />
        </h3>
        {report.changeSelectionToCartPercentagePoints !== null && (
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums ${
              report.changeSelectionToCartPercentagePoints >= 0
                ? "bg-emerald-50 text-emerald-800"
                : "bg-amber-50 text-amber-800"
            }`}
          >
            {report.changeSelectionToCartPercentagePoints >= 0 ? "+" : ""}
            {report.changeSelectionToCartPercentagePoints.toFixed(1)} pp selezione → carrello
          </span>
        )}
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-xs tabular-nums">
          <caption className="sr-only">
            Confronto prima e dopo l’introduzione degli sconti sulle latte da 3 L e 5 L
          </caption>
          <thead className="text-right text-neutral-600">
            <tr>
              <th scope="col" className="py-1 text-left font-medium">Periodo</th>
              <th scope="col" className="px-1.5 font-medium">Selezioni 3L/5L</th>
              <th scope="col" className="px-1.5 font-medium">Al carrello</th>
              <th scope="col" className="px-1.5 font-medium">Conv. sel.</th>
              <th scope="col" className="px-1.5 font-medium">Quota su latte</th>
              <th scope="col" className="px-1.5 font-medium">Latte pagate</th>
              <th scope="col" className="px-1.5 font-medium">Incasso 3L/5L</th>
              <th scope="col" className="pl-1.5 font-medium">Sconto concesso</th>
            </tr>
          </thead>
          <tbody>
            {report.periods.map((row) => (
              <tr key={row.phase} className="border-t border-neutral-100 text-right">
                <th scope="row" className="py-1.5 text-left font-semibold">
                  {phases[row.phase]}
                  <span className="block text-[11px] font-normal text-neutral-500">
                    {shortDate.formatRange(new Date(row.startDate), new Date(row.endDate))}
                  </span>
                </th>
                <td className="px-1.5">{row.selectionSessions}</td>
                <td className="px-1.5">{row.addToCartSessions}</td>
                <td className="px-1.5 font-semibold">
                  {row.selectionToCartRate === null ? "—" : rateFmt.format(row.selectionToCartRate)}
                </td>
                <td className="px-1.5">
                  {row.largeCanShareOfCans === null
                    ? "—"
                    : `${rateFmt.format(row.largeCanShareOfCans)} (${row.largeCanAddedUnits}/${row.allCanAddedUnits})`}
                </td>
                <td className="px-1.5">
                  {row.paidLargeCanUnits} ({row.paidLargeCanLiters} L)
                </td>
                <td className="px-1.5 font-semibold">{eurFmt.format(row.paidLargeCanRevenueCents / 100)}</td>
                <td className="pl-1.5 text-neutral-600">
                  {row.phase === "after" ? eurFmt.format(row.estimatedVolumeDiscountCents / 100) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {afterPeriod && (
        <details className="mt-3 border-t border-neutral-100 pt-2 text-xs">
          <summary className="cursor-pointer font-semibold text-neutral-800">
            Dettaglio varianti scontate nel periodo Dopo ({report.variantsAfter.length})
          </summary>
          <p className="mt-2 text-neutral-600">
            Aggiunte con selezione esplicita {afterPeriod.additionsByMethod.explicit} · variante preimpostata {afterPeriod.additionsByMethod.default} ·
            aggiunta diretta {afterPeriod.additionsByMethod.direct} · percorso sconosciuto {afterPeriod.additionsByMethod.unknown}
          </p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead className="text-right text-neutral-500">
                <tr>
                  <th scope="col" className="py-1 text-left font-medium">Formato</th>
                  <th scope="col" className="px-1.5 font-medium">Prezzo</th>
                  <th scope="col" className="px-1.5 font-medium">Selezioni</th>
                  <th scope="col" className="px-1.5 font-medium">Aggiunte</th>
                  <th scope="col" className="px-1.5 font-medium">Pagate</th>
                  <th scope="col" className="pl-1.5 font-medium">Sconto concesso</th>
                </tr>
              </thead>
              <tbody>
                {report.variantsAfter.map((v) => (
                  <tr key={`${v.productKey}:${v.variantKey}`} className="border-t border-neutral-100 text-right">
                    <th scope="row" className="py-1 text-left font-medium text-neutral-800">{v.label}</th>
                    <td className="px-1.5">
                      {eurFmt.format(v.priceCents / 100)}{" "}
                      <span className="text-neutral-400 line-through">{eurFmt.format(v.compareAtPriceCents / 100)}</span>
                    </td>
                    <td className="px-1.5">{v.selectionSessions}</td>
                    <td className="px-1.5">{v.addedUnits}</td>
                    <td className="px-1.5">{v.paidUnits}</td>
                    <td className="pl-1.5">{eurFmt.format(v.estimatedDiscountCents / 100)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}
