"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import { heatRampColors } from "@/components/Charts/theme";
import { useMemo, type CSSProperties } from "react";
import { CalendarCheck, Clock, Inbox, LogOut, ShieldAlert, UserCheck, UserPlus, UserX, Users, Database } from "lucide-react";
import NucleusChart from "@/components/Charts/NucleusChart";
import { NUCLEUS_COLORS, chartTokenColors } from "@/components/Charts/theme";
import { useHRMS } from "@/context/HRMSContext";
import { useTranslation } from "@/context/I18nContext";
import { launchAction } from "@/lib/action-launcher";
import { useCockpit } from "@/lib/cockpits/use-cockpit";
import type { HrOperationsConsolePayload, SlaState } from "@/lib/cockpits/hr-operations-console-types";
import type { Source } from "@/lib/cockpits/source-types";
import { ChartCard, CockpitError, CockpitLoading, KpiTile, PartialNotice, formatNumber, useT } from "../cockpit/CockpitParts";
import shared from "../DashboardShared.module.css";
import HROpsApprovalQueue from "./HROpsApprovalQueue";
import LeaveReportCard from "../cockpit/LeaveReportCard";
import styles from "./HROpsConsole.module.css";
import own from './HROpsConsole.module.css';

/**
 * HR Operations Console (S2). Every figure comes from GET /api/v1/cockpits/hr-operations-console and the approval
 * queue from GET /api/v1/workspace/approvals. A card whose data the platform does not hold says so instead of
 * showing a number. Chart styles are the console's existing ones.
 */

type Palette = Record<"teal" | "sky" | "amber" | "coral" | "violet" | "slate", string>;
type TokenColors = { textPrimary: string; textMuted: string; lineMuted: string; surface: string };
type Payload = HrOperationsConsolePayload & { cockpit?: { label: string } };
type Translate = ReturnType<typeof useT>;

const NS = "components.Dashboard.Views.HROpsConsole";
/** Existing absence heat ramp of this console (cool → hot), kept as the default chart style. */
/** Monday 1 Jan 2024, used only to ask Intl for localized weekday names Monday → Sunday. */
const MONDAY_UTC = Date.UTC(2024, 0, 1);

const SLA_PILL: Record<SlaState, string | undefined> = { breached: shared.pillCoral, due_today: shared.pillAmber, within: shared.pillTeal, unknown: shared.pillSlate };

function unavailable(message: string): Source<null> {
  return { value: null, available: false, message };
}

