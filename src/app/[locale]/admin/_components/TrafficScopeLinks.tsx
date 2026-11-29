import { TRAFFIC_LABELS, type TrafficScope } from "@/lib/analytics/traffic";

export default function TrafficScopeLinks({ scope, params }: {
  scope: TrafficScope;
  params: Record<string, string | string[] | undefined>;
}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key !== "internal" && key !== "traffic" && typeof value === "string") query.set(key, value);
  }
  return (
    <nav aria-label="Ambito del traffico" className="flex flex-wrap gap-1 text-xs">
      {(Object.entries(TRAFFIC_LABELS) as [TrafficScope, string][]).map(([key, label]) => {
        const target = new URLSearchParams(query);
        target.set("traffic", key);
        return (
          <a key={key} aria-current={scope === key ? "page" : undefined} href={`?${target}`}
            className={`rounded-lg border px-3 py-2 font-semibold ${scope === key ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50"}`}>
            {label}
          </a>
        );
      })}
    </nav>
  );
}
