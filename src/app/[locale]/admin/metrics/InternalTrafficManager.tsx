"use client";

import { useCallback, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ANALYTICS_EXCLUSION_STORAGE } from "@/lib/analytics/exclusion";
import { adminFetch } from "@/lib/client/adminFetch";

type Browser = {
  visitorId: string;
  label: string;
  createdAt: string;
  current: boolean;
  managed: boolean;
};

type ActivityCandidate = {
  visitorId: string;
  device: string;
  countries: string[];
  lastSeen: string;
  eventsCount: number;
  addToCartCount: number;
  checkoutCount: number;
  products: string[];
  visitedLogin: boolean;
  hasPaidOrder: boolean;
};

const endpoint = "/api/admin/internal-traffic/";
const button = "rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-50";
const primaryButton = "rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-neutral-800 disabled:opacity-50";
const input = "min-w-0 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm";

function formatRomeDateTime(iso: string) {
  return new Intl.DateTimeFormat("it-IT", {
    timeZone: "Europe/Rome",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function formatDevice(device: string) {
  if (device === "mobile") return "Mobile";
  if (device === "desktop") return "Desktop";
  if (device === "tablet") return "Tablet";
  return "Altro";
}

export default function InternalTrafficManager() {
  const router = useRouter();
  const [browsers, setBrowsers] = useState<Browser[] | null>(null);
  const [candidates, setCandidates] = useState<ActivityCandidate[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await adminFetch(endpoint, { cache: "no-store" });
      if (!response.ok) throw new Error("List unavailable");
      const json = (await response.json()) as {
        browsers?: Browser[];
        candidates?: ActivityCandidate[];
      };
      setBrowsers(json.browsers ?? []);
      setCandidates(json.candidates ?? []);
    } catch {
      setMessage("Impossibile caricare l'elenco. Riprova tra qualche secondo.");
    } finally {
      setLoading(false);
    }
  }, []);

  async function act(
    action: "register" | "revoke" | "exclude_visitor" | "exclude_admin_logins",
    data: Record<string, string> = {},
  ) {
    setBusy(true);
    setMessage("");
    try {
      const response = await adminFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...data }),
      });
      if (!response.ok) throw new Error("Action rejected");
      const result = (await response.json()) as {
        current?: boolean;
        browsers?: number;
        events?: number;
        checkouts?: number;
      };
      if (action === "register" || result.current) {
        try {
          localStorage.removeItem(ANALYTICS_EXCLUSION_STORAGE);
          sessionStorage.removeItem("analytics_queue_v2");
        } catch {
          /* The server still saved the new classification. */
        }
      }
      if (action === "revoke") {
        setMessage("Registrazione revocata. Le attività storiche restano escluse.");
      } else if (action === "exclude_admin_logins") {
        setMessage(
          `Pulizia completata: ${result.browsers ?? 0} browser admin esclusi (${result.events ?? 0} eventi e ${result.checkouts ?? 0} checkout rimossi dai conteggi).`,
        );
      } else if (action === "exclude_visitor") {
        setMessage(
          `Attività esclusa dai conteggi (${result.events ?? 0} eventi e ${result.checkouts ?? 0} checkout spostati nel traffico interno).`,
        );
      } else {
        setMessage(
          `Browser registrato (${result.events ?? 0} eventi e ${result.checkouts ?? 0} checkout riclassificati).`,
        );
      }
      router.refresh();
      await load();
    } catch {
      setMessage("Operazione non riuscita. Verifica la sessione admin e riprova.");
    } finally {
      setBusy(false);
    }
  }

  function submitRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const label = String(new FormData(form).get("label") ?? "").trim();
    if (!label) return;
    void act("register", { label }).then(() => form.reset());
  }

  const loginCandidates = (candidates ?? []).filter((item) => item.visitedLogin);
  const loginEventsTotal = loginCandidates.reduce((sum, item) => sum + item.eventsCount, 0);
  const currentBrowser = (browsers ?? []).find((b) => b.current);

  return (
    <details
      className="rounded-xl border border-neutral-200 bg-white p-3.5"
      onToggle={(event) => {
        if (event.currentTarget.open && browsers === null && !loading) {
          void load();
        }
      }}
    >
      <summary className="cursor-pointer text-sm font-semibold text-neutral-900">
        Gestisci traffico interno ed esclusioni
      </summary>

      <div className="mt-3 space-y-4">
        <p className="text-xs leading-relaxed text-neutral-600">
          Ogni browser collegato al gestionale viene escluso automaticamente dai conteggi commerciali (visite, carrelli, grafici e checkout). Da qui puoi ripulire eventuali prove precedenti con un clic, senza dover inserire codici o ID.
        </p>

        {loading && browsers === null ? (
          <p className="text-xs text-neutral-500">Caricamento browser e attività recenti…</p>
        ) : null}

        {/* Pulizia automatica 1-click dei browser passati da /login */}
        {loginCandidates.length > 0 ? (
          <div className="flex flex-col gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5 text-xs text-amber-950">
              <div className="font-bold">
                Trovati {loginCandidates.length} {loginCandidates.length === 1 ? "browser" : "browser"} che hanno aperto il login del gestionale
              </div>
              <p className="text-amber-900">
                Ci sono ancora <b>{loginEventsTotal}</b> eventi di questi browser nei grafici commerciali (inclusi eventuali carrelli di prova).
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void act("exclude_admin_logins")}
              className={`${primaryButton} shrink-0`}
            >
              Escludi tutti ({loginCandidates.length})
            </button>
          </div>
        ) : null}

        {/* Carrelli e attività recenti riconoscibili */}
        {candidates !== null ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-neutral-600">
                Carrelli e accessi recenti nei conteggi (ultimi 30 giorni)
              </h3>
              <button type="button" className={button} disabled={busy || loading} onClick={() => void load()}>
                Aggiorna elenco
              </button>
            </div>

            {candidates.length === 0 ? (
              <p className="rounded-lg border border-neutral-100 bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
                Nessun carrello o browser admin da riclassificare negli ultimi 30 giorni.
              </p>
            ) : (
              <ul className="divide-y divide-neutral-100 rounded-xl border border-neutral-200">
                {candidates.map((item) => {
                  const summaryParts: string[] = [];
                  if (item.addToCartCount > 0) {
                    summaryParts.push(
                      `${item.addToCartCount} ${item.addToCartCount === 1 ? "aggiunta" : "aggiunte"} al carrello${item.products.length ? ` (${item.products.join(", ")})` : ""}`,
                    );
                  }
                  if (item.checkoutCount > 0) {
                    summaryParts.push(`${item.checkoutCount} checkout`);
                  }
                  summaryParts.push(`${item.eventsCount} eventi`);
                  const labelSuggestion = `${formatDevice(item.device)}${item.countries.length ? ` · ${item.countries.join("/")}` : ""}`;

                  return (
                    <li
                      key={item.visitorId}
                      className="flex flex-col gap-2 px-3 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-neutral-900 tabular-nums">
                            {formatRomeDateTime(item.lastSeen)}
                          </span>
                          <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-semibold text-neutral-700">
                            {formatDevice(item.device)}
                          </span>
                          {item.countries.length > 0 ? (
                            <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-semibold text-neutral-700">
                              {item.countries.join(" / ")}
                            </span>
                          ) : null}
                          {item.visitedLogin ? (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900">
                              Ha aperto /login
                            </span>
                          ) : null}
                          {item.hasPaidOrder ? (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-bold text-emerald-800">
                              Ordine pagato
                            </span>
                          ) : null}
                        </div>
                        <div className="text-neutral-600">{summaryParts.join(" · ")}</div>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void act("exclude_visitor", {
                            visitorId: item.visitorId,
                            label: `Escluso (${labelSuggestion})`,
                          })
                        }
                        className={`${button} shrink-0 self-start sm:self-center`}
                      >
                        Escludi dai conteggi
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : null}

        {/* Questo browser */}
        <div className="space-y-2 border-t border-neutral-100 pt-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold uppercase tracking-wide text-neutral-600">Questo browser</span>
            {currentBrowser ? (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">
                Già escluso ({currentBrowser.label})
              </span>
            ) : null}
          </div>
          <form className="flex flex-wrap items-end gap-2" onSubmit={submitRegister}>
            <label className="grid gap-1 text-xs font-medium text-neutral-700">
              Dai un nome a questo browser (opzionale)
              <input className={input} placeholder="Es. iPhone Safari" name="label" required maxLength={60} />
            </label>
            <button className={button} disabled={busy}>
              Salva nome ed escludi
            </button>
          </form>
        </div>

        {/* Browser già esclusi */}
        {browsers !== null ? (
          <div className="space-y-1.5 border-t border-neutral-100 pt-3">
            <h3 className="text-xs font-bold uppercase tracking-wide text-neutral-600">
              Browser esclusi ({browsers.length})
            </h3>
            {browsers.length === 0 ? (
              <p className="text-xs text-neutral-500">Nessun browser registrato.</p>
            ) : (
              <ul className="space-y-1 text-xs">
                {browsers.map((browser) => (
                  <li key={browser.visitorId} className="flex flex-wrap items-center justify-between gap-2 py-1">
                    <span className="text-neutral-800">
                      <b>{browser.label}</b>
                      {browser.current ? " · Questo browser" : ""}
                      {" · "}
                      <span className="text-neutral-500">
                        {new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome" }).format(new Date(browser.createdAt))}
                      </span>
                    </span>
                    {(browser.managed || browser.current) ? (
                      <button
                        className={button}
                        type="button"
                        disabled={busy}
                        onClick={() => void act("revoke", { visitorId: browser.visitorId })}
                      >
                        Revoca
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}

        {message ? (
          <p className="rounded-lg bg-neutral-100 px-3 py-2 text-xs font-semibold text-neutral-800" role="status">
            {message}
          </p>
        ) : null}
      </div>
    </details>
  );
}
