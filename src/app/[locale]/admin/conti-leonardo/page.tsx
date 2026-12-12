"use client";

import { useEffect, useMemo, useState } from "react";
import PageHeader from "@/app/[locale]/admin/_components/PageHeader";
import {
  ArrowRight,
  Calculator,
  Calendar,
  CheckCircle,
  Coins,
  FileText,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  Upload,
} from "lucide-react";
import { adminFetch } from "@/lib/client/adminFetch";
import {
  applyManualOverrideChange,
  clearManualOverrideField,
  computeMonthLeonardoShareCents,
  type ContiLeonardoEditableField as EditableField,
  type ContiLeonardoMonthData as MonthData,
  type ContiLeonardoOverrideData as OverrideData,
  type StripeBankMovement,
} from "@/lib/contiLeonardo";

declare global {
  interface Window {
    pdfjsLib: {
      GlobalWorkerOptions: { workerSrc: string };
      getDocument: (options: { data: Uint8Array }) => {
        promise: Promise<{
          numPages: number;
          getPage: (page: number) => Promise<{
            getTextContent: () => Promise<{ items: Array<{ str: string }> }>;
          }>;
        }>;
      };
    };
  }
}

type ParsedGlsInvoice = {
  invoiceNumber: string;
  invoiceDate: string;
  taxableCents: number;
  vatCents: number;
  totalCents: number;
  fileName: string;
};

function euro(cents: number) {
  return new Intl.NumberFormat("it-IT", {
    style: "currency",
    currency: "EUR",
  }).format(cents / 100);
}

function centsToInputValue(cents: number, allowEmpty = false) {
  if (allowEmpty && cents === 0) return "";
  return (cents / 100).toFixed(2);
}

const payoutDateFormat = new Intl.DateTimeFormat("it-IT", { dateStyle: "medium", timeZone: "Europe/Rome" });
const payoutYearFormat = new Intl.DateTimeFormat("it-IT", { year: "numeric", timeZone: "Europe/Rome" });
const payoutStatuses: Record<string, string> = {
  paid: "Pagato", pending: "In attesa", in_transit: "In transito", canceled: "Annullato", failed: "Non riuscito",
};

