import test from "node:test";
import assert from "node:assert/strict";
import {
  applyManualOverrideChange,
  clearAllManualGrossOverrides,
  clearManualOverrideField,
  computeMonthLeonardoShareCents,
  findOutdatedManualGrossMonths,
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
  leonardoShareCents: 3700,
};

test("blurring an unmodified input never creates a manual override", () => {
  const initial: Record<string, ContiLeonardoOverrideData> = {};
  const result = applyManualOverrideChange({
    overrides: initial,
    month: "2026-11",
    field: "manualGrossCents",
    valueStr: "434.90",
    currentValueCents: 43490,
    autoValueCents: 43490,
  });
  assert.equal(result.changed, false);
  assert.deepEqual(result.overrides, {});
});

test("entering the automatic amount or clearing the input removes an existing manual override", () => {
  const initial: Record<string, ContiLeonardoOverrideData> = {
    "2026-11": { manualGrossCents: 37000, manualGlsCents: 1200, pdfGlsFileName: "gls-nov.pdf" },
  };
  const restored = applyManualOverrideChange({
    overrides: initial,
    month: "2026-11",
    field: "manualGrossCents",
    valueStr: "434,90",
    currentValueCents: 37000,
    autoValueCents: 43490,
  });
  assert.equal(restored.changed, true);
  assert.deepEqual(restored.overrides, {
    "2026-11": { manualGlsCents: 1200, pdfGlsFileName: "gls-nov.pdf" },
  });

  const cleared = applyManualOverrideChange({
    overrides: initial,
    month: "2026-11",
    field: "manualGrossCents",
    valueStr: "",
    currentValueCents: 37000,
    autoValueCents: 43490,
  });
  assert.equal(cleared.changed, true);
  assert.equal(cleared.overrides["2026-11"]?.manualGrossCents, undefined);
});

test("clearAllManualGrossOverrides unfreezes revenue while preserving GLS shipping invoices", () => {
  const initial: Record<string, ContiLeonardoOverrideData> = {
    "2026-11": { manualGrossCents: 37000, manualGlsCents: 1500, pdfGlsFileName: "gls-nov.pdf" },
    "2026-10": { manualGrossCents: 10000 },
  };
  const synced = clearAllManualGrossOverrides(initial);
  assert.deepEqual(synced, {
    "2026-11": { manualGlsCents: 1500, pdfGlsFileName: "gls-nov.pdf" },
  });
});

test("clearManualOverrideField removes PDF metadata when resetting shipping", () => {
  const initial: Record<string, ContiLeonardoOverrideData> = {
    "2026-11": { manualGlsCents: 1500, pdfGlsFileName: "gls-nov.pdf", pdfGlsTotalCents: 1500 },
  };
  assert.deepEqual(clearManualOverrideField(initial, "2026-11", "manualGlsCents"), {});
});

test("computeMonthLeonardoShareCents recalculates live from manual gross or automatic ledger", () => {
  assert.equal(computeMonthLeonardoShareCents(sampleMonth, {}), 4349);
  assert.equal(computeMonthLeonardoShareCents(sampleMonth, { manualGrossCents: 37000 }), 3700);
  assert.equal(computeMonthLeonardoShareCents(sampleMonth, { manualGrossCents: 50000 }), 5000);
});

test("findOutdatedManualGrossMonths detects frozen months accurately", () => {
  const outdated = findOutdatedManualGrossMonths(
    { "2026-11": sampleMonth },
    { "2026-11": { manualGrossCents: 37000 } },
  );
  assert.deepEqual(outdated, [
    { month: "2026-11", manualGrossCents: 37000, autoGrossCents: 43490, differs: true },
  ]);
});
