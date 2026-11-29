export const TRAFFIC_LABELS = {
  commercial: "Traffico commerciale",
  internal: "Traffico interno",
  all: "Traffico complessivo",
} as const;

export type TrafficScope = keyof typeof TRAFFIC_LABELS;

export function trafficScope(value?: string | null, legacy?: string | boolean | null): TrafficScope {
  if (value === "commercial" || value === "internal" || value === "all") return value;
  return legacy === true || (typeof legacy === "string" && /^(1|true|yes|on)$/i.test(legacy)) ? "all" : "commercial";
}
