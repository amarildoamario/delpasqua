"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { adminFetch } from "@/lib/client/adminFetch";

const SYNC_KEY = "dp_admin_internal_sync_v1";

function readVisitorCookie() {
  if (typeof document === "undefined") return "";
  const match = document.cookie.split(/;\s*/).find((part) => part.startsWith("v_id="));
  return match ? match.slice("v_id=".length) : "";
}

export default function AdminInternalSync() {
  const router = useRouter();

  useEffect(() => {
    const syncMarker = `synced:${readVisitorCookie()}`;
    try {
      if (sessionStorage.getItem(SYNC_KEY) === syncMarker) return;
      sessionStorage.setItem(SYNC_KEY, syncMarker);
    } catch {
      /* Proceed without session cache if storage is blocked. */
    }

    let active = true;
    void adminFetch("/api/admin/internal-traffic/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "sync" }),
    })
      .then(async (res) => {
        if (!res.ok) {
          try {
            sessionStorage.removeItem(SYNC_KEY);
          } catch {}
          return;
        }
        const data = (await res.json().catch(() => null)) as { events?: number; checkouts?: number } | null;
        if (active && ((data?.events ?? 0) > 0 || (data?.checkouts ?? 0) > 0)) {
          router.refresh();
        }
      })
      .catch(() => {
        try {
          sessionStorage.removeItem(SYNC_KEY);
        } catch {}
      });

    return () => {
      active = false;
    };
  }, [router]);

  return null;
}
