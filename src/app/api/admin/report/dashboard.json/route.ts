export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getClientIpFromHeaders, requireAdminApi } from "@/lib/server/adminAuth";
import { rateLimit } from "@/lib/server/rateLimit";
import { buildUnifiedAdminReport } from "@/lib/server/unifiedReportExport";

export async function GET(req: Request) {
  // Admin-only
  const guard = await requireAdminApi(req, { csrf: false });
  if (!guard.ok) return guard.response;

  // Rate limit
  const ip = getClientIpFromHeaders(req.headers) || "unknown";
  const url = new URL(req.url);
  const rl = await rateLimit({
    key: `admin:${ip}:${url.pathname}`,
    limit: 60,
    windowSeconds: 60,
  });
  if (!rl.ok) return NextResponse.json({ error: "Too Many Requests" }, { status: 429 });

  const startParam = url.searchParams.get("start") ?? undefined;
  const endParam = url.searchParams.get("end") ?? undefined;
  const internalRaw = (url.searchParams.get("internal") ?? "").toLowerCase();
  const includeInternal =
    internalRaw === "1" || internalRaw === "true" || internalRaw === "yes" || internalRaw === "on";

  const { payload, startISO, endISO } = await buildUnifiedAdminReport({
    startParam,
    endParam,
    includeInternal,
  });

  const filename = `dashboard_report_${startISO}__${endISO}.json`;

  return guard.attach(
    new NextResponse(JSON.stringify(payload, null, 2), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}"`,
        "cache-control": "no-store",
      },
    }),
  );
}