export default function ContiLeonardoPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [selectedYear, setSelectedYear] = useState("all");

  const [monthsData, setMonthsData] = useState<Record<string, MonthData>>({});
  const [overrides, setOverrides] = useState<Record<string, OverrideData>>({});
  const [vatRatePercent, setVatRatePercent] = useState(4);
  const [tastingVatRate, setTastingVatRate] = useState(10);
  const [unresolvedTastingPayments, setUnresolvedTastingPayments] = useState(0);
  const [stripeOfficial, setStripeOfficial] = useState(false);
  const [stripeBankMovements, setStripeBankMovements] = useState<StripeBankMovement[] | null>(null);
  const [stripeBankMovementsLive, setStripeBankMovementsLive] = useState(false);

  const [parsedGls, setParsedGls] = useState<ParsedGlsInvoice | null>(null);
  const [targetGlsMonth, setTargetGlsMonth] = useState("");
  const [uploadSuccessMsg, setUploadSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || window.pdfjsLib) return;

    const script = document.createElement("script");
    script.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
    script.async = true;
    script.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    };
    document.head.appendChild(script);
  }, []);

  const fetchData = async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const res = await adminFetch("/api/admin/conti-leonardo/", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error("Caricamento fallito");
      setMonthsData(json.monthsData || {});
      setOverrides(json.overrides || {});
      setVatRatePercent(json.vatRate ?? 4);
      setTastingVatRate(json.tastingVatRate ?? 10);
      setUnresolvedTastingPayments(json.unresolvedTastingPayments ?? 0);
      setStripeOfficial(json.stripeOfficial === true);
      setStripeBankMovements(json.stripeBankMovements ?? null);
      setStripeBankMovementsLive(json.stripeBankMovementsLive === true);
    } catch (error) {
      setLoadFailed(true);
      console.error("Errore fetch dati conti leonardo:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const saveOverrides = async (updatedOverrides: typeof overrides) => {
    setSaving(true);
    setSaveFailed(false);
    try {
      const response = await adminFetch("/api/admin/conti-leonardo/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overrides: updatedOverrides }),
      });
      if (!response.ok) throw new Error("Salvataggio fallito");
    } catch (error) {
      setSaveFailed(true);
      console.error("Errore salvataggio conti leonardo:", error);
    } finally {
      setSaving(false);
    }
  };

  const handleOverrideChange = (
    month: string,
    field: EditableField,
    valueStr: string,
    currentValueCents: number,
    autoValueCents: number
  ) => {
    const result = applyManualOverrideChange({
      overrides,
      month,
      field,
      valueStr,
      currentValueCents,
      autoValueCents,
    });
    if (!result.changed) return;

    setOverrides(result.overrides);
    void saveOverrides(result.overrides);
  };

  const handleResetField = (month: string, field: EditableField) => {
    const updatedOverrides = clearManualOverrideField(overrides, month, field);
    if (updatedOverrides === overrides) return;
    setOverrides(updatedOverrides);
    void saveOverrides(updatedOverrides);
  };

  const allMonths = useMemo(() => {
    const monthsSet = new Set<string>([
      ...Object.keys(monthsData),
      ...Object.keys(overrides),
    ]);
    return Array.from(monthsSet).sort((a, b) => b.localeCompare(a));
  }, [monthsData, overrides]);

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    allMonths.forEach((month) => years.add(month.split("-")[0]));
    stripeBankMovements?.forEach(({ createdAt }) => years.add(payoutYearFormat.format(new Date(createdAt))));
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [allMonths, stripeBankMovements]);

  const filteredMonths = useMemo(() => {
    if (selectedYear === "all") return allMonths;
    return allMonths.filter((month) => month.startsWith(selectedYear));
  }, [allMonths, selectedYear]);

  useEffect(() => {
    if (filteredMonths.length > 0 && !targetGlsMonth) {
      setTargetGlsMonth(filteredMonths[0]);
    }
  }, [filteredMonths, targetGlsMonth]);

  const financialDetails = useMemo(() => {
    return filteredMonths.map((month) => {
      const db = monthsData[month] || {
        autoGrossCents: 0,
        autoShippingCents: 0,
        autoVatCents: 0,
        autoStripeFeeCents: 0,
        orderCount: 0,
        tastingCount: 0,
        autoTastingGrossCents: 0,
        autoTastingVatCents: 0,
        leonardoShareCents: 0,
      };

      const ov = overrides[month] || {};
      const actualGrossCents = db.autoGrossCents;
      const actualShippingCents =
        ov.manualGlsCents !== undefined ? ov.manualGlsCents : db.autoShippingCents;
      const actualVatCents =
        ov.manualVatCents !== undefined ? ov.manualVatCents : db.autoVatCents;
      const manualStripeCents = stripeOfficial ? undefined : ov.manualStripeFeeCents;
      const actualStripeCents = manualStripeCents ?? db.autoStripeFeeCents;

      return {
        month,
        orderCount: db.orderCount,
        tastingCount: db.tastingCount,
        autoTastingGrossCents: db.autoTastingGrossCents,
        autoTastingVatCents: db.autoTastingVatCents,
        autoGrossCents: db.autoGrossCents,
        actualGrossCents,
        autoShippingCents: db.autoShippingCents,
        actualShippingCents,
        isShippingOverridden: ov.manualGlsCents !== undefined,
        autoVatCents: db.autoVatCents,
        actualVatCents,
        isVatOverridden: ov.manualVatCents !== undefined,
        autoStripeCents: db.autoStripeFeeCents,
        actualStripeCents,
        isStripeOverridden: manualStripeCents !== undefined,
        stripeCollectedCents: db.stripeCollectedCents ?? 0,
        stripeDebitCents: db.stripeDebitCents ?? 0,
        stripeNetCents: db.stripeNetCents ?? 0,
        testReimbursementCents: db.testReimbursementCents ?? 0,
        leonardoShareCents: computeMonthLeonardoShareCents(db),
        pdfGlsFileName: ov.pdfGlsFileName,
      };
    });
  }, [filteredMonths, monthsData, overrides, stripeOfficial]);

  const totals = useMemo(() => {
    let autoGross = 0;
    let actualGross = 0;
    let autoShipping = 0;
    let actualShipping = 0;
    let autoVat = 0;
    let actualVat = 0;
    let autoStripe = 0;
    let actualStripe = 0;
    let leonardoShare = 0;
    let testReimbursement = 0;
    let stripeCollected = 0;
    let stripeDebit = 0;
    let stripeNet = 0;
    let ordersCount = 0;
    let tastingCount = 0;
    let tastingGross = 0;
    let tastingVat = 0;

    financialDetails.forEach((detail) => {
      autoGross += detail.autoGrossCents;
      actualGross += detail.actualGrossCents;
      autoShipping += detail.autoShippingCents;
      actualShipping += detail.actualShippingCents;
      autoVat += detail.autoVatCents;
      actualVat += detail.actualVatCents;
      autoStripe += detail.autoStripeCents;
      actualStripe += detail.actualStripeCents;
      leonardoShare += detail.leonardoShareCents;
      testReimbursement += detail.testReimbursementCents;
      stripeCollected += detail.stripeCollectedCents;
      stripeDebit += detail.stripeDebitCents;
      stripeNet += detail.stripeNetCents;
      ordersCount += detail.orderCount;
      tastingCount += detail.tastingCount;
      tastingGross += detail.autoTastingGrossCents;
      tastingVat += detail.autoTastingVatCents;
    });

    return {
      autoGross,
      actualGross,
      autoShipping,
      actualShipping,
      autoVat,
      actualVat,
      autoStripe,
      actualStripe,
      leonardoShare,
      testReimbursement,
      stripeCollected,
      stripeDebit,
      stripeNet,
      ordersCount,
      tastingCount,
      tastingGross,
      tastingVat,
    };
  }, [financialDetails]);
  const filteredBankMovements = stripeBankMovements?.filter(({ createdAt }) =>
    selectedYear === "all" || payoutYearFormat.format(new Date(createdAt)) === selectedYear);

  const cleanAndParseNumber = (str: string) => {
    const clean = str.replace(/[^\d,.]/g, "").trim();
    if (clean.includes(",") && clean.includes(".")) {
      const commaIndex = clean.indexOf(",");
      const periodIndex = clean.indexOf(".");
      if (commaIndex > periodIndex) {
        return parseFloat(clean.replace(/\./g, "").replace(",", "."));
      }
      return parseFloat(clean.replace(/,/g, ""));
    }
    if (clean.includes(",")) {
      return parseFloat(clean.replace(",", "."));
    }
    return parseFloat(clean);
  };

  const parseGlsInvoiceText = (text: string, fileName: string) => {
    try {
      const numMatch = text.match(
        /(?:Fattura\s+n\.|Fattura\s+Numero|Doc\.\s+n\.|N\.\s+Fattura|Documento\s+n\.)\s*[:\-\s]*\s*([0-9\/\-_]+)/i
      );
      const invoiceNumber = numMatch ? numMatch[1].trim() : "Non trovato";

      const dateMatch = text.match(
        /(?:del|data|in\s+data|del\s+giorno)\s*[:\-\s]*\s*(\d{2}[\/\-]\d{2}[\/\-]\d{4})/i
      );
      const invoiceDate = dateMatch ? dateMatch[1].trim() : "Non trovata";

      const matches: string[] = [];
      const regexTotal =
        /(?:totale|competenze|imponibile|dovuto|da\s+pagare|netto\s+a\s+pagare)\s*[:\-\s]*\s*([0-9.\s]*,[0-9]{2})/gi;

      let match: RegExpExecArray | null;
      while ((match = regexTotal.exec(text)) !== null) {
        matches.push(match[1]);
      }

      let totalCents = 0;
      let taxableCents = 0;
      let vatCents = 0;

      if (matches.length > 0) {
        const numbers = matches
          .map((value) => cleanAndParseNumber(value))
          .filter((value) => !Number.isNaN(value) && value > 0);
        const uniqueNumbers = Array.from(new Set(numbers)).sort((a, b) => b - a);

        if (uniqueNumbers.length > 0) {
          const maxVal = uniqueNumbers[0];
          const expectedTaxable = maxVal / 1.22;
          const closestTaxable = uniqueNumbers.find(
            (value) => Math.abs(value - expectedTaxable) < 5
          );

          if (closestTaxable) {
            taxableCents = Math.round(closestTaxable * 100);
            totalCents = Math.round(maxVal * 100);
            vatCents = totalCents - taxableCents;
          } else {
            totalCents = Math.round(maxVal * 100);
            taxableCents = Math.round((maxVal / 1.22) * 100);
            vatCents = totalCents - taxableCents;
          }
        }
      }

      if (totalCents === 0) {
        const generalAmountMatch = text.match(/([\d.,]+)\s*€/i);
        if (generalAmountMatch) {
          const parsedVal = cleanAndParseNumber(generalAmountMatch[1]);
          if (!Number.isNaN(parsedVal) && parsedVal > 0) {
            totalCents = Math.round(parsedVal * 100);
            taxableCents = Math.round((parsedVal / 1.22) * 100);
            vatCents = totalCents - taxableCents;
          }
        }
      }

      setParsedGls({
        invoiceNumber,
        invoiceDate,
        taxableCents,
        vatCents,
        totalCents,
        fileName,
      });
    } catch (error) {
      console.error("Errore parsing testo GLS:", error);
      alert("Errore nel riconoscimento dei dati. Compilali a mano.");
    } finally {
      setIsParsing(false);
    }
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.type !== "application/pdf") {
      alert("Carica solo file in formato PDF.");
      return;
    }
    if (!window.pdfjsLib) {
      alert("La libreria PDF sta ancora caricando. Riprova tra qualche secondo.");
      return;
    }

    setIsParsing(true);
    const reader = new FileReader();
    reader.onload = async function onLoad() {
      try {
        const typedArray = new Uint8Array(this.result as ArrayBuffer);
        const loadingTask = window.pdfjsLib.getDocument({ data: typedArray });
        const pdf = await loadingTask.promise;

        let fullText = "";
        for (let pageIndex = 1; pageIndex <= pdf.numPages; pageIndex += 1) {
          const page = await pdf.getPage(pageIndex);
          const textContent = await page.getTextContent();
          fullText += textContent.items.map((item) => item.str).join(" ");
          fullText += "\n";
        }

        parseGlsInvoiceText(fullText, file.name);
      } catch (error) {
        console.error("Errore lettura PDF:", error);
        alert("Errore durante la lettura del PDF. Riprova con un altro file.");
        setIsParsing(false);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const applyGlsToMonth = () => {
    if (!parsedGls || !targetGlsMonth) return;

    const updatedOverrides = {
      ...overrides,
      [targetGlsMonth]: {
        ...(overrides[targetGlsMonth] || {}),
        manualGlsCents: parsedGls.totalCents,
        pdfGlsFileName: parsedGls.fileName,
        pdfGlsTotalCents: parsedGls.totalCents,
      },
    };

    setOverrides(updatedOverrides);
    saveOverrides(updatedOverrides);
    setUploadSuccessMsg(
      `Fattura GLS applicata a ${targetGlsMonth}: ${euro(parsedGls.totalCents)}`
    );
    setParsedGls(null);

    setTimeout(() => {
      setUploadSuccessMsg(null);
    }, 5000);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <PageHeader
          title="Conti Leonardo"
          subtitle="Fatturato dello shop e delle degustazioni, spedizioni, IVA, commissioni Stripe e quota Leonardo."
        />

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
          <button
            type="button"
            onClick={() => void fetchData()}
            disabled={loading || saving}
            className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 shadow-sm transition-colors hover:bg-neutral-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Aggiorna</span>
          </button>

          <div className="flex items-center gap-2 rounded-full border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-600 shadow-sm">
            {saving ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-neutral-500" />
                <span>Salvataggio...</span>
              </>
            ) : saveFailed || loadFailed || loading ? null : (
              <>
                <CheckCircle className="h-3.5 w-3.5 text-emerald-500" />
                <span>Tutti i dati sono salvati</span>
              </>
            )}
          </div>
        </div>
      </div>

      {loadFailed && (
        <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Dati di Conti Leonardo non disponibili. <button type="button" onClick={fetchData} className="underline">Riprova</button>
        </p>
      )}
      {saveFailed && (
        <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Salvataggio delle rettifiche fallito. <button type="button" onClick={() => saveOverrides(overrides)} className="underline">Riprova</button>
        </p>
      )}
      {!loading && !loadFailed && (
        <p className="text-xs text-neutral-600">
          Rimborsi ordini registrati nel periodo visualizzato {euro(filteredMonths.reduce((sum, month) => sum + (monthsData[month]?.recordedOrderRefundCents ?? 0), 0))}
        </p>
      )}
      {unresolvedTastingPayments > 0 && (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Importo Stripe da verificare per {unresolvedTastingPayments} {unresolvedTastingPayments === 1 ? "checkout degustazione" : "checkout degustazioni"}.
        </p>
      )}

      <div className="rounded-3xl border border-neutral-200 bg-white p-4 sm:p-6 shadow-sm">
        <div className="flex flex-col gap-4 sm:gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <h3 className="flex items-center gap-2 text-base font-bold text-neutral-900">
              <Upload className="h-5 w-5 text-neutral-500" />
              Caricamento Fattura GLS
            </h3>
            <p className="max-w-xl text-sm text-neutral-500">
              Carica il PDF della fattura GLS mensile. Il totale spedizioni estratto
              viene applicato come valore manuale e quindi ha priorita sui dati automatici.
            </p>
          </div>

          <label className="relative flex w-full lg:max-w-sm cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-neutral-200 bg-neutral-50 p-4 transition-colors hover:border-neutral-400 hover:bg-neutral-100">
            <input
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={handleFileChange}
              disabled={isParsing}
            />
            <div className="flex flex-col items-center gap-2 text-center">
              {isParsing ? (
                <>
                  <Loader2 className="h-6 w-6 animate-spin text-neutral-500" />
                  <span className="text-xs font-semibold text-neutral-600">
                    Analisi in corso...
                  </span>
                </>
              ) : (
                <>
                  <FileText className="h-6 w-6 text-neutral-400" />
                  <span className="text-xs font-semibold text-neutral-700">
                    Trascina o scegli un PDF
                  </span>
                </>
              )}
            </div>
          </label>
        </div>

        {uploadSuccessMsg ? (
          <div className="mt-4 flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">
            <CheckCircle className="h-5 w-5 shrink-0 text-emerald-500" />
            <span>{uploadSuccessMsg}</span>
          </div>
        ) : null}

        {parsedGls ? (
          <div className="mt-6 border-t border-neutral-100 pt-6">
            <div className="space-y-4 rounded-2xl bg-neutral-900 p-5 text-white">
              <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
                <h4 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-neutral-400">
                  <Calculator className="h-4 w-4 text-neutral-400" />
                  Fattura GLS riconosciuta
                </h4>
                <button
                  onClick={() => setParsedGls(null)}
                  className="text-xs font-bold text-neutral-400 hover:text-white"
                >
                  Annulla
                </button>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <div className="text-[10px] font-bold uppercase text-neutral-400">
                    File
                  </div>
                  <div className="mt-0.5 truncate text-sm font-semibold">
                    {parsedGls.fileName}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-neutral-400">
                    Fattura Numero
                  </div>
                  <div className="mt-0.5 text-sm font-semibold">
                    {parsedGls.invoiceNumber}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-neutral-400">
                    Data Documento
                  </div>
                  <div className="mt-0.5 text-sm font-semibold">
                    {parsedGls.invoiceDate}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-neutral-400">
                    Totale Spedizioni
                  </div>
                  <div className="mt-0.5 text-lg font-extrabold text-amber-400">
                    {euro(parsedGls.totalCents)}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-3 border-t border-neutral-800 pt-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
                  <label className="text-xs font-semibold text-neutral-400">
                    Applica questo costo al mese:
                  </label>
                  <select
                    value={targetGlsMonth}
                    onChange={(event) => setTargetGlsMonth(event.target.value)}
                    className="w-full sm:w-auto rounded-xl border border-neutral-700 bg-neutral-800 px-3 py-2 sm:py-1.5 text-sm sm:text-xs font-bold text-white"
                  >
                    {filteredMonths.map((month) => (
                      <option key={month} value={month}>
                        {month}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  onClick={applyGlsToMonth}
                  className="flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2.5 sm:py-2 text-xs font-extrabold text-neutral-900 transition-colors hover:bg-amber-400"
                >
                  <span>Applica Spesa GLS</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <div className="flex h-full flex-col rounded-3xl border border-neutral-200 bg-white p-5 shadow-sm">
          <div className="flex min-h-[20px] items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-neutral-500">
            <span>Fatturato</span>
          </div>
          <div className="mt-2.5 text-2xl font-extrabold leading-none tracking-tight text-neutral-950 tabular-nums">
            {euro(totals.actualGross)}
          </div>
          <dl className="mt-4 space-y-1.5 border-t border-neutral-100 pt-3 text-[11px]">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-neutral-500">Automatico</dt>
              <dd className="font-semibold text-neutral-700 tabular-nums">
                {euro(totals.autoGross)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-neutral-500">Ordini shop</dt>
              <dd className="font-semibold text-neutral-800 tabular-nums">
                {totals.ordersCount}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-neutral-500">Degust. e voucher</dt>
              <dd className="font-semibold text-neutral-800 tabular-nums">
                {totals.tastingCount} · {euro(totals.tastingGross)}
              </dd>
            </div>
          </dl>
        </div>

        <div className="flex h-full flex-col rounded-3xl border border-neutral-200 bg-white p-5 shadow-sm">
          <div className="flex min-h-[20px] items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-neutral-500">
            <span>Costo Spedizioni</span>
          </div>
          <div className="mt-2.5 text-2xl font-extrabold leading-none tracking-tight text-neutral-950 tabular-nums">
            {euro(totals.actualShipping)}
          </div>
          <dl className="mt-4 space-y-1.5 border-t border-neutral-100 pt-3 text-[11px]">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-neutral-500">Automatico</dt>
              <dd className="font-semibold text-neutral-700 tabular-nums">
                {euro(totals.autoShipping)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-neutral-500">Priorità</dt>
              <dd className="font-semibold text-neutral-800">
                GLS / manuale
              </dd>
            </div>
          </dl>
        </div>

        <div className="flex h-full flex-col rounded-3xl border border-neutral-200 bg-white p-5 shadow-sm">
          <div className="flex min-h-[20px] items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-neutral-500">
            <span>IVA</span>
          </div>
          <div className="mt-2.5 text-2xl font-extrabold leading-none tracking-tight text-neutral-950 tabular-nums">
            {euro(totals.actualVat)}
          </div>
          <dl className="mt-4 space-y-1.5 border-t border-neutral-100 pt-3 text-[11px]">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-neutral-500">Automatico</dt>
              <dd className="font-semibold text-neutral-700 tabular-nums">
                {euro(totals.autoVat)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-neutral-500">Aliquote</dt>
              <dd className="font-semibold text-neutral-800 tabular-nums">
                Shop {vatRatePercent}% · Deg. {tastingVatRate}%
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-neutral-500">IVA degust./voucher</dt>
              <dd className="font-semibold text-neutral-800 tabular-nums">
                {euro(totals.tastingVat)}
              </dd>
            </div>
          </dl>
        </div>

        <div className="flex h-full flex-col rounded-3xl border border-neutral-200 bg-white p-5 shadow-sm">
          <div className="flex min-h-[20px] items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-neutral-500">
            <span>Commissioni Stripe</span>
          </div>
          <div className="mt-2.5 text-2xl font-extrabold leading-none tracking-tight text-rose-700 tabular-nums">
            {euro(totals.actualStripe)}
          </div>
          <dl className="mt-4 space-y-1.5 border-t border-neutral-100 pt-3 text-[11px]">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-neutral-500">{stripeOfficial ? "Incassi Stripe lordi" : "Automatico"}</dt>
              <dd className="font-semibold text-neutral-700 tabular-nums">
                {euro(stripeOfficial ? totals.stripeCollected : totals.autoStripe)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-neutral-500">Fonte</dt>
              <dd className="font-semibold text-neutral-800">
                {stripeOfficial ? "Estratto Stripe" : "Dati registrati e stime"}
              </dd>
            </div>
            {stripeOfficial && (
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-neutral-500">Netto Stripe prima dei bonifici</dt>
                <dd className="font-semibold text-neutral-800 tabular-nums">{euro(totals.stripeNet)}</dd>
              </div>
            )}
            {stripeOfficial && totals.stripeDebit !== 0 && (
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-neutral-500">Addebiti sul saldo Stripe</dt>
                <dd className="font-semibold text-neutral-800 tabular-nums">{euro(totals.stripeDebit)}</dd>
              </div>
            )}
          </dl>
        </div>

        <div className="flex h-full flex-col rounded-3xl border border-emerald-500 bg-gradient-to-br from-emerald-600 to-teal-800 p-5 text-white shadow-lg shadow-emerald-950/20 sm:col-span-2 xl:col-span-1">
          <div className="flex min-h-[20px] items-center justify-between gap-2 text-[11px] font-black uppercase tracking-wider text-emerald-100">
            <span>Quota Leonardo</span>
            <Coins className="h-4 w-4 shrink-0 text-emerald-200" />
          </div>
          <div className="mt-2.5 text-2xl font-black leading-none tracking-tight text-white tabular-nums">
            {euro(totals.leonardoShare)}
          </div>
          <dl className="mt-4 space-y-1.5 border-t border-white/15 pt-3 text-[11px]">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-emerald-100/80">10% sugli incassi commerciali</dt>
              <dd className="font-bold text-white tabular-nums">{euro(totals.leonardoShare - totals.testReimbursement)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-emerald-100/80">Rimborso prove</dt>
              <dd className="font-bold text-white tabular-nums">{euro(totals.testReimbursement)}</dd>
            </div>
          </dl>
        </div>
      </div>

      <section className="rounded-3xl border border-neutral-200 bg-white p-4 shadow-sm sm:p-6" aria-labelledby="stripe-bank-title">
        <h3 id="stripe-bank-title" className="text-base font-extrabold text-neutral-950">Bonifici e addebiti Stripe sul conto</h3>
        {filteredBankMovements?.length && !stripeBankMovementsLive ? (
          <p className="mt-2 text-xs text-neutral-600">Ultimo stato ricevuto da Stripe.</p>
        ) : null}
        {filteredBankMovements?.length ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[35rem] text-left text-xs tabular-nums">
              <thead className="text-neutral-600">
                <tr className="border-b border-neutral-200">
                  <th scope="col" className="p-2">Movimento</th>
                  <th scope="col" className="p-2">Partenza</th>
                  <th scope="col" className="p-2">Arrivo previsto</th>
                  <th scope="col" className="p-2">Stato</th>
                  <th scope="col" className="p-2 text-right">Importo Stripe</th>
                  <th scope="col" className="p-2 text-right">Netto riconciliato</th>
                </tr>
              </thead>
              <tbody>
                {filteredBankMovements.map((movement) => (
                  <tr key={movement.id} className="border-b border-neutral-100 last:border-0">
                    <td className="p-2">
                      <a className="font-semibold underline" href={`https://dashboard.stripe.com/payouts/${movement.id}`}>
                        {movement.amountCents < 0 ? "Addebito" : "Bonifico"}
                      </a>
                    </td>
                    <td className="p-2">{payoutDateFormat.format(new Date(movement.createdAt))}</td>
                    <td className="p-2">{payoutDateFormat.format(new Date(movement.arrivalDate))}</td>
                    <td className="p-2">{payoutStatuses[movement.status] ?? movement.status}</td>
                    <td className="p-2 text-right font-semibold">{euro(movement.amountCents)}</td>
                    <td className="p-2 text-right">
                      {movement.reconciledCents === null ? "—" : euro(movement.reconciledCents)}
                      {movement.reconciledCents !== null && movement.reconciledCents !== movement.amountCents && (
                        <span className="block text-amber-800">Scarto {euro(movement.amountCents - movement.reconciledCents)}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-2 text-xs text-neutral-600">
            {filteredBankMovements ? "Nessun movimento nel periodo selezionato." : "Movimenti bancari Stripe non disponibili."}
          </p>
        )}
      </section>

      <div className="rounded-3xl border border-neutral-200 bg-white p-4 sm:p-6 shadow-sm">
        <div className="mb-5 sm:mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4 border-b border-neutral-200 pb-4">
          <div className="space-y-1">
            <h3 className="text-base font-extrabold text-neutral-950">
              Registro Mensile Contabilita
            </h3>
            <p className="text-xs font-semibold text-neutral-600">
              I totali si aggiornano automaticamente da ordini, preventivi, voucher e degustazioni. Modifica un campo solo se vuoi inserire una rettifica manuale; usa &ldquo;Auto&rdquo; per tornare al calcolo automatico.
            </p>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2">
            <label className="text-xs font-bold uppercase text-neutral-700">
              Filtra per Anno:
            </label>
            <select
              value={selectedYear}
              onChange={(event) => setSelectedYear(event.target.value)}
              className="rounded-xl border border-neutral-300 bg-white px-3 py-2 text-sm sm:text-xs font-extrabold text-neutral-950 shadow-sm focus:border-neutral-950 focus:outline-none"
            >
              <option value="all">Tutti gli anni</option>
              {availableYears.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 py-20">
            <Loader2 className="h-8 w-8 animate-spin text-neutral-400" />
            <span className="text-sm font-semibold text-neutral-500">
              Caricamento in corso...
            </span>
          </div>
        ) : filteredMonths.length === 0 ? (
          <div className="py-20 text-center text-sm font-semibold text-neutral-500">
            Nessun dato registrato nel periodo selezionato.
          </div>
        ) : (
          <>
          {/* Mobile Card View (< lg) */}
          <div className="lg:hidden space-y-3">
            {financialDetails.map((detail) => (
              <div
                key={detail.month}
                className="rounded-2xl border border-neutral-200 bg-neutral-50/50 p-3.5 space-y-3"
              >
                <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-2.5">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Calendar className="h-4 w-4 shrink-0 text-neutral-700" />
                      <span className="text-base font-black text-neutral-950 tabular-nums">
                        {detail.month}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-neutral-200/80 px-2 py-0.5 text-[11px] font-bold text-neutral-800 tabular-nums">
                        {detail.orderCount} shop
                      </span>
                      {detail.tastingCount > 0 ? (
                        <span className="rounded-full bg-neutral-200/80 px-2 py-0.5 text-[11px] font-bold text-neutral-800 tabular-nums">
                          {detail.tastingCount} degust.
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">
                      Quota Leonardo
                    </div>
                    <div className="text-base font-black text-emerald-700">
                      {euro(detail.leonardoShareCents)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="block space-y-1">
                    <span className="flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wide text-neutral-700">
                      <span>Fatturato</span>
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold text-emerald-800">
                        Auto
                      </span>
                    </span>
                    <span className="block text-[10px] font-semibold text-neutral-500">
                      Da ordini e voucher
                    </span>
                    <div className="w-full rounded-xl border border-neutral-200 bg-neutral-100/80 px-2.5 py-2 text-right text-base font-black tabular-nums text-neutral-950">
                      {euro(detail.actualGrossCents)}
                    </div>
                  </div>

                  <div className="block space-y-1">
                    <span className="flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wide text-neutral-700">
                      <span>Spedizioni</span>
                      <span className="flex items-center gap-1">
                        {detail.pdfGlsFileName ? (
                          <span
                            className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold text-emerald-800"
                            title={`Caricata fattura GLS: ${detail.pdfGlsFileName}`}
                          >
                            PDF
                          </span>
                        ) : null}
                        {detail.isShippingOverridden ? (
                          <button
                            type="button"
                            onClick={() => handleResetField(detail.month, "manualGlsCents")}
                            className="inline-flex items-center gap-0.5 rounded bg-amber-200/80 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-950 hover:bg-amber-300"
                            title="Ripristina spedizioni automatiche"
                          >
                            <RotateCcw className="h-2.5 w-2.5" />
                            <span>Auto</span>
                          </button>
                        ) : null}
                      </span>
                    </span>
                    <span className="block text-[10px] font-semibold text-neutral-500 tabular-nums">
                      Auto {euro(detail.autoShippingCents)}
                    </span>
                    <input
                      key={`${detail.month}-mobile-shipping-${detail.actualShippingCents}-${detail.isShippingOverridden}`}
                      type="text"
                      inputMode="decimal"
                      aria-label={`Spedizioni ${detail.month}`}
                      placeholder="0.00"
                      defaultValue={centsToInputValue(detail.actualShippingCents, true)}
                      onBlur={(event) =>
                        handleOverrideChange(
                          detail.month,
                          "manualGlsCents",
                          event.target.value,
                          detail.actualShippingCents,
                          detail.autoShippingCents
                        )
                      }
                      className={`w-full rounded-xl border border-neutral-300 bg-white px-2.5 py-2 text-right text-base font-black tabular-nums text-black transition-colors focus:border-black focus:outline-none ${
                        detail.pdfGlsFileName
                          ? "border-emerald-500 bg-emerald-50 text-emerald-950"
                          : detail.isShippingOverridden
                            ? "border-amber-500 bg-amber-50 text-amber-950"
                            : ""
                      }`}
                    />
                  </div>

                  <div className="block space-y-1">
                    <span className="flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wide text-neutral-700">
                      <span>IVA</span>
                      {detail.isVatOverridden ? (
                        <button
                          type="button"
                          onClick={() => handleResetField(detail.month, "manualVatCents")}
                          className="inline-flex items-center gap-0.5 rounded bg-amber-200/80 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-950 hover:bg-amber-300"
                          title="Ripristina IVA automatica"
                        >
                          <RotateCcw className="h-2.5 w-2.5" />
                          <span>Auto</span>
                        </button>
                      ) : null}
                    </span>
                    <span className="block text-[10px] font-semibold text-neutral-500 tabular-nums">
                      Auto {euro(detail.autoVatCents)}
                    </span>
                    <input
                      key={`${detail.month}-mobile-vat-${detail.actualVatCents}-${detail.isVatOverridden}`}
                      type="text"
                      inputMode="decimal"
                      aria-label={`IVA ${detail.month}`}
                      defaultValue={centsToInputValue(detail.actualVatCents)}
                      onBlur={(event) =>
                        handleOverrideChange(
                          detail.month,
                          "manualVatCents",
                          event.target.value,
                          detail.actualVatCents,
                          detail.autoVatCents
                        )
                      }
                      className={`w-full rounded-xl border border-neutral-300 bg-white px-2.5 py-2 text-right text-base font-black tabular-nums text-black transition-colors focus:border-black focus:outline-none ${
                        detail.isVatOverridden
                          ? "border-amber-500 bg-amber-50 text-amber-950"
                          : ""
                      }`}
                    />
                  </div>

                  <div className="block space-y-1">
                    <span className="flex items-center justify-between text-[11px] font-extrabold uppercase tracking-wide text-neutral-700">
                      <span>Stripe</span>
                      {detail.isStripeOverridden ? (
                        <button
                          type="button"
                          onClick={() => handleResetField(detail.month, "manualStripeFeeCents")}
                          className="inline-flex items-center gap-0.5 rounded bg-amber-200/80 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-950 hover:bg-amber-300"
                          title="Ripristina commissioni Stripe automatiche"
                        >
                          <RotateCcw className="h-2.5 w-2.5" />
                          <span>Auto</span>
                        </button>
                      ) : null}
                    </span>
                    <span className="block text-[10px] font-semibold text-neutral-500 tabular-nums">
                      {stripeOfficial ? `Estratto Stripe · lordi ${euro(detail.stripeCollectedCents)}` : `Auto ${euro(detail.autoStripeCents)}`}
                    </span>
                    {detail.stripeDebitCents !== 0 && (
                      <span className="block text-[10px] text-neutral-500">Addebiti sul saldo {euro(detail.stripeDebitCents)}</span>
                    )}
                    <input
                      key={`${detail.month}-mobile-stripe-${detail.actualStripeCents}-${detail.isStripeOverridden}`}
                      type="text"
                      inputMode="decimal"
                      aria-label={`Stripe ${detail.month}`}
                      readOnly={stripeOfficial}
                      defaultValue={centsToInputValue(detail.actualStripeCents)}
                      onBlur={stripeOfficial ? undefined : (event) =>
                        handleOverrideChange(
                          detail.month,
                          "manualStripeFeeCents",
                          event.target.value,
                          detail.actualStripeCents,
                          detail.autoStripeCents
                        )
                      }
                      className={`w-full rounded-xl border border-neutral-300 bg-white px-2.5 py-2 text-right text-base font-black tabular-nums text-black transition-colors focus:border-black focus:outline-none ${
                        detail.isStripeOverridden
                          ? "border-amber-500 bg-amber-50 text-amber-950"
                          : ""
                      }`}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table View (lg+) */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full whitespace-nowrap text-left text-sm">
              <thead>
                <tr className="border-b border-neutral-200 bg-neutral-50/80 text-[11px] font-extrabold uppercase tracking-wider text-neutral-700">
                  <th className="rounded-l-xl py-3 pl-3 pr-4 text-left">Mese</th>
                  <th className="px-4 py-3 text-center">Ordini</th>
                  <th className="px-4 py-3 text-right">Fatturato</th>
                  <th className="px-4 py-3 text-right">Spedizioni</th>
                  <th className="px-4 py-3 text-right">IVA</th>
                  <th className="px-4 py-3 text-right">Stripe</th>
                  <th className="rounded-r-xl py-3 pl-4 pr-3 text-right">Quota Leonardo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 text-neutral-950">
                {financialDetails.map((detail) => (
                  <tr
                    key={detail.month}
                    className="transition-colors hover:bg-neutral-50/80"
                  >
                    <td className="py-3.5 pl-3 pr-4 align-middle">
                      <div className="flex items-center gap-2 text-sm font-black text-neutral-950 tabular-nums">
                        <Calendar className="h-4 w-4 shrink-0 text-neutral-500" />
                        <span>{detail.month}</span>
                      </div>
                    </td>

                    <td className="px-4 py-3.5 text-center align-middle">
                      <div className="inline-flex flex-col items-center justify-center gap-0.5 tabular-nums">
                        <span className="text-sm font-black leading-tight text-neutral-950">
                          {detail.orderCount}
                        </span>
                        {detail.tastingCount > 0 ? (
                          <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-bold text-neutral-600">
                            {detail.tastingCount} degust.
                          </span>
                        ) : (
                          <span className="text-[10px] font-medium text-neutral-400">
                            shop
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 text-right align-middle">
                      <div className="inline-flex flex-col items-end gap-0.5 tabular-nums">
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-emerald-800">
                          Automatico
                        </span>
                        <span className="text-sm font-black text-neutral-950">
                          {euro(detail.actualGrossCents)}
                        </span>
                      </div>
                    </td>

                    <td className="px-4 py-3.5 text-right align-middle">
                      <div className="inline-flex w-36 flex-col items-end gap-1">
                        <div className="flex w-full items-center justify-end gap-1.5 text-[10px] font-semibold text-neutral-500 tabular-nums">
                          {detail.pdfGlsFileName ? (
                            <span
                              className="shrink-0 cursor-help select-none rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-emerald-800"
                              title={`Caricata fattura GLS: ${detail.pdfGlsFileName}`}
                            >
                              PDF
                            </span>
                          ) : null}
                          {detail.isShippingOverridden ? (
                            <button
                              type="button"
                              onClick={() => handleResetField(detail.month, "manualGlsCents")}
                              className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-200/80 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-amber-950 hover:bg-amber-300"
                              title="Ripristina spedizioni automatiche"
                            >
                              <RotateCcw className="h-2.5 w-2.5" />
                              <span>Auto</span>
                            </button>
                          ) : null}
                          <span>Auto {euro(detail.autoShippingCents)}</span>
                        </div>
                        <input
                          key={`${detail.month}-shipping-${detail.actualShippingCents}-${detail.isShippingOverridden}`}
                          type="text"
                          placeholder="0.00"
                          defaultValue={centsToInputValue(
                            detail.actualShippingCents,
                            true
                          )}
                          onBlur={(event) =>
                            handleOverrideChange(
                              detail.month,
                              "manualGlsCents",
                              event.target.value,
                              detail.actualShippingCents,
                              detail.autoShippingCents
                            )
                          }
                          className={`w-full rounded-xl border border-neutral-300 bg-white px-2.5 py-1.5 text-right text-xs font-extrabold tabular-nums text-neutral-950 transition-colors focus:border-neutral-950 focus:outline-none ${
                            detail.pdfGlsFileName
                              ? "border-emerald-500 bg-emerald-50 text-emerald-950"
                              : detail.isShippingOverridden
                                ? "border-amber-500 bg-amber-50 text-amber-950"
                                : ""
                          }`}
                          title={
                            detail.isShippingOverridden
                              ? "Valore manuale inserito"
                              : "Valore automatico"
                          }
                        />
                      </div>
                    </td>

                    <td className="px-4 py-3.5 text-right align-middle">
                      <div className="inline-flex w-36 flex-col items-end gap-1">
                        <div className="flex w-full items-center justify-end gap-1.5 text-[10px] font-semibold text-neutral-500 tabular-nums">
                          {detail.isVatOverridden ? (
                            <button
                              type="button"
                              onClick={() => handleResetField(detail.month, "manualVatCents")}
                              className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-200/80 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-amber-950 hover:bg-amber-300"
                              title="Ripristina IVA automatica"
                            >
                              <RotateCcw className="h-2.5 w-2.5" />
                              <span>Auto</span>
                            </button>
                          ) : null}
                          <span>Auto {euro(detail.autoVatCents)}</span>
                        </div>
                        <input
                          key={`${detail.month}-vat-${detail.actualVatCents}-${detail.isVatOverridden}`}
                          type="text"
                          defaultValue={centsToInputValue(detail.actualVatCents)}
                          onBlur={(event) =>
                            handleOverrideChange(
                              detail.month,
                              "manualVatCents",
                              event.target.value,
                              detail.actualVatCents,
                              detail.autoVatCents
                            )
                          }
                          className={`w-full rounded-xl border border-neutral-300 bg-white px-2.5 py-1.5 text-right text-xs font-extrabold tabular-nums text-neutral-950 transition-colors focus:border-neutral-950 focus:outline-none ${
                            detail.isVatOverridden
                              ? "border-amber-500 bg-amber-50 text-amber-950"
                              : ""
                          }`}
                          title={
                            detail.isVatOverridden
                              ? "Valore manuale inserito"
                              : "Valore automatico"
                          }
                        />
                      </div>
                    </td>

                    <td className="px-4 py-3.5 text-right align-middle">
                      <div className="inline-flex w-36 flex-col items-end gap-1">
                        <div className="flex w-full items-center justify-end gap-1.5 text-[10px] font-semibold text-neutral-500 tabular-nums">
                          {detail.isStripeOverridden ? (
                            <button
                              type="button"
                              onClick={() => handleResetField(detail.month, "manualStripeFeeCents")}
                              className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-200/80 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-amber-950 hover:bg-amber-300"
                              title="Ripristina commissioni Stripe automatiche"
                            >
                              <RotateCcw className="h-2.5 w-2.5" />
                              <span>Auto</span>
                            </button>
                          ) : null}
                          <span>{stripeOfficial ? `Lordi ${euro(detail.stripeCollectedCents)}` : `Auto ${euro(detail.autoStripeCents)}`}</span>
                        </div>
                        {detail.stripeDebitCents !== 0 && (
                          <span className="text-[10px] text-neutral-500">Addebiti {euro(detail.stripeDebitCents)}</span>
                        )}
                        <input
                          key={`${detail.month}-stripe-${detail.actualStripeCents}-${detail.isStripeOverridden}`}
                          type="text"
                          aria-label={`Stripe ${detail.month}`}
                          readOnly={stripeOfficial}
                          defaultValue={centsToInputValue(detail.actualStripeCents)}
                          onBlur={stripeOfficial ? undefined : (event) =>
                            handleOverrideChange(
                              detail.month,
                              "manualStripeFeeCents",
                              event.target.value,
                              detail.actualStripeCents,
                              detail.autoStripeCents
                            )
                          }
                          className={`w-full rounded-xl border border-neutral-300 bg-white px-2.5 py-1.5 text-right text-xs font-extrabold tabular-nums text-neutral-950 transition-colors focus:border-neutral-950 focus:outline-none ${
                            detail.isStripeOverridden
                              ? "border-amber-500 bg-amber-50 text-amber-950"
                              : ""
                          }`}
                          title={
                            detail.isStripeOverridden
                              ? "Valore manuale inserito"
                              : "Valore automatico"
                          }
                        />
                      </div>
                    </td>

                    <td className="py-3.5 pl-4 pr-3 text-right align-middle">
                      <div className="inline-flex flex-col items-end gap-0.5 tabular-nums">
                        <span className="text-[10px] font-semibold text-emerald-700/75">
                          {detail.testReimbursementCents !== 0 ? `Prove ${euro(detail.testReimbursementCents)}` : "10% lordo"}
                        </span>
                        <span className="text-sm font-black text-emerald-700">
                          {euro(detail.leonardoShareCents)}
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      <div className="flex items-start gap-4 rounded-3xl border border-neutral-200 bg-neutral-100 p-5">
        <Info className="mt-0.5 h-5 w-5 shrink-0 text-neutral-600" />
        <div className="space-y-1">
          <h4 className="text-xs font-bold uppercase tracking-wide text-neutral-700">
            Logica Contabile
          </h4>
          <p className="text-xs leading-relaxed text-neutral-600">
            La quota Leonardo include il 10% degli incassi commerciali e il rimborso degli importi anticipati per le prove.
            Gli incassi e le commissioni Stripe vengono letti dall&apos;estratto conto Stripe.
            Il dettaglio dei bonifici automatici appare quando Stripe completa la riconciliazione.
          </p>
        </div>
      </div>
    </div>
  );
}