function slug(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

function funnelOption(stages: Array<{ name: string; value: number; color: string }>, C: TokenColors, tooltip: (name: string, value: number, index: number) => string) {
  return {
    tooltip: { trigger: "item", confine: true, formatter: (p: { name: string; value: number; dataIndex: number }) => tooltip(p.name, p.value, p.dataIndex) },
    series: [{
      name: "pipeline", type: "funnel", left: "4%", top: 10, bottom: 10, width: "92%", min: 0, max: Math.max(1, ...stages.map((s) => s.value)),
      minSize: "36%", maxSize: "100%", sort: "descending", gap: 4,
      label: { show: true, position: "inside", formatter: "{c}", color: C.surface, fontWeight: 800, fontSize: 12 },
      itemStyle: { borderColor: C.surface, borderWidth: 2 },
      emphasis: { label: { fontSize: 13, fontWeight: 900 } },
      data: stages.map((s) => ({ value: s.value, name: s.name, itemStyle: { color: s.color } })),
    }],
  };
}

function heatmapOption(d: Payload["absenceDensity"]["value"], days: string[], C: TokenColors, cell: (week: string, day: string, value: number) => string) {
  // Weeks across, weekdays down: the console's existing calendar orientation.
  const cells = d.values.flatMap((row, w) => row.map((value, day) => (value === null ? null : [w, day, value]))).filter((c): c is number[] => c !== null);
  const max = Math.max(1, ...cells.map((c) => c[2] ?? 0));
  return {
    tooltip: { position: "top", formatter: (p: { value: number[] }) => cell(d.rows[p.value[0] ?? 0] ?? "", days[p.value[1] ?? 0] ?? "", p.value[2] ?? 0) },
    grid: { top: 15, bottom: 25, left: 45, right: 15 },
    xAxis: { type: "category", data: d.rows, axisLabel: { color: C.textMuted, fontSize: 12.5 }, splitArea: { show: false } },
    yAxis: { type: "category", data: days, axisLabel: { color: C.textPrimary, fontSize: 12.5 }, splitArea: { show: false } },
    visualMap: { min: 0, max, show: false, inRange: { color: heatRampColors(5).ramp } },
    series: [{ type: "heatmap", data: cells, itemStyle: { borderRadius: 2, borderColor: C.surface, borderWidth: 2 } }],
  };
}

function categoryOption(bars: Array<{ label: string; value: number }>, C: TokenColors, P: Palette, tooltip: (label: string, value: number) => string) {
  const sorted = [...bars].sort((a, b) => a.value - b.value);
  const ramp = [P.slate, P.sky, P.sky, P.amber, P.amber, P.teal];
  const colorAt = (index: number) => ramp[Math.min(ramp.length - 1, Math.max(0, ramp.length - (sorted.length - index)))] ?? P.teal;
  return {
    tooltip: { trigger: "axis", formatter: (p: Array<{ name: string; value: number }>) => tooltip(p[0]?.name ?? "", p[0]?.value ?? 0) },
    grid: { left: "30%", right: "12%", top: 10, bottom: 20 },
    xAxis: { type: "value", axisLabel: { color: C.textMuted }, splitLine: { lineStyle: { color: C.lineMuted } } },
    yAxis: { type: "category", data: sorted.map((b) => b.label), axisLabel: { color: C.textPrimary, fontSize: 12.5 } },
    series: [{
      type: "bar", barWidth: 12,
      data: sorted.map((b, i) => ({ value: b.value, itemStyle: { color: colorAt(i) } })),
      label: { show: true, position: "right", formatter: "{c}", color: C.textPrimary, fontSize: 12.5, fontWeight: 600 },
    }],
  };
}

type TodaySource = Payload["workforceToday"];

/** One KPI tile value from the "today" view, or that view's own unavailable reason. */
function todayKpi(view: TodaySource, pick: (value: NonNullable<TodaySource["value"]>) => number | null, origin: string): Source<number | null> {
  if (!view.available || !view.value) return { value: null, available: false, message: view.message };
  return { value: pick(view.value), available: true, origin };
}

function TodayKpis({ t, view }: { t: Translate; view: TodaySource }) {
  const of = (key: string, fallback: string, params?: Record<string, string | number>) => t(`${NS}.${key}`, fallback, params ?? {});
  const total = view.value?.activeHeadcount ?? 0;
  return (
    <div className={shared.kpiRow}>
      <KpiTile of={total || null} glyph="person" icon={<UserCheck size={18} />} label={of("text_kpi_present", "Present today")} source={todayKpi(view, (v) => v.presentToday, of("text_src_present", "Attendance recorded today, of {total} active", { total }))} />
      <KpiTile of={total || null} glyph="person" icon={<CalendarCheck size={18} />} tone="sky" label={of("text_kpi_on_leave", "On leave")} source={todayKpi(view, (v) => v.onLeaveToday, of("text_src_on_leave", "Approved leave covering today"))} />
      <KpiTile of={total || null} glyph="person" icon={<UserX size={18} />} label={of("text_kpi_absent", "Absent, no record")} source={todayKpi(view, (v) => v.absentNoRecord, of("text_src_absent", "Active, not on leave, no attendance in yet"))} />
      <KpiTile glyph="person" icon={<UserPlus size={18} />} tone="sky" label={of("text_kpi_joining", "Joining this week")} source={todayKpi(view, (v) => v.joiningThisWeek, of("text_src_joining", "Joining dates from Monday to Sunday"))} />
      <KpiTile glyph="person" icon={<LogOut size={18} />} label={of("text_kpi_exits", "Exits in notice")} source={todayKpi(view, (v) => v.exitsInNotice, of("text_src_exits", "Exit cases with a last working day ahead"))} />
      <KpiTile icon={<Database size={18} />} tone="sky" label={of("text_kpi_completeness", "Data completeness")} unit="%" digits={1} source={todayKpi(view, (v) => v.completenessPercent, of("text_src_completeness", "Required employee-master fields filled"))} />
    </div>
  );
}

function RenewalsList({ t, view, locale }: { t: Translate; view: TodaySource; locale: string }) {
  const items = view.value?.renewals ?? [];
  if (items.length === 0) return <div className={styles.empty}>{t(`${NS}.text_renewals_empty`, "Nothing expires in the next 90 days.")}</div>;
  const date = new Intl.DateTimeFormat(locale || undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return (
    <ul className={styles.renewals}>
      {items.map((item) => {
        const tone = item.daysLeft < 0 ? shared.pillCoral : item.daysLeft <= 15 ? shared.pillCoral : item.daysLeft <= 30 ? shared.pillAmber : shared.pillTeal;
        const countdown = item.daysLeft < 0
          ? t(`${NS}.text_expired_ago`, "Expired {days} d ago", { days: Math.abs(item.daysLeft) })
          : item.daysLeft === 0 ? t(`${NS}.text_expires_today`, "Expires today") : t(`${NS}.text_expires_in`, "Expires in {days} d", { days: item.daysLeft });
        return (
          <li key={`${item.kind}-${item.subject}-${item.expiresOn}`} className={styles.renewal}>
            <span className={styles.renewalText}>
              <span className={styles.primaryText} title={item.subject}>{item.subject}</span>
              <span className={styles.secondaryText}>{t(`${NS}.text_renewal_${item.kind}`, item.kind)}{item.detail ? ` · ${item.detail}` : ""} · {date.format(new Date(`${item.expiresOn}T00:00:00Z`))}</span>
            </span>
            <span className={`${shared.pillBadge} ${tone}`}>{countdown}</span>
          </li>
        );
      })}
    </ul>
  );
}

function MomentsList({ t, view, locale }: { t: Translate; view: TodaySource; locale: string }) {
  const items = view.value?.moments ?? [];
  if (items.length === 0) return <div className={styles.empty}>{t(`${NS}.text_moments_empty`, "No birthdays, anniversaries, confirmations or returns this week.")}</div>;
  const date = new Intl.DateTimeFormat(locale || undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return (
    <ul className={styles.moments}>
      {items.map((item) => (
        <li key={`${item.kind}-${item.name}-${item.date}`} className={styles.moment}>
          <span className={`${shared.pillBadge} ${styles[`moment_${item.kind}`] ?? ""}`}>{t(`${NS}.text_moment_${item.kind}`, item.kind)}</span>
          <span className={styles.primaryText}>{item.name}</span>
          <span className={styles.secondaryText}>
            {date.format(new Date(`${item.date}T00:00:00Z`))}
            {item.years !== null ? ` · ${t(`${NS}.text_years`, "{years} yr", { years: item.years })}` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** MainWorkspace passes `onNavigate`; this console links nowhere else yet, so it takes no props. */
export default function HROpsConsole() {
  const t = useT();
  const { locale } = useTranslation();
  const { theme } = useHRMS() as { theme: string };
  const P = NUCLEUS_COLORS as Palette;
  const C = useMemo<TokenColors>(() => {
    const base = chartTokenColors(theme) as Omit<TokenColors, "surface">;
    const surface = typeof window === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue("--card").trim();
    return { ...base, surface: surface || base.lineMuted };
  }, [theme]);
  const { state, reload } = useCockpit<Payload>("hr-operations-console");

  const days = useMemo(() => {
    const format = new Intl.DateTimeFormat(locale || undefined, { weekday: "short", timeZone: "UTC" });
    return Array.from({ length: 7 }, (_, i) => format.format(new Date(MONDAY_UTC + i * 86_400_000)));
  }, [locale]);

  const view = useMemo(() => {
    if (state.status !== "ready") return null;
    const d = state.data;
    const colors = [P.teal, P.sky, P.amber, P.violet, P.coral];
    const stages = d.onboardingFunnel.value.stages.map((s, i) => ({ name: t(`${NS}.text_stage_${slug(s.label)}`, s.label), value: s.value, color: colors[i % colors.length] ?? P.teal }));
    const rateAt = (i: number): number | null => {
      if (i === 0) return null;
      const previous = stages[i - 1]?.value ?? 0;
      return previous > 0 ? ((stages[i]?.value ?? 0) / previous) * 100 : null;
    };
    const first = stages[0]?.value ?? 0;
    const last = stages[stages.length - 1]?.value ?? 0;
    return {
      stages,
      rateAt,
      yieldPercent: first > 0 ? (last / first) * 100 : null,
      funnel: funnelOption(stages, C, (name, value, i) => {
        const rate = rateAt(i);
        return rate === null
          ? t(`${NS}.text_funnel_tip_first`, "{name}: {value}", { name, value: formatNumber(value, locale) })
          : t(`${NS}.text_funnel_tip`, "{name}: {value} ({rate}% of the previous stage)", { name, value: formatNumber(value, locale), rate: formatNumber(rate, locale, 1) });
      }),
      heat: heatmapOption(d.absenceDensity.value, days, C, (week, day, value) => t(`${NS}.text_heat_cell`, "{week}, {day}: {value, plural, one {# person-day} other {# person-days}} away", { week, day, value })),
      bars: categoryOption(d.helpdeskByCategory.value, C, P, (label, value) => t(`${NS}.text_bar_tip`, "{label}: {value, plural, one {# ticket} other {# tickets}}", { label, value })),
    };
  }, [state, C, P, t, locale, days]);

  if (state.status === "loading") return <CockpitLoading label={t(`${NS}.text_loading`, "Loading the HR Operations Console…")} />;
  if (state.status === "error") return <CockpitError message={state.message} forbidden={state.forbidden} onRetry={reload} />;
  const d = state.data;
  const kpi = d.kpis;
  const today = new Intl.DateTimeFormat(locale || undefined, { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d.today}T00:00:00.000Z`));
  const countOf = (source: Source<number | null>) => (source.available && typeof source.value === "number" ? formatNumber(source.value, locale) : t("common.not_available", "Not available"));

  return (
    <div className={shared.dashboardCanvas}>
      <div className={shared.scopeBar}>
        <div className={shared.scopeLeft}>
          <h2 className={shared.screenTitle}>{d.cockpit?.label ?? t(`${NS}.text_title`, "Operations Console")}</h2>
          <span className={shared.scopeMetadata}>{today}</span>
          <span className={`${shared.pillBadge} ${shared.pillAmber}`}>{t(`${NS}.text_pill_queue`, "Awaiting action: {count}", { count: countOf(kpi.pendingApprovals) })}</span>
          <span className={`${shared.pillBadge} ${shared.pillCoral}`}>{t(`${NS}.text_pill_breach`, "Past due: {count}", { count: countOf(kpi.breachedItems) })}</span>
          <span className={`${shared.pillBadge} ${shared.pillTeal}`}>{t(`${NS}.text_pill_ready`, "Day-1 ready: {count}", { count: countOf(kpi.dayOneReady) })}</span>
        </div>
        <div className={shared.scopeRight}>
          <button data-intent="primary" type="button" className={`${shared.scopeBtn} ${shared.scopeBtnPrimary}`} onClick={() => launchAction("employee")}>
            <UserPlus size={14} aria-hidden="true" />{t(`${NS}.text_new_joiner`, "New joiner")}
          </button>
        </div>
      </div>

      <div className={shared.kpiRow}>
        <KpiTile icon={<Inbox size={18} />} label={t(`${NS}.text_kpi_pending`, "Items awaiting action")} metricKey="pendingApprovals" source={kpi.pendingApprovals} />
        <KpiTile icon={<ShieldAlert size={18} />} tone="sky" label={t(`${NS}.text_kpi_breached`, "Past their own due date")} metricKey="breachedItems" source={kpi.breachedItems} />
        <KpiTile icon={<Clock size={18} />} label={t(`${NS}.text_kpi_oldest`, "Oldest waiting item")} metricKey="oldestQueueAgeDays" source={kpi.oldestQueueAgeDays} unit={t(`${NS}.text_unit_days`, " d")} digits={1} />
        <KpiTile glyph="person" icon={<Users size={18} />} tone="sky" label={t(`${NS}.text_kpi_ready`, "Day-1 ready joiners")} metricKey="dayOneReady" source={kpi.dayOneReady} />
      </div>
      <TodayKpis t={t} view={d.workforceToday} />
      <PartialNotice sources={d.unavailableSources} />

      <div className={shared.grid12}>
        <ChartCard span={12} title={t(`${NS}.text_card_anomaly`, "Operational anomalies")} subtitle={t(`${NS}.text_card_anomaly_sub`, "Exceptions in payroll, attendance and leave that need a person")} source={d.workforceToday} minHeight={110}>
          <ul className={styles.anomalies}>
            {(d.workforceToday.value?.anomalies ?? []).map((item) => (
              <li key={item.kind} className={`${styles.anomaly} ${item.count > 0 ? styles.anomalyActive : ""}`}>
                <strong>{formatNumber(item.count, locale)}</strong>
                <span>{t(`${NS}.text_anomaly_${item.kind}`, item.kind)}</span>
              </li>
            ))}
          </ul>
        </ChartCard>

        <HROpsApprovalQueue span={6} />

        <ChartCard span={6} title={t(`${NS}.text_card_ageing`, "Queue ageing and due dates")} subtitle={d.approvals.value.queues.length > 0 ? t(`${NS}.text_card_ageing_sub`, "Oldest first · {queues}", { queues: d.approvals.value.queues.join(", ") }) : undefined} source={d.approvals}>
          {d.approvals.value.items.length === 0 ? <div className={styles.empty}>{t(`${NS}.text_ageing_empty`, "Nothing is waiting in the queues you can see.")}</div> : (
            <PagedRows rows={d.approvals.value.items}>{(pageRows, pager) => (<><div className={styles.scroll}>
              <table className={shared.dataTable}>
                <thead><tr><th>{t(`${NS}.text_col_request`, "Request")}</th><th>{t(`${NS}.text_col_queue`, "Queue")}</th><th>{t(`${NS}.text_col_age`, "Age")}</th><th>{t(`${NS}.text_col_due`, "Due")}</th></tr></thead>
                <tbody>
                  {pageRows.map((item) => (
                    <tr key={item.id}>
                      <td><div className={styles.primaryText}>{item.requester}</div><div className={styles.secondaryText}>{item.type} · {item.reference}</div></td>
                      <td>{item.queue}</td>
                      <td title={item.ageDays === null ? t(`${NS}.text_no_age`, "This source records no submission timestamp.") : undefined}>
                        {item.ageDays === null ? t("common.not_available", "Not available") : t(`${NS}.text_age_days`, "{days, plural, one {# day} other {# days}}", { days: item.ageDays })}
                      </td>
                      <td title={item.dueBasis}><span className={`${shared.pillBadge} ${SLA_PILL[item.sla] ?? ""}`}>{t(`${NS}.text_sla_${item.sla}`, { breached: "Past due", due_today: "Due today", within: "Within date", unknown: "No due date" }[item.sla])}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>{pager}</>)}</PagedRows>
          )}
          <p className={styles.note}>{d.approvals.value.ageingNote}</p>
        </ChartCard>

        <ChartCard span={4} title={t(`${NS}.text_card_onboarding`, "Onboarding pipeline")} subtitle={t(`${NS}.text_card_onboarding_sub`, "Each stage is a subset of the one above it")} source={d.onboardingFunnel}
          tools={view?.yieldPercent != null ? <span className={`${shared.pillBadge} ${shared.pillTeal}`}>{t(`${NS}.text_yield_pill`, "{rate}% yield", { rate: formatNumber(view.yieldPercent, locale, 1) })}</span> : undefined}>
          {!view || view.stages.length === 0 ? <div className={styles.empty}>{t(`${NS}.text_onboarding_empty`, "No onboarding has been raised yet.")}</div> : (
            <>
              <div className={styles.funnelLayout}>
                <NucleusChart option={view.funnel} className={own.dynHeightWidth}  />
                <ul className={styles.stageList}>
                  {view.stages.map((stage, i) => {
                    const rate = view.rateAt(i);
                    return (
                      <li key={stage.name} className={styles.stage}>
                        <span className={styles.stageName}><span className={styles.dot} style={{ "--dot": stage.color } as CSSProperties} aria-hidden="true" /><span>{stage.name}</span></span>
                        <span className={styles.stageValue}><strong>{formatNumber(stage.value, locale)}</strong>{rate !== null && <span>{t(`${NS}.text_stage_rate`, "({rate}%)", { rate: formatNumber(rate, locale, 1) })}</span>}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
              <div className={styles.yield}>
                <span>{t(`${NS}.text_yield_label`, "{from} to {to}", { from: view.stages[0]?.name ?? "", to: view.stages[view.stages.length - 1]?.name ?? "" })}</span>
                <strong>{t(`${NS}.text_yield_value`, "{to} / {from}", { to: formatNumber(view.stages[view.stages.length - 1]?.value ?? 0, locale), from: formatNumber(view.stages[0]?.value ?? 0, locale) })}</strong>
              </div>
            </>
          )}
          <p className={styles.note}>{d.onboardingFunnel.value.note}</p>
        </ChartCard>

        <ChartCard span={4} title={t(`${NS}.text_card_helpdesk_sla`, "Helpdesk SLA performance")} source={unavailable(t(`${NS}.text_na_helpdesk_sla`, "First-response, resolution and reopen times are not recorded on helpdesk tickets, so no SLA rate can be measured."))}>
          {null}
        </ChartCard>

        <ChartCard span={4} title={t(`${NS}.text_card_categories`, "Requests by category")} subtitle={t(`${NS}.text_card_categories_sub`, "Every recorded helpdesk ticket")} source={d.helpdeskByCategory}>
          {!view || d.helpdeskByCategory.value.length === 0 ? <div className={styles.empty}>{t(`${NS}.text_categories_empty`, "No categorised tickets yet.")}</div> : <NucleusChart option={view.bars} className={own.dynHeightWidth2}  />}
        </ChartCard>

        <LeaveReportCard span={12} />


        <ChartCard span={6} title={t(`${NS}.text_card_absence`, "Absence density calendar")} subtitle={t(`${NS}.text_card_absence_sub`, "Person-days of approved leave by week and weekday")} source={d.absenceDensity}>
          {!view || d.absenceDensity.value.rows.length === 0 ? <div className={styles.empty}>{t(`${NS}.text_absence_empty`, "No approved leave falls in this window.")}</div> : <NucleusChart option={view.heat} className={own.dynHeightWidth3}  />}
          <p className={styles.note}>{d.absenceDensity.value.note}</p>
        </ChartCard>

        <ChartCard span={6} title={t(`${NS}.text_card_renewals`, "Documents and statutory renewals")} subtitle={t(`${NS}.text_card_renewals_sub`, "Visas, work permits and documents expiring in the next 90 days")} source={d.workforceToday}>
          <RenewalsList t={t} view={d.workforceToday} locale={locale} />
        </ChartCard>

        <ChartCard span={12} title={t(`${NS}.text_card_moments`, "This week's people moments")} subtitle={t(`${NS}.text_card_moments_sub`, "Birthdays, work anniversaries, confirmations and returns from leave")} source={d.workforceToday} minHeight={140}>
          <MomentsList t={t} view={d.workforceToday} locale={locale} />
        </ChartCard>
      </div>
    </div>
  );
}
