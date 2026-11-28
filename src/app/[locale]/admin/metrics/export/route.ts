import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/server/adminAuth";
import { buildUnifiedAdminReport } from "@/lib/server/unifiedReportExport";

export const dynamic = "force-dynamic";

function getOne(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0] : v;
}

export async function GET(req: Request) {
  const guard = await requireAdminApi(req, { csrf: false });
  if (!guard.ok) return guard.response;

  const { searchParams } = new URL(req.url);
  const startParam = getOne(searchParams.get("start") ?? undefined);
  const endParam = getOne(searchParams.get("end") ?? undefined);
  const internalRaw = (searchParams.get("internal") ?? "").toLowerCase();
  const includeInternal =
    internalRaw === "1" || internalRaw === "true" || internalRaw === "yes" || internalRaw === "on";

  const { payload, startISO, endISO } = await buildUnifiedAdminReport({
    startParam,
    endParam,
    includeInternal,
  });

  const filename = `metrics_${startISO}_to_${endISO}${includeInternal ? "_inclInternal" : ""}.json`;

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
