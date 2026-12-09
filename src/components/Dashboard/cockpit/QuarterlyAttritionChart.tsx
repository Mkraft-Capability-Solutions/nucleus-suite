"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { BarChart3 } from "lucide-react";
import NucleusChart from "@/components/Charts/NucleusChart";
import { useTranslation } from "@/context/I18nContext";
import { assignDepartmentIcons } from "@/lib/cockpits/department-icons";
import type { QuarterlyAttrition, ThresholdBar } from "@/lib/cockpits/people-command-centre-types";
import { formatNumber, useT } from "./CockpitParts";
import styles from "./QuarterlyAttritionChart.module.css";

/** Layout of the stacked column chart (px). Defined once; the legend leaders are computed from the same numbers. */
const LAYOUT = {
  height: 300,
  /** Legend column width: a share of the container, clamped. */
  legendShare: 0.3,
  legendMin: 200,
  legendMax: 260,
  /** Plot side gutters on phones and narrow cards. */
  compactGridLeft: 28,
  compactGridRight: 6,
  gridLeft: 40,
  gridRight: 20,
  gridTop: 30,
  gridBottom: 32,
  /** Share of each category band occupied by its column. */
  barShare: 0.5,
  /** Smallest segment height that still prints its count. */
  minLabelHeight: 16,
  /** Minimum vertical gap between legend rows. */
  legendGap: 36,
  /** Legend badge: left inset and diameter (matches the CSS module). */
  badgeInset: 22,
  badgeSize: 26,
  leaderDot: 2.5,
  /** Below this container width the legend moves under the chart (phones, narrow cards). */
  compactBelow: 640,
} as const;
/** Series colour tokens ordered for maximum separation between neighbouring segments (blue, amber, green, rose, violet, cyan, orange, fuchsia, slate, ink). */
const SERIES_TOKENS = ["--hue-1", "--hue-4", "--hue-3", "--hue-5", "--hue-2", "--hue-6", "--hue-8", "--hue-7", "--text-2", "--text"] as const;
const NS = "components.Dashboard.Views.PeopleCommandCentre";

type TokenColors = { textPrimary: string; textMuted: string; lineMuted: string };
type ThemeTokens = { hues: string[]; onHue: string };

/** Reads the per-module hue tokens and the card surface (used as text on a hue) for the active theme. */
function readThemeTokens(): ThemeTokens {
  if (typeof window === "undefined") return { hues: [], onHue: "" };
  const style = getComputedStyle(document.documentElement);
  const hues = SERIES_TOKENS.map((name) => style.getPropertyValue(name).trim()).filter(Boolean);
  return { hues, onHue: style.getPropertyValue("--card").trim() };
}

/** Axis maximum rounded up to a 1/2/5 × 10ⁿ step so gridlines fall on whole counts. */
export function niceAxis(value: number): { max: number; interval: number } {
  if (value <= 0) return { max: 4, interval: 1 };
  const rough = value / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? rough;
  const interval = Math.max(1, Math.ceil(step));
  return { max: Math.ceil(value / interval) * interval, interval };
}

/**
 * Stacked column chart of dated exits per calendar quarter, one segment per department, with a
 * vertical icon legend tied to the latest column by dotted leaders (legend below as a 2-column grid on phones).
 */
