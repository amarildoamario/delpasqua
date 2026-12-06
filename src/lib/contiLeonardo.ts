export type ContiLeonardoMonthData = {
  autoGrossCents: number;
  recordedOrderRefundCents?: number;
  autoShippingCents: number;
  autoVatCents: number;
  autoStripeFeeCents: number;
  orderCount: number;
  tastingCount: number;
  autoTastingGrossCents: number;
  autoTastingVatCents: number;
  autoLeonardoShareCents?: number;
  leonardoShareCents: number;
};

export type ContiLeonardoOverrideData = {
  manualGrossCents?: number;
  manualVatCents?: number;
  manualStripeFeeCents?: number;
  manualGlsCents?: number;
  pdfGlsFileName?: string;
  pdfGlsTotalCents?: number;
};

export type ContiLeonardoEditableField =
  | "manualGrossCents"
  | "manualVatCents"
  | "manualStripeFeeCents"
  | "manualGlsCents";

export function parseEuroInputToCents(valueStr: string): number | undefined {
  const cleanStr = valueStr.replace(/[^\d,.]/g, "").replace(",", ".").trim();
  if (!cleanStr) return undefined;
  const valueNum = parseFloat(cleanStr);
  return Number.isNaN(valueNum) ? undefined : Math.round(valueNum * 100);
}

export function computeMonthLeonardoShareCents(
  db: Pick<ContiLeonardoMonthData, "autoLeonardoShareCents" | "leonardoShareCents">,
  override?: Pick<ContiLeonardoOverrideData, "manualGrossCents">,
) {
  if (override?.manualGrossCents !== undefined) {
    return Math.round(override.manualGrossCents * 0.1);
  }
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

export function clearAllManualGrossOverrides(
  overrides: Record<string, ContiLeonardoOverrideData>,
): Record<string, ContiLeonardoOverrideData> {
  let next = overrides;
  for (const month of Object.keys(overrides)) {
    if (overrides[month]?.manualGrossCents !== undefined) {
      next = clearManualOverrideField(next, month, "manualGrossCents");
    }
  }
  return next;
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

export function findOutdatedManualGrossMonths(
  monthsData: Record<string, ContiLeonardoMonthData>,
  overrides: Record<string, ContiLeonardoOverrideData>,
) {
  return Object.entries(overrides)
    .flatMap(([month, ov]) => {
      if (ov?.manualGrossCents === undefined) return [];
      const autoGrossCents = monthsData[month]?.autoGrossCents ?? 0;
      return [{ month, manualGrossCents: ov.manualGrossCents, autoGrossCents, differs: ov.manualGrossCents !== autoGrossCents }];
    })
    .sort((a, b) => b.month.localeCompare(a.month));
}
