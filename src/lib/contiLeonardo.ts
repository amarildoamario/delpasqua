export type ContiLeonardoMonthData = {
  autoGrossCents: number;
  recordedOrderRefundCents?: number;
  autoShippingCents: number;
  autoVatCents: number;
  autoStripeFeeCents: number;
  stripeCollectedCents?: number;
  stripeDebitCents?: number;
  stripeNetCents?: number;
  testReimbursementCents?: number;
  orderCount: number;
  tastingCount: number;
  autoTastingGrossCents: number;
  autoTastingVatCents: number;
  autoLeonardoShareCents?: number;
  leonardoShareCents: number;
};

export type StripeBankMovement = {
  id: string;
  createdAt: string;
  arrivalDate: string;
  amountCents: number;
  status: string;
  reconciledCents: number | null;
};

export type ContiLeonardoOverrideData = {
  manualVatCents?: number;
  manualStripeFeeCents?: number;
  manualGlsCents?: number;
  pdfGlsFileName?: string;
  pdfGlsTotalCents?: number;
};

export type ContiLeonardoEditableField =
  | "manualVatCents"
  | "manualStripeFeeCents"
  | "manualGlsCents";

export function parseEuroInputToCents(valueStr: string): number | undefined {
  const cleanStr = valueStr.replace(/[^\d,.]/g, "").replace(",", ".").trim();
  if (!cleanStr) return undefined;
  const valueNum = parseFloat(cleanStr);
  return Number.isNaN(valueNum) ? undefined : Math.round(valueNum * 100);
}

/**
 * Removes deprecated manualGrossCents entries and empty months so revenue
 * and Quota Leonardo always track the real paid ledger automatically.
 */
export function sanitizeContiOverrides(
  raw: Record<string, Record<string, unknown> | undefined> | null | undefined,
): Record<string, ContiLeonardoOverrideData> {
  if (!raw || typeof raw !== "object") return {};
  const cleaned: Record<string, ContiLeonardoOverrideData> = {};
  for (const [month, value] of Object.entries(raw)) {
    if (!value || typeof value !== "object") continue;
    const next: ContiLeonardoOverrideData = {};
    if (typeof value.manualVatCents === "number" && Number.isFinite(value.manualVatCents)) {
      next.manualVatCents = Math.round(value.manualVatCents);
    }
    if (typeof value.manualStripeFeeCents === "number" && Number.isFinite(value.manualStripeFeeCents)) {
      next.manualStripeFeeCents = Math.round(value.manualStripeFeeCents);
    }
    if (typeof value.manualGlsCents === "number" && Number.isFinite(value.manualGlsCents)) {
      next.manualGlsCents = Math.round(value.manualGlsCents);
    }
    if (typeof value.pdfGlsFileName === "string" && value.pdfGlsFileName.trim()) {
      next.pdfGlsFileName = value.pdfGlsFileName.trim();
    }
    if (typeof value.pdfGlsTotalCents === "number" && Number.isFinite(value.pdfGlsTotalCents)) {
      next.pdfGlsTotalCents = Math.round(value.pdfGlsTotalCents);
    }
    if (Object.keys(next).length > 0) {
      cleaned[month] = next;
    }
  }
  return cleaned;
}

export function computeMonthLeonardoShareCents(
  db: Pick<ContiLeonardoMonthData, "autoLeonardoShareCents" | "leonardoShareCents">,
) {
  return db.autoLeonardoShareCents ?? db.leonardoShareCents;
}

export function clearManualOverrideField(
  overrides: Record<string, ContiLeonardoOverrideData>,
  month: string,
  field: ContiLeonardoEditableField,
): Record<string, ContiLeonardoOverrideData> {
  const existing = overrides[month];
  if (!existing) return overrides;

  const nextMonth: ContiLeonardoOverrideData = { ...existing };
  delete nextMonth[field];
  if (field === "manualGlsCents") {
    delete nextMonth.pdfGlsFileName;
    delete nextMonth.pdfGlsTotalCents;
  }

  const updated = { ...overrides };
  if (Object.keys(nextMonth).length === 0) {
    delete updated[month];
  } else {
    updated[month] = nextMonth;
  }
  return updated;
}

export function applyManualOverrideChange(args: {
  overrides: Record<string, ContiLeonardoOverrideData>;
  month: string;
  field: ContiLeonardoEditableField;
  valueStr: string;
  currentValueCents: number;
  autoValueCents: number;
}): { changed: boolean; overrides: Record<string, ContiLeonardoOverrideData> } {
  const { overrides, month, field, valueStr, currentValueCents, autoValueCents } = args;
  const valueCents = parseEuroInputToCents(valueStr);
  const existingOverride = overrides[month]?.[field];

  // Blurring an unmodified input must never freeze the month with a manual override.
  if (valueCents === currentValueCents) {
    if (existingOverride !== undefined && valueCents === autoValueCents) {
      return { changed: true, overrides: clearManualOverrideField(overrides, month, field) };
    }
    return { changed: false, overrides };
  }

  // Clearing the input or restoring the automatic amount removes the manual override.
  if (valueCents === undefined || valueCents === autoValueCents) {
    if (existingOverride === undefined) {
      return { changed: false, overrides };
    }
    return { changed: true, overrides: clearManualOverrideField(overrides, month, field) };
  }

  const nextMonth: ContiLeonardoOverrideData = {
    ...(overrides[month] || {}),
    [field]: valueCents,
  };
  return {
    changed: true,
    overrides: {
      ...overrides,
      [month]: nextMonth,
    },
  };
}