export default function QuarterlyAttritionChart({ data, rates, colors, theme }: {
  data: QuarterlyAttrition; rates: ThresholdBar[]; colors: TokenColors; theme: string;
}) {
  const t = useT();
  const { locale } = useTranslation();
  const frameRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [tokens, setTokens] = useState<ThemeTokens>({ hues: [], onHue: "" });

  useEffect(() => {
    const node = frameRef.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Theme tokens change when the theme does; read them after the theme attribute is applied.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setTokens(readThemeTokens()));
    return () => cancelAnimationFrame(frame);
  }, [theme]);

  const model = useMemo(() => {
    const yearFormat = new Intl.NumberFormat(locale || undefined, { useGrouping: false });
    const labels = data.quarters.map((q) => t(`${NS}.text_quarter_label`, "Q{quarter} {year}", { quarter: formatNumber(q.quarter, locale), year: yearFormat.format(q.year) }));
    const totals = data.quarters.map((_, q) => data.counts.reduce((sum, row) => sum + (row[q] ?? 0), 0));
    const grandTotal = totals.reduce((a, b) => a + b, 0);
    const rateOf = new Map(rates.map((bar) => [bar.label, bar.value]));
    return { labels, totals, grandTotal, rateOf, ...niceAxis(Math.max(0, ...totals)) };
  }, [data, rates, locale, t]);

  const hueOf = useMemo(() => (index: number) => tokens.hues[index % Math.max(1, tokens.hues.length)] ?? colors.textMuted, [tokens, colors]);
  const icons = useMemo(() => assignDepartmentIcons(data.departments), [data.departments]);
  const desktop = width >= LAYOUT.compactBelow;
  const legendWidth = Math.min(LAYOUT.legendMax, Math.max(LAYOUT.legendMin, width * LAYOUT.legendShare));
  const gridLeft = desktop ? LAYOUT.gridLeft : LAYOUT.compactGridLeft;
  const gridRight = desktop ? LAYOUT.gridRight : LAYOUT.compactGridRight;
  const height = desktop ? Math.max(LAYOUT.height, LAYOUT.gridTop + LAYOUT.gridBottom + data.departments.length * LAYOUT.legendGap) : LAYOUT.height;
  const plotWidth = (desktop ? width - legendWidth : width) - gridLeft - gridRight;
  const plotHeight = height - LAYOUT.gridTop - LAYOUT.gridBottom;

  const option = useMemo(() => {
    const { labels, totals, rateOf, max, interval } = model;
    return {
      animationDuration: 500,
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (params: Array<{ dataIndex: number }>) => {
          const q = params[0]?.dataIndex ?? 0;
          const rows = [...data.departments].reverse().map((department) => [department, data.departments.indexOf(department)] as const).map(([department, d]) => {
            const rate = rateOf.get(department);
            const count = data.counts[d]?.[q] ?? 0;
            return rate === undefined
              ? t(`${NS}.text_quarter_tip_row`, "{department}: {count} exits", { department, count })
              : t(`${NS}.text_quarter_tip_row_rate`, "{department}: {count} exits · {rate}% annualised", { department, count, rate: formatNumber(rate, locale, 1) });
          });
          return [`<strong>${labels[q] ?? ""}</strong>`, ...rows, t(`${NS}.text_quarter_total`, "Total: {count} exits", { count: totals[q] ?? 0 })].join("<br/>");
        },
      },
      grid: { containLabel: false, left: gridLeft, right: gridRight, top: LAYOUT.gridTop, bottom: LAYOUT.gridBottom },
      xAxis: { type: "category", data: labels, axisTick: { show: false }, axisLine: { lineStyle: { color: colors.lineMuted } }, axisLabel: { color: colors.textMuted, fontSize: 12.5, interval: 0 } },
      yAxis: { type: "value", min: 0, max, interval, axisLabel: { color: colors.textMuted, fontSize: 12.5 }, splitLine: { lineStyle: { color: colors.lineMuted } } },
      series: [...data.departments.map((department, d) => ({
        name: department,
        type: "bar",
        stack: "exits",
        barWidth: `${LAYOUT.barShare * 100}%`,
        itemStyle: { color: hueOf(d), borderColor: tokens.onHue, borderWidth: 1 },
        emphasis: { focus: "series" },
        label: {
          show: true,
          position: "inside",
          color: tokens.onHue,
          fontSize: 12.5,
          fontWeight: 700,
          formatter: (p: { value: number }) => (p.value > 0 && (p.value / max) * plotHeight >= LAYOUT.minLabelHeight ? formatNumber(p.value, locale) : ""),
        },
        data: data.counts[d] ?? [],
      })),
    ],
    };
  }, [model, data, colors, tokens, hueOf, locale, plotHeight, gridLeft, gridRight, t]);

  const frameStyle = { "--qa-height": `${height}px`, "--qa-badge": `${LAYOUT.badgeSize}px`, "--qa-legend-width": desktop ? `${legendWidth}px` : "0px" } as CSSProperties;

  if (data.departments.length === 0 || model.grandTotal === 0) {
    return (
      <div className={styles.empty} role="note" style={frameStyle}>
        <BarChart3 size={18} aria-hidden="true" />
        <p>{t(`${NS}.text_quarter_empty`, "No exits with a last working day fall in the last {count} quarters.", { count: data.quarters.length })}</p>
      </div>
    );
  }

  // Leader targets: the middle of each department's segment in the latest column; departments absent from it get no leader.
  const last = data.quarters.length - 1;
  const yOf = (value: number) => LAYOUT.gridTop + plotHeight * (1 - value / model.max);
  const lastColumn = data.departments.map((_, d) => data.counts[d]?.[last] ?? 0);
  const targets = lastColumn.map((value, d) => yOf(lastColumn.slice(0, d).reduce((a, b) => a + b, 0) + value / 2));
  // Legend rows follow the stack order, top segment first, evenly spaced over the plot height.
  const rowGap = Math.max(LAYOUT.legendGap, data.departments.length > 1 ? plotHeight / data.departments.length : LAYOUT.legendGap);
  const legendY = data.departments.map((_, d) => LAYOUT.gridTop + rowGap * (data.departments.length - 1 - d + 0.5));
  const band = plotWidth / Math.max(1, data.quarters.length);
  const barRight = gridLeft + band * (last + 0.5) + (band * LAYOUT.barShare) / 2;
  const legendLeft = width - legendWidth;
  const badgeLeft = legendLeft + LAYOUT.badgeInset;
  const elbow = legendLeft + LAYOUT.badgeInset / 2;

  const summary = t(`${NS}.text_quarter_summary`, "{total} exits over the last {count} quarters across {departments} departments.", { total: model.grandTotal, count: data.quarters.length, departments: data.departments.length });

  return (
    <figure className={styles.figure} aria-label={summary}>
      <div ref={frameRef} className={`${styles.frame} ${desktop ? "" : styles.compact}`} style={frameStyle}>
        <div className={styles.plot} aria-hidden="true">
          {width > 0 && model.totals.map((total, q) => (
            <span key={model.labels[q]} className={styles.total} style={{ "--qa-x": `${gridLeft + band * (q + 0.5)}px`, "--qa-y": `${yOf(total)}px` } as CSSProperties}>
              {formatNumber(total, locale)}
            </span>
          ))}
          {width > 0 && tokens.hues.length > 0 && <NucleusChart option={option} height={height} />}
        </div>
        {desktop && (
          <svg className={styles.leaders} width={width} height={height} aria-hidden="true">
            {data.departments.map((department, d) => (lastColumn[d] ?? 0) > 0 && (
              <g key={department} style={{ "--qa-hue": hueOf(d) } as CSSProperties}>
                <polyline className={styles.leader} points={`${barRight},${targets[d]} ${elbow},${targets[d]} ${badgeLeft},${legendY[d]}`} />
                <circle className={styles.leaderDot} cx={barRight} cy={targets[d]} r={LAYOUT.leaderDot} />
              </g>
            ))}
          </svg>
        )}
        <ul className={styles.legend} aria-hidden="true">
          {[...data.departments].reverse().map((department) => {
            const d = data.departments.indexOf(department);
            const Icon = icons[d] ?? icons[0];
            if (!Icon) return null;
            return (
              <li key={department} className={styles.legendItem} style={{ "--qa-y": `${legendY[d]}px`, "--qa-hue": hueOf(d) } as CSSProperties}>
                <span className={styles.badge}><Icon size={LAYOUT.badgeSize / 2} strokeWidth={2.2} /></span>
                <span className={styles.name} title={department}>{department}</span>
              </li>
            );
          })}
        </ul>
      </div>
      <figcaption className={styles.srOnly}>{summary}</figcaption>
      <table className={styles.srOnly}>
        <caption>{t(`${NS}.text_quarter_table_caption`, "Exits per quarter by department")}</caption>
        <thead>
          <tr><th scope="col">{t(`${NS}.text_quarter_col_department`, "Department")}</th>{model.labels.map((label) => <th key={label} scope="col">{label}</th>)}</tr>
        </thead>
        <tbody>
          {data.departments.map((department, d) => (
            <tr key={department}><th scope="row">{department}</th>{(data.counts[d] ?? []).map((count, q) => <td key={model.labels[q]}>{formatNumber(count, locale)}</td>)}</tr>
          ))}
          <tr><th scope="row">{t(`${NS}.text_quarter_col_total`, "Total")}</th>{model.totals.map((count, q) => <td key={model.labels[q]}>{formatNumber(count, locale)}</td>)}</tr>
        </tbody>
      </table>
    </figure>
  );
}
