"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import styles from "./funnel-chart.module.css";

export type FunnelStage = {
  label: string;
  value: number;
  displayValue?: string;
};

const numberFmt = new Intl.NumberFormat("it-IT");
const percent1Fmt = new Intl.NumberFormat("it-IT", {
  style: "percent",
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});
const percent2Fmt = new Intl.NumberFormat("it-IT", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatShare(share: number): string {
  if (share <= 0) return "0%";
  if (share >= 1) return "100%";
  if (share < 0.01) return percent2Fmt.format(share);
  return percent1Fmt.format(share);
}

function buildHorizontalCurvedPath(
  x0: number,
  x1: number,
  cy: number,
  h0: number,
  h1: number,
  radius: number,
): string {
  const r = Math.max(0, Math.min(radius, (x1 - x0) * 0.25, h0 * 0.45, h1 * 0.45));
  const cx = (x0 + x1) / 2;
  const top0 = cy - h0;
  const top1 = cy - h1;
  const bot0 = cy + h0;
  const bot1 = cy + h1;

  return [
    `M ${x0} ${top0 + r}`,
    `Q ${x0} ${top0} ${x0 + r} ${top0}`,
    `C ${cx} ${top0} ${cx} ${top1} ${x1 - r} ${top1}`,
    `Q ${x1} ${top1} ${x1} ${top1 + r}`,
    `L ${x1} ${bot1 - r}`,
    `Q ${x1} ${bot1} ${x1 - r} ${bot1}`,
    `C ${cx} ${bot1} ${cx} ${bot0} ${x0 + r} ${bot0}`,
    `Q ${x0} ${bot0} ${x0} ${bot0 - r}`,
    "Z",
  ].join(" ");
}

function buildVerticalCurvedPath(
  y0: number,
  y1: number,
  cx: number,
  w0: number,
  w1: number,
  radius: number,
): string {
  const r = Math.max(0, Math.min(radius, (y1 - y0) * 0.25, w0 * 0.45, w1 * 0.45));
  const cy = (y0 + y1) / 2;
  const left0 = cx - w0;
  const left1 = cx - w1;
  const right0 = cx + w0;
  const right1 = cx + w1;

  return [
    `M ${left0 + r} ${y0}`,
    `L ${right0 - r} ${y0}`,
    `Q ${right0} ${y0} ${right0} ${y0 + r}`,
    `C ${right0} ${cy} ${right1} ${cy} ${right1} ${y1 - r}`,
    `Q ${right1} ${y1} ${right1 - r} ${y1}`,
    `L ${left1 + r} ${y1}`,
    `Q ${left1} ${y1} ${left1} ${y1 - r}`,
    `C ${left1} ${cy} ${left0} ${cy} ${left0} ${y0 + r}`,
    `Q ${left0} ${y0} ${left0 + r} ${y0}`,
    "Z",
  ].join(" ");
}

const LAYER_CLASSES = [
  styles.ringLayer0,
  styles.ringLayer1,
  styles.ringLayer2,
  styles.ringLayer3,
];

function layerOpacity(layer: number): number {
  if (layer === 0) return 1;
  if (layer === 1) return 0.36;
  if (layer === 2) return 0.16;
  return 0.08;
}

export function FunnelChart({
  ariaLabel,
  color,
  data,
  layers = 3,
}: {
  ariaLabel: string;
  color: string;
  data: readonly FunnelStage[];
  layers?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(960);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const gradientId = useId();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setWidth(next);
    };
    update();

    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = data.length;
  if (n === 0) return null;

  const clampedLayers = Math.max(1, Math.min(4, Math.round(layers)));
  const baseline = data[0]?.value ?? 0;
  const maxVal = Math.max(baseline, ...data.map((d) => d.value), 1);
  const shares = data.map(({ value }) => (baseline > 0 ? value / baseline : 0));

  // Smooth power curve so smaller conversion stages remain legible while preserving strict ordering
  const normalizedExtents = data.map(({ value }) => {
    if (value <= 0) return 0;
    const ratio = Math.min(1, value / maxVal);
    return 0.24 + 0.76 * Math.pow(ratio, 0.55);
  });

  const isHorizontal = width >= 720;

  // Horizontal layout geometry
  const labelTopHeight = 42;
  const plotHeight = 192;
  const paddingBottom = 14;
  const hPaddingX = 8;
  const stageGap = 8;
  const hSvgHeight = labelTopHeight + plotHeight + paddingBottom;
  const hCy = labelTopHeight + plotHeight / 2;
  const haloStep = 9;
  const maxCoreHalfHeight = (plotHeight - (clampedLayers - 1) * haloStep * 2 - 16) / 2;
  const stageWidth = Math.max(40, (width - hPaddingX * 2 - stageGap * (n - 1)) / n);

  // Vertical layout geometry
  const vStageHeight = 74;
  const vPaddingY = 8;
  const vPaddingX = 12;
  const vSvgHeight = vPaddingY * 2 + n * vStageHeight + (n - 1) * stageGap;
  const vCx = width / 2;
  const maxCoreHalfWidth = Math.max(48, (width - vPaddingX * 2 - (clampedLayers - 1) * haloStep * 2 - 16) / 2);

  const svgHeight = isHorizontal ? hSvgHeight : vSvgHeight;

  const coreHalfSize = (index: number, maxHalf: number) => {
    const ext = normalizedExtents[index] ?? 0;
    if (ext <= 0) return Math.min(16, maxHalf * 0.22);
    return Math.max(18, ext * maxHalf);
  };

  return (
    <div
      ref={containerRef}
      data-bkm-chart="funnel"
      data-orientation={isHorizontal ? "horizontal" : "vertical"}
      data-hover={hoveredIndex !== null ? String(hoveredIndex) : undefined}
      className={styles.root}
      onMouseLeave={() => setHoveredIndex(null)}
    >
      <svg
        role="list"
        aria-label={ariaLabel}
        viewBox={`0 0 ${width} ${svgHeight}`}
        width={width}
        height={svgHeight}
        className={styles.svg}
      >
        <defs>
          <linearGradient
            id={gradientId}
            x1="0%"
            y1={isHorizontal ? "0%" : "0%"}
            x2={isHorizontal ? "0%" : "100%"}
            y2={isHorizontal ? "100%" : "0%"}
          >
            <stop offset="0%" stopColor={color} stopOpacity={0.96} />
            <stop offset="100%" stopColor={color} stopOpacity={0.82} />
          </linearGradient>
        </defs>

        {data.map((stage, index) => {
          const isActive = hoveredIndex === index;
          const isEmpty = stage.value <= 0;
          const shareText = formatShare(shares[index]);
          const valueText = stage.displayValue ?? numberFmt.format(stage.value);

          const x0 = hPaddingX + index * (stageWidth + stageGap);
          const x1 = x0 + stageWidth;
          const y0 = vPaddingY + index * (vStageHeight + stageGap);
          const y1 = y0 + vStageHeight;

          const startHalf = coreHalfSize(index, isHorizontal ? maxCoreHalfHeight : maxCoreHalfWidth);
          const endHalf =
            index < n - 1
              ? coreHalfSize(index + 1, isHorizontal ? maxCoreHalfHeight : maxCoreHalfWidth)
              : startHalf;

          const layersToRender = isEmpty ? [0] : Array.from({ length: clampedLayers }, (_, i) => clampedLayers - 1 - i);

          return (
            <g
              key={stage.label}
              tabIndex={0}
              role="listitem"
              aria-label={`${stage.label}: ${valueText} (${shareText})`}
              data-active={isActive ? "true" : undefined}
              className={styles.stageGroup}
              style={{ "--bkm-fi": index } as CSSProperties}
              onMouseEnter={() => setHoveredIndex(index)}
              onFocus={() => setHoveredIndex(index)}
              onBlur={() => setHoveredIndex((cur) => (cur === index ? null : cur))}
            >
              {/* Full-column invisible hit target so hovering labels or empty space above/below still highlights the stage */}
              <rect
                x={isHorizontal ? x0 - stageGap / 2 : 0}
                y={isHorizontal ? 0 : y0 - stageGap / 2}
                width={isHorizontal ? stageWidth + stageGap : width}
                height={isHorizontal ? svgHeight : vStageHeight + stageGap}
                fill="transparent"
              />

              <g className={styles.rings}>
                {layersToRender.map((layer) => {
                  const expand = layer * haloStep;
                  const pathD = isHorizontal
                    ? buildHorizontalCurvedPath(x0, x1, hCy, startHalf + expand, endHalf + expand, 10)
                    : buildVerticalCurvedPath(y0, y1, vCx, startHalf + expand, endHalf + expand, 10);

                  return (
                    <path
                      key={layer}
                      d={pathD}
                      fill={isEmpty ? undefined : layer === 0 ? `url(#${gradientId})` : color}
                      fillOpacity={isEmpty ? undefined : layerOpacity(layer)}
                      className={`${styles.ring} ${LAYER_CLASSES[layer] ?? ""} ${isEmpty ? styles.ringEmpty : ""}`}
                    />
                  );
                })}
              </g>
            </g>
          );
        })}
      </svg>

      {/* Crisp HTML overlay for centered labels, values, and percentage pills */}
      <div className={styles.overlay} aria-hidden="true">
        {data.map((stage, index) => {
          const isActive = hoveredIndex === index;
          const isEmpty = stage.value <= 0;
          const shareText = formatShare(shares[index]);
          const valueText = stage.displayValue ?? numberFmt.format(stage.value);

          if (isHorizontal) {
            const x0 = hPaddingX + index * (stageWidth + stageGap);
            return (
              <div
                key={stage.label}
                data-active={isActive ? "true" : undefined}
                className={`${styles.stageOverlay} ${styles.stageOverlayHorizontal}`}
                style={{
                  left: `${(x0 / width) * 100}%`,
                  width: `${(stageWidth / width) * 100}%`,
                  "--bkm-fi": index,
                } as CSSProperties}
              >
                <span
                  className={styles.stageLabelTop}
                  style={{ height: `${(labelTopHeight / svgHeight) * 100}%` }}
                >
                  {stage.label}
                </span>
                <div
                  className={styles.stageMetricsCenter}
                  style={{ top: `${(hCy / svgHeight) * 100}%` }}
                >
                  <strong className={`${styles.value} ${isEmpty ? styles.valueMuted : ""}`}>
                    {valueText}
                  </strong>
                  <span className={styles.pill}>{shareText}</span>
                </div>
              </div>
            );
          }

          const y0 = vPaddingY + index * (vStageHeight + stageGap);
          return (
            <div
              key={stage.label}
              data-active={isActive ? "true" : undefined}
              className={`${styles.stageOverlay} ${styles.stageOverlayVertical}`}
              style={{
                top: `${(y0 / svgHeight) * 100}%`,
                height: `${(vStageHeight / svgHeight) * 100}%`,
                "--bkm-fi": index,
              } as CSSProperties}
            >
              <span className={styles.stageLabelInline}>{stage.label}</span>
              <div className={styles.stageMetricsRow}>
                <strong className={`${styles.value} ${isEmpty ? styles.valueMuted : ""}`}>
                  {valueText}
                </strong>
                <span className={styles.pill}>{shareText}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
