"use client";

import { useMemo } from "react";
import { Download, ExternalLink } from "lucide-react";
import NucleusChart from "@/components/Charts/NucleusChart";
import { chartTokenColors } from "@/components/Charts/theme";
import { useHRMS } from "@/context/HRMSContext";
import { useTranslation } from "@/context/I18nContext";
import { LEAVE_REPORT_BUCKETS, leaveReportCsv, type LeaveReport, type LeaveReportBucket } from "@/lib/leave/leave-report";
import { useLeaveReport } from "@/modules/leave/data";
import { ChartCard, formatNumber, useT } from "./CockpitParts";
import styles from "./LeaveReportCard.module.css";

/**
 * Leave report widget: days of leave per month as vertical bars stacked by status (approved / pending / rejected),
 * from GET /api/v1/leave/report. "Open detailed report" jumps to the leave register (all requests); the CSV holds
 * the same monthly figures the chart shows.
 */

const NS = "components.Dashboard.cockpit.LeaveReportCard";
/** Months on the axis; the API clamps it. */
export const LEAVE_REPORT_MONTHS = 6;
/** Status → colour token, read from the active theme. */
const BUCKET_TOKEN: Record<LeaveReportBucket, string> = { approved: "--status-ok", pending: "--pending", rejected: "--flag" };

type Colors = { textPrimary: string; textMuted: string; lineMuted: string; buckets: Record<LeaveReportBucket, string> };

function readColors(theme: string): Colors {
  const base = chartTokenColors(theme) as Omit<Colors, "buckets">;
  const style = typeof window === "undefined" ? null : getComputedStyle(document.documentElement);
  const token = (name: string) => style?.getPropertyValue(name).trim() || base.textMuted;
  return { ...base, buckets: { approved: token(BUCKET_TOKEN.approved), pending: token(BUCKET_TOKEN.pending), rejected: token(BUCKET_TOKEN.rejected) } };
}

export function monthLabeller(locale: string) {
  const format = new Intl.DateTimeFormat(locale || undefined, { month: "short", year: "2-digit", timeZone: "UTC" });
  return (month: string) => format.format(new Date(`${month}-01T00:00:00Z`));
}

export function leaveReportOption(report: LeaveReport, C: Colors, names: Record<LeaveReportBucket, string>, monthLabel: (m: string) => string, days: (value: number) => string) {
  return {
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, confine: true, valueFormatter: (value: number) => days(value) },
    legend: { bottom: 0, textStyle: { color: C.textPrimary, fontSize: 12.5 }, itemWidth: 12, itemHeight: 12 },
    grid: { top: 16, left: 8, right: 8, bottom: 36, containLabel: true },
    xAxis: { type: "category", data: report.months.map((m) => monthLabel(m.month)), axisLabel: { color: C.textMuted, fontSize: 12.5 }, axisLine: { lineStyle: { color: C.lineMuted } }, axisTick: { show: false } },
    yAxis: { type: "value", minInterval: 1, axisLabel: { color: C.textMuted, fontSize: 12.5 }, splitLine: { lineStyle: { color: C.lineMuted, type: "dashed" } } },
    series: LEAVE_REPORT_BUCKETS.map((bucket) => ({
      name: names[bucket],
      type: "bar",
      stack: "days",
      barMaxWidth: 36,
      emphasis: { focus: "series" },
      itemStyle: { color: C.buckets[bucket] },
      data: report.months.map((m) => m[bucket]),
    })),
  };
}

