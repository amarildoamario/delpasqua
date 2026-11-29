import type { TrafficScope } from "@/lib/analytics/traffic";
import { runV7ConsistencyChecks, type ConsistencyCheckItem, type V7ReconciliationReport } from "./metricsAnalyticsV7";
import type { computeFunnelsAndSeries } from "./metricsAnalyticsV6";

export const METRICS_SCHEMA_VERSION_V8 = "metrics-export-v8" as const;

type Funnels = ReturnType<typeof computeFunnelsAndSeries>;
type ConsistencyInput = Parameters<typeof runV7ConsistencyChecks>[0] & {
  checkoutCohort: Funnels["checkoutCohort"];
  sessionFunnel: Funnels["sessionFunnel"];
  traffic: TrafficScope;
  behaviorEvents?: ReadonlyArray<{ isInternal?: boolean }>;
};

export type V8ReconciliationReport = Omit<V7ReconciliationReport, "schemaVersion"> & { schemaVersion: typeof METRICS_SCHEMA_VERSION_V8 };

export function runV8ConsistencyChecks(input: ConsistencyInput): V8ReconciliationReport {
  const base = runV7ConsistencyChecks(input);
  const checks: ConsistencyCheckItem[] = [...base.checks];
  function compare(id: string, category: ConsistencyCheckItem["category"], label: string, expected: number | string, actual: number | string) {
    checks.push({ id, category, label, expected, actual, passed: expected === actual });
  }

  const { traffic, behaviorEvents, checkoutCohort, sessionFunnel } = input;
  const { opportunities } = checkoutCohort;
  compare("checkout.attempts_by_channel", "checkout", "Tentativi Stripe per canale",
    checkoutCohort.stripeCheckoutsStarted, checkoutCohort.byChannel.reduce((sum, row) => sum + row.started, 0));
  compare("checkout.closed_by_creation_day", "checkout", "Checkout chiusi per giorno di avvio",
    checkoutCohort.definitiveClosedUnpaid, checkoutCohort.closedByCreationDay.reduce((sum, row) => sum + row.closed, 0));
  compare("checkout.opportunities_by_state", "checkout", "Opportunità per stato",
    opportunities.uniqueStarted, opportunities.uniquePaid + opportunities.uniqueOpen + opportunities.uniqueClosedUnpaid);
  const expectedRate = sessionFunnel.sessions > 0 ? sessionFunnel.purchasingSessions / sessionFunnel.sessions : "null";
  compare("funnel.ecommerce_purchase_rate", "funnel", "Conversione ecommerce sulle sessioni della coorte",
    expectedRate, sessionFunnel.purchaseRate ?? "null");
  compare("funnel.purchasing_sessions_in_cohort", "funnel", "Sessioni con acquisto comprese nella coorte",
    sessionFunnel.purchasingSessions, Math.min(sessionFunnel.purchasingSessions, sessionFunnel.sessions));
  compare("revenue.daily_cents_and_euro", "revenue", "Coerenza euro e centesimi nella serie giornaliera commerciale",
    0, input.daily.filter((row) => Math.round(row.revenueEur * 100) !== row.revenueCents).length);
  if (behaviorEvents && traffic !== "all") {
    compare("funnel.traffic_scope", "funnel", "Eventi comportamentali nell’ambito selezionato",
      0, behaviorEvents.filter((event) => event.isInternal !== (traffic === "internal")).length);
  }

  const failedChecks = checks.filter((row) => !row.passed).map((row) => row.id);
  return {
    ...base, schemaVersion: METRICS_SCHEMA_VERSION_V8, checks, failedChecks,
    status: failedChecks.length ? "mismatch" : "ok",
    passedCount: checks.length - failedChecks.length,
    totalCount: checks.length,
  };
}
