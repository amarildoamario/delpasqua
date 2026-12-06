import test from "node:test";
import assert from "node:assert/strict";
import {
  applyManualOverrideChange,
  clearManualOverrideField,
  computeMonthLeonardoShareCents,
  sanitizeContiOverrides,
  type ContiLeonardoMonthData,
  type ContiLeonardoOverrideData,
} from "../contiLeonardo";

const sampleMonth: ContiLeonardoMonthData = {
  autoGrossCents: 43490,
  autoShippingCents: 990,
  autoVatCents: 2002,
  autoStripeFeeCents: 727,
  orderCount: 2,
  tastingCount: 1,
  autoTastingGrossCents: 7000,
  autoTastingVatCents: 636,
  autoLeonardoShareCents: 4349,
  leonardoShareCents: 4349,
};

test("blurring an unmodified cost input never creates a manual override", () => {
  const initial: Record<string, ContiLeonardoOverrideData> = {};
  const result = applyManualOverrideChange({
    overrides: initial,
    month: "2026-11",
    field: "manualVatCents",
    valueStr: "20.02",
    currentValueCents: 2002,
    autoValueCents: 2002,
  });
  assert.equal(result.changed, false);
  assert.deepEqual(result.overrides, {});
});

test("entering the automatic amount or clearing the input removes an existing cost override", () => {
  const initial: Record<string, ContiLeonardoOverrideData> = {
    "2026-11": { manualVatCents: 1800, manualGlsCents: 1200, pdfGlsFileName: "gls-nov.pdf" },
  };
  const restored = applyManualOverrideChange({
    overrides: initial,
    month: "2026-11",
    field: "manualVatCents",
    valueStr: "20,02",
    currentValueCents: 1800,
    autoValueCents: 2002,
  });
  assert.equal(restored.changed, true);
  assert.deepEqual(restored.overrides, {
    "2026-11": { manualGlsCents: 1200, pdfGlsFileName: "gls-nov.pdf" },
  });

  const cleared = applyManualOverrideChange({
    overrides: initial,
    month: "2026-11",
    field: "manualVatCents",
    valueStr: "",
    currentValueCents: 1800,
    autoValueCents: 2002,
  });
  assert.equal(cleared.changed, true);
  assert.equal(cleared.overrides["2026-11"]?.manualVatCents, undefined);
});

test("sanitizeContiOverrides strips deprecated manualGrossCents while preserving GLS shipping overrides", () => {
  const cleaned = sanitizeContiOverrides({
    "2026-11": { manualGrossCents: 37000, manualGlsCents: 1500, pdfGlsFileName: "gls-nov.pdf" },
    "2026-10": { manualGrossCents: 10000 },
  });
  assert.deepEqual(cleaned, {
    "2026-11": { manualGlsCents: 1500, pdfGlsFileName: "gls-nov.pdf" },
  });
});

test("clearManualOverrideField removes PDF metadata when resetting shipping", () => {
  const initial: Record<string, ContiLeonardoOverrideData> = {
    "2026-11": { manualGlsCents: 1500, pdfGlsFileName: "gls-nov.pdf", pdfGlsTotalCents: 1500 },
  };
  assert.deepEqual(clearManualOverrideField(initial, "2026-11", "manualGlsCents"), {});
});

test("computeMonthLeonardoShareCents always uses the automatic ledger share", () => {
  assert.equal(computeMonthLeonardoShareCents(sampleMonth), 4349);
});
