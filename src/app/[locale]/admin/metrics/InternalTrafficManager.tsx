"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ANALYTICS_EXCLUSION_STORAGE } from "@/lib/analytics/exclusion";
import { adminFetch } from "@/lib/client/adminFetch";

type Browser = { visitorId: string; label: string; createdAt: string; current: boolean; managed: boolean };
const endpoint = "/api/admin/internal-traffic/";
const button = "rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-semibold hover:bg-neutral-50 disabled:opacity-50";
const input = "min-w-0 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm";

export default function InternalTrafficManager() {
  const router = useRouter();
  const [browsers, setBrowsers] = useState<Browser[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function load() {
    const response = await adminFetch(endpoint, { cache: "no-store" });
    if (!response.ok) throw Error("List unavailable");
    setBrowsers((await response.json()).browsers);
  }

  async function act(action: "register" | "revoke" | "history", data: Record<string, string>) {
    setBusy(true);
    setMessage("");
    try {
      const response = await adminFetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...data }),
      });
      if (!response.ok) throw Error("Action rejected");
      const result = await response.json();
      if (action === "register" || result.current) {
        try {
          localStorage.removeItem(ANALYTICS_EXCLUSION_STORAGE);
          sessionStorage.removeItem("analytics_queue_v2");
        } catch { /* The server still saved the new classification. */ }
      }
      setMessage(action === "revoke" ? "Registrazione revocata. Le attività storiche restano interne."
        : `${action === "register" ? "Browser registrato. " : ""}${result.events} eventi riclassificati, ${result.checkouts} checkout collegati.`);
      router.refresh();
      await load().catch(() => setBrowsers(null));
    } catch {
      setMessage("Verifica la sessione admin e i dati inseriti, poi riprova.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>, action: "register" | "history") {
    event.preventDefault();
    const data = Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value)]));
    void act(action, data);
  }

  return (
    <details className="rounded-xl border border-neutral-200 bg-white p-3">
      <summary className="cursor-pointer text-sm font-semibold">Gestisci traffico interno</summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-neutral-600">
          Ogni browser con accesso al gestionale viene escluso automaticamente dai conteggi commerciali (visite, carrelli, grafici e checkout). Qui puoi assegnare un nome leggibile al browser, revocare l&apos;esclusione o riclassificare uno storico tramite ID.
        </p>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => submit(event, "register")}>
          <label className="grid gap-1 text-xs font-medium">
            Nome del browser
            <input className={input} placeholder="iPhone Safari" name="label" required maxLength={60} />
          </label>
          <button className={button} disabled={busy}>Registra questo browser</button>
        </form>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => submit(event, "history")}>
          <label className="grid gap-1 text-xs font-medium">
            Tipo di identificativo
            <select name="key" className={input}>
              <option value="visitorId">Visitatore</option>
              <option value="sessionId">Sessione</option>
              <option value="cartId">Carrello</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium">
            ID storico verificato
            <input className={input} name="id" required minLength={6} maxLength={128} />
          </label>
          <button className={button} disabled={busy}>Riclassifica lo storico</button>
        </form>
        <button className={button} type="button" disabled={busy} onClick={() => {
          setBusy(true);
          void load().catch(() => setMessage("Elenco non disponibile.")).finally(() => setBusy(false));
        }}>Mostra i browser registrati</button>
        {browsers && (
          <ul className="space-y-1 text-sm">
            {browsers.map((browser) => (
              <li key={browser.visitorId} className="flex flex-wrap items-center justify-between gap-2">
                <span>{browser.label} {browser.current && "· Questo browser"} · {new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome" }).format(new Date(browser.createdAt))}</span>
                {(browser.managed || browser.current) && <button className={button} type="button" disabled={busy} onClick={() => void act("revoke", { visitorId: browser.visitorId })}>
                  Revoca
                </button>}
              </li>
            ))}
            {!browsers.length && <li>Nessun browser registrato.</li>}
          </ul>
        )}
        <p className="text-xs" role="status">{message}</p>
      </div>
    </details>
  );
}
