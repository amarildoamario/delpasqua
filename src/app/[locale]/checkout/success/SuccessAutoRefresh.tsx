"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";

type Phase = "fast" | "medium" | "slow" | "manual";

export default function SuccessAutoRefresh({
  isPaid,
  delayed,
  maxAutoSeconds = 120,
}: {
  isPaid: boolean;
  delayed: boolean;
  maxAutoSeconds?: number;
}) {
  const router = useRouter();
  const t = useTranslations("Cart.commerce");

  const started = useRef<number | null>(null);
  const [phase, setPhase] = useState<Phase>("fast");

  const intervalMs = useMemo(() => {
    if (phase === "fast") return 2000;
    if (phase === "medium") return 5000;
    if (phase === "slow") return 10000;
    return 0;
  }, [phase]);

  useEffect(() => {
    if (isPaid) return;
    if (phase === "manual") return;

    const startedAt = started.current ??= Date.now();

    const timer = setInterval(() => {
      const nextElapsed = Math.floor((Date.now() - startedAt) / 1000);
      router.refresh();

      if (nextElapsed >= maxAutoSeconds) {
        setPhase("manual");
        clearInterval(timer);
        return;
      }

      if (nextElapsed >= 60) setPhase("slow");
      else if (nextElapsed >= 20) setPhase("medium");
      else setPhase("fast");
    }, intervalMs);

    return () => clearInterval(timer);
  }, [router, isPaid, phase, intervalMs, maxAutoSeconds]);

  if (isPaid) return null;

  return (
    <div role="status" className="mx-auto mb-4 flex max-w-4xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-neutral-200 bg-white px-4 py-3 text-sm shadow-sm">
      <span>{delayed ? t("delayed") : t("checkingPayment")}</span>
      {phase === "manual" && (
        <button type="button" onClick={() => router.refresh()} className="rounded-xl bg-neutral-900 px-3 py-2 text-xs font-semibold text-white">
          {t("again")}
        </button>
      )}
    </div>
  );
}