function download(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function openDetailedReport() {
  window.dispatchEvent(new CustomEvent("nucleus:navigate_tab", { detail: "leave_report" }));
}

export default function LeaveReportCard({ span = 12 }: { span?: 6 | 8 | 12 }) {
  const t = useT();
  const { locale } = useTranslation();
  const { theme } = useHRMS() as { theme: string };
  const { data, error, isLoading, mutate } = useLeaveReport(LEAVE_REPORT_MONTHS);
  const of = (key: string, fallback: string, params?: Record<string, string | number>) => t(`${NS}.${key}`, fallback, params ?? {});
  const view = useMemo(() => {
    const label = (key: string, fallback: string, params?: Record<string, string | number>) => t(`${NS}.${key}`, fallback, params ?? {});
    const names: Record<LeaveReportBucket, string> = {
      approved: label("text_approved", "Approved"),
      pending: label("text_pending", "Pending"),
      rejected: label("text_rejected", "Rejected or cancelled"),
    };
    const monthLabel = monthLabeller(locale);
    const days = (value: number) => label("text_days", "{days, plural, one {# day} other {# days}}", { days: formatNumber(value, locale, value % 1 ? 1 : 0) });
    const option = data ? leaveReportOption(data, readColors(theme), names, monthLabel, days) : null;
    return { names, monthLabel, days, option };
  }, [data, theme, t, locale]);
  const { names, monthLabel, days, option } = view;

  const title = of("text_title", "Leave report");
  const subtitle = data
    ? of(data.scope === "self" ? "text_sub_self" : "text_sub", data.scope === "self" ? "Your leave days per month, last {months} months" : "Leave days per month by status, last {months} months", { months: data.months.length })
    : undefined;
  const hasLeave = Boolean(data && data.totals.requests > 0);
  const tools = (
    <div className={styles.tools}>
      <button type="button" className={styles.toolBtn} disabled={!hasLeave} onClick={() => data && download(leaveReportCsv(data, { month: of("text_csv_month", "Month"), approved: names.approved, pending: names.pending, rejected: names.rejected, requests: of("text_csv_requests", "Requests") }, monthLabel), `leave-report-${data.from}-${data.to}.csv`)}>
        <Download size={16} aria-hidden="true" /><span>{of("text_export", "Export CSV")}</span>
      </button>
      <button type="button" className={`${styles.toolBtn} ${styles.primary}`} onClick={openDetailedReport}>
        <ExternalLink size={16} aria-hidden="true" /><span>{of("text_open", "Open detailed report")}</span>
      </button>
    </div>
  );

  return (
    <ChartCard span={span} title={title} subtitle={subtitle} tools={tools} source={{ value: null, available: true }} minHeight={300}>
      {isLoading && !data ? <div className={styles.skeleton} role="status" aria-label={of("text_loading", "Loading the leave report…")} />
        : error ? (
          <div className={styles.state} role="alert">
            <p>{of("text_error", "The leave report could not be loaded.")}</p>
            <button type="button" className={styles.toolBtn} onClick={() => void mutate()}>{of("text_retry", "Try again")}</button>
          </div>
        ) : !data || !hasLeave ? <div className={styles.state}><p>{of("text_empty", "No leave was requested in this period.")}</p></div>
        : (
          <div className={styles.body}>
            <dl className={styles.totals}>
              {LEAVE_REPORT_BUCKETS.map((bucket) => (
                <div key={bucket} className={styles.total}>
                  <dt><span className={styles.swatch} data-bucket={bucket} aria-hidden="true" />{names[bucket]}</dt>
                  <dd>{days(data.totals[`${bucket}Days` as "approvedDays" | "pendingDays" | "rejectedDays"])}</dd>
                </div>
              ))}
              <div className={styles.total}>
                <dt>{of("text_requests", "Requests")}</dt>
                <dd>{formatNumber(data.totals.requests, locale)}</dd>
              </div>
            </dl>
            {option && <NucleusChart option={option} className={styles.chart} />}
            {/* Text alternative for the chart (WCAG 1.1.1). */}
            <table className={styles.srOnly}>
              <caption>{title}</caption>
              <thead><tr><th scope="col">{of("text_csv_month", "Month")}</th>{LEAVE_REPORT_BUCKETS.map((b) => <th key={b} scope="col">{names[b]}</th>)}</tr></thead>
              <tbody>{data.months.map((m) => <tr key={m.month}><th scope="row">{monthLabel(m.month)}</th>{LEAVE_REPORT_BUCKETS.map((b) => <td key={b}>{m[b]}</td>)}</tr>)}</tbody>
            </table>
          </div>
        )}
    </ChartCard>
  );
}
