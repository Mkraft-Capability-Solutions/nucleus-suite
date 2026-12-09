"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import useSWR from "swr";
import { ArrowDownRight, ArrowRight, ArrowUpRight, LayoutGrid, Megaphone, RotateCw, SlidersHorizontal, Star, X } from "lucide-react";
import type { Board, BoardId, FilterOptions } from "@/server/dashboards/types";
import { Alert, Button, ErrorState, PageHeader, Panel, Scope, Select, SkeletonRows, cx, ui } from "@/design/redesign/ui";
import PanelView from "./PanelView";
import SummaryBand from "./SummaryBand";
import { CustomiseQuickActions, QuickActionsBar, useQuickActions } from "@/modules/shell/QuickActions";
import { usePreference } from "@/modules/shell/quick-actions";
import { formatCompact, formatDate } from "./format";
import styles from "./Dashboards.module.css";
import { NavPageTitle } from "@/lib/nav-page-title";
import { useTranslation } from "@/context/I18nContext";
import NotAvailable from "@/components/Common/NotAvailable";
import { userErrorMessage } from "@/lib/errors/user-message";

/** The consoles, in menu order; their names and descriptions are locale keys `console_<id>_title` / `_description`. Who may open each is decided by the server (permissions) and the plan. */
export const CONSOLES: Array<{ id: BoardId; code: string }> = [
  { id: "s1", code: "S1" },
  { id: "s2", code: "S2" },
  { id: "s3", code: "S3" },
  { id: "s4", code: "S4" },
  { id: "s5", code: "S5" },
  { id: "s6", code: "S6" },
  { id: "s7", code: "S7" },
  { id: "s8", code: "S8" },
  { id: "s9", code: "S9" },
  { id: "s10", code: "S10" },
  { id: "s11", code: "S11" },
];

const BOARD_FILTERS: Record<BoardId, { workforce: boolean; period: boolean }> = {
  s1: { workforce: true, period: true }, s2: { workforce: true, period: false }, s3: { workforce: true, period: false },
  s4: { workforce: false, period: true }, s5: { workforce: false, period: false }, s6: { workforce: true, period: true },
  s7: { workforce: false, period: false }, s8: { workforce: false, period: false }, s9: { workforce: true, period: true },
  s10: { workforce: false, period: false }, s11: { workforce: false, period: false },
};

type Announcement = { id: string | number; title?: string; content?: string; author?: string; date?: string; pinned?: boolean };

type Props = {
  activeConsole: string | null | undefined;
  permittedConsoles: string[];
  onSelectConsole?: (code: string) => void;
  onNavigate?: (tab: string) => void;
  userName?: string;
  announcements?: Announcement[];
  onOpenAnnouncements?: () => void;
  /** The classic customisable widget dashboard, offered as "My widgets" where it applies. */
  personal?: ReactNode;
  /** Opens a navigation item (quick actions). */
  onOpenNav?: (navId: string) => void;
};

type Scope = "all" | "location" | "department" | "custom";

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store", credentials: "same-origin" });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(body?.error?.message ?? ""), { status: response.status });
  return body.data as T;
}

const NS = "modules.dashboards.DashboardWorkspace";

/** Consoles about the signed-in person's own employee record (s7 direct reports, s8 own records). */
const PERSONAL_CONSOLES: ReadonlySet<string> = new Set(["s7", "s8"]);

const GREETING_NS = "components.Dashboard.GreetingHero";

function greetingKey(hour: number): [string, string] {
  if (hour < 12) return ["text_good_morning", "Good morning, {name}"];
  if (hour < 17) return ["text_good_afternoon", "Good afternoon, {name}"];
  return ["text_good_evening", "Good evening, {name}"];
}

export default function DashboardWorkspace({ activeConsole, permittedConsoles, onSelectConsole, onNavigate, onOpenNav, userName, announcements = [], onOpenAnnouncements, personal }: Props) {
  const { t, locale } = useTranslation();
  const w = (key: string, params?: Record<string, string | number>) => t(NS, key, params);
  const errorText = (error: unknown) => (userErrorMessage(error));
  const consoleTitle = (id: string) => w(`console_${id}_title`);
  const [now] = useState(() => new Date());
  const [filters, setFilters] = useState({ location: "", department: "", months: "12" });
  const [scopePreset, setScopePreset] = useState<Scope>("all");
  const [moreFilters, setMoreFilters] = useState(false);
  const [view, setView] = useState<"console" | "widgets">("console");
  const [customising, setCustomising] = useState(false);
  const options = useSWR("/api/v1/dashboards/filters", (url: string) => getJson<FilterOptions & { boards: BoardId[]; mine?: { location: string | null; department: string | null } }>(url), { revalidateOnFocus: false });
  const quick = useQuickActions(onOpenNav ?? (() => {}));
  const defaultDashboard = usePreference<BoardId | null>("default_dashboard");

  // Consoles the shell allows (navigation, plan, persona) that the server also lets this role open.
  const allowed = useMemo(() => {
    const shell = new Set(permittedConsoles.map((code) => code.toLowerCase()));
    const server = options.data ? new Set(options.data.boards) : null;
    return CONSOLES.filter((console) => shell.has(console.id) && (!server || server.has(console.id)));
  }, [permittedConsoles, options.data]);

  const requested = String(activeConsole ?? "").toLowerCase();
  const current = allowed.find((console) => console.id === requested) ?? allowed[0] ?? null;
  const myDefault = defaultDashboard.value && allowed.some((console) => console.id === defaultDashboard.value) ? defaultDashboard.value : null;

  // Open the member's chosen default dashboard once per session (later choices in the picker win).
  useEffect(() => {
    if (!myDefault || !onSelectConsole) return;
    const key = "nucleus_default_dashboard_applied";
    try {
      if (sessionStorage.getItem(key) === myDefault) return;
      sessionStorage.setItem(key, myDefault);
    } catch { /* storage blocked: apply every time */ }
    if (current?.id !== myDefault) onSelectConsole(myDefault.toUpperCase());
  }, [myDefault, onSelectConsole, current?.id]);

  function chooseScope(next: Scope) {
    setScopePreset(next);
    const mine = options.data?.mine;
    if (next === "all") setFilters((value) => ({ ...value, location: "", department: "" }));
    if (next === "location") setFilters((value) => ({ ...value, location: mine?.location ?? "", department: "" }));
    if (next === "department") setFilters((value) => ({ ...value, location: "", department: mine?.department ?? "" }));
  }

  const query = new URLSearchParams();
  if (filters.location) query.set("location", filters.location);
  if (filters.department) query.set("department", filters.department);
  query.set("months", filters.months);
  const board = useSWR(current ? `/api/v1/dashboards/${current.id}?${query.toString()}` : null, (url: string) => getJson<Board>(url), {
    revalidateOnFocus: false, keepPreviousData: true,
  });

  // Previous figures stay on screen (dimmed) while the next ones load.
  const data = board.data;
  const currency = data?.scope.currency ?? "INR";
  // Only the filters a board actually applies are offered (attendance is always the last 30 days, payroll is per run).
  const filterSet = current ? BOARD_FILTERS[current.id] : { workforce: false, period: false };
  const usesFilters = filterSet.workforce || filterSet.period;
  const filtersActive = Boolean(filters.location || filters.department || filters.months !== "12");
  const firstName = (userName ?? "").split(" ")[0];

  const [greetKey, greetFallback] = greetingKey(now.getHours());
  const greetingText = t(`${GREETING_NS}.${greetKey}`, greetFallback, { name: firstName });

  const header = (
    <PageHeader
      eyebrow={[data?.scope.organisation, data?.scope.today ? formatDate(data.scope.today, locale) : null].filter(Boolean).join(" · ") || w("eyebrowFallback")}
      title={<NavPageTitle fallback={current ? consoleTitle(current.id) : greetingText} />}
      description={current ? w("headerDescription", { greeting: greetingText, description: w(`console_${current.id}_description`) }) : w("noDashboardForRole")}
      actions={
        <>
          {personal && (
            <div className={ui.pills} role="group" aria-label={w("viewLabel")}>
              <button type="button" className={ui.pill} aria-pressed={view === "console"} onClick={() => setView("console")}>{w("viewConsole")}</button>
              <button type="button" className={ui.pill} aria-pressed={view === "widgets"} onClick={() => setView("widgets")}><LayoutGrid size={14} aria-hidden="true" />{w("viewWidgets")}</button>
            </div>
          )}
          {allowed.length > 1 && view === "console" && (
            <div className={styles.consolePicker}>
              <Select label={w("dashboard")} compact value={current?.id ?? ""} onChange={(event) => { const next = allowed.find((console) => console.id === event.target.value); if (next) onSelectConsole?.(next.code); }}>
                {allowed.map((console) => <option key={console.id} value={console.id}>{w(console.id === myDefault ? "consoleOptionDefault" : "consoleOption", { code: console.code, title: consoleTitle(console.id) })}</option>)}
              </Select>
            </div>
          )}
          {allowed.length > 1 && view === "console" && current && (
            <Button
              icon={Star}
              aria-pressed={current.id === myDefault}
              className={current.id === myDefault ? styles.isDefault : undefined}
              onClick={() => void defaultDashboard.save(current.id === myDefault ? null : current.id)}
              title={current.id === myDefault ? w("defaultOnHint") : w("defaultOffHint")}
            >
              {current.id === myDefault ? w("myDefault") : w("makeDefault")}
            </Button>
          )}
          {view === "console" && current && <Button icon={RotateCw} onClick={() => void board.mutate()} loading={board.isValidating && !board.isLoading} aria-label={w("refreshAria")}>{w("refresh")}</Button>}
        </>
      }
    />
  );

  return (
    <Scope module="dashboards">
      <div className={ui.page}>
        {header}

        {view === "widgets" && personal ? (
          <>
            <Alert tone="info">{w("widgetsNotice")}</Alert>
            <div>{personal}</div>
          </>
        ) : !current ? (
          <Panel><p className={ui.pageDescription}>{w("noDashboards")}</p></Panel>
        ) : (
          <>
            {onOpenNav && <QuickActionsBar quick={quick} onCustomise={() => setCustomising(true)} />}

            {usesFilters && (
              <div className={styles.filterRow} role="group" aria-label={w("filtersLabel")}>
                {filterSet.workforce && (
                  <div className={ui.pills} role="group" aria-label={w("whoLabel")}>
                    <button type="button" className={ui.pill} aria-pressed={scopePreset === "all"} onClick={() => chooseScope("all")}>{w("wholeOrg")}</button>
                    {options.data?.mine?.location && <button type="button" className={ui.pill} aria-pressed={scopePreset === "location"} onClick={() => chooseScope("location")}>{w("myLocation")}</button>}
                    {options.data?.mine?.department && <button type="button" className={ui.pill} aria-pressed={scopePreset === "department"} onClick={() => chooseScope("department")}>{w("myDepartment")}</button>}
                  </div>
                )}
                {filterSet.period && (
                  <Select aria-label={w("period")} value={filters.months} onChange={(event) => setFilters({ ...filters, months: event.target.value })}>
                    <option value="1">{w("lastMonths", { count: 1 })}</option>
                    <option value="3">{w("lastMonths", { count: 3 })}</option>
                    <option value="6">{w("lastMonths", { count: 6 })}</option>
                    <option value="12">{w("lastMonths", { count: 12 })}</option>
                  </Select>
                )}
                {filterSet.workforce && !moreFilters && (
                  <Button variant="ghost" icon={SlidersHorizontal} onClick={() => setMoreFilters(true)}>{w("moreFilters")}</Button>
                )}
                {filterSet.workforce && moreFilters && (
                  <>
                    <Select aria-label={w("location")} value={filters.location} onChange={(event) => { setScopePreset("custom"); setFilters({ ...filters, location: event.target.value }); }}>
                      <option value="">{w("allLocations")}</option>
                      {(options.data?.locations ?? []).map((value) => <option key={value} value={value}>{value}</option>)}
                    </Select>
                    <Select aria-label={w("department")} value={filters.department} onChange={(event) => { setScopePreset("custom"); setFilters({ ...filters, department: event.target.value }); }}>
                      <option value="">{w("allDepartments")}</option>
                      {(options.data?.departments ?? []).map((value) => <option key={value} value={value}>{value}</option>)}
                    </Select>
                  </>
                )}
                {filtersActive && <Button variant="ghost" icon={X} onClick={() => { setFilters({ location: "", department: "", months: "12" }); setScopePreset("all"); setMoreFilters(false); }}>{w("clear")}</Button>}
                {data?.scope.employeesInScope !== null && data?.scope.employeesInScope !== undefined && (
                  <span className={styles.scopeNote} aria-live="polite">{w("scopeNote", { count: data.scope.employeesInScope })}</span>
                )}
              </div>
            )}

            {board.error && !data ? (
              <ErrorState message={errorText(board.error)} onRetry={() => void board.mutate()} />
            ) : !data ? (
              <div className={styles.loading}><Panel><SkeletonRows rows={2} columns={6} /></Panel><Panel><SkeletonRows rows={6} columns={4} /></Panel></div>
            ) : (
              <div className={cx(styles.board, board.isValidating && styles.refreshing)} aria-busy={board.isValidating}>
                {data.noticeCode === "not_linked" ? (
                  <div className={styles.notLinked} role="status">
                    <Alert tone="info">{w("notLinked")}</Alert>
                    {onSelectConsole && allowed.some((option) => option.id !== current?.id && !PERSONAL_CONSOLES.has(option.id)) && (
                      <nav aria-label={w("notLinkedConsoles")} className={styles.notLinkedActions}>
                        <span>{w("notLinkedConsoles")}</span>
                        {allowed.filter((option) => option.id !== current?.id && !PERSONAL_CONSOLES.has(option.id)).map((option) => (
                          <Button key={option.id} variant="secondary" onClick={() => onSelectConsole(option.id.toUpperCase())}>{consoleTitle(option.id)}</Button>
                        ))}
                      </nav>
                    )}
                  </div>
                ) : data.notice ? <Alert tone="info">{data.notice}</Alert> : null}
                {board.error && <Alert tone="warning">{w("staleFigures", { reason: errorText(board.error) })}</Alert>}

                {data.kpis.length > 0 && (
                  <ul className={styles.kpis} aria-label={w("keyFigures")}>
                    {data.kpis.map((kpi) => {
                      const value = kpi.value === null ? <NotAvailable /> : kpi.format === "text" ? String(kpi.value) : formatCompact(kpi.value as number, kpi.format, currency, locale);
                      const content = (
                        <>
                          <span className={styles.kpiLabel}>{kpi.label}</span>
                          <span className={styles.kpiValue}>{value}{kpi.of !== null && kpi.of !== undefined && kpi.value !== null && <span className={styles.kpiOf}> / {kpi.of.toLocaleString(locale)}</span>}</span>
                          {kpi.delta && kpi.value !== null && (() => {
                            const { value: change, better } = kpi.delta;
                            const good = better === "neutral" || change === 0 ? "neutral" : (change > 0) === (better === "up") ? "good" : "bad";
                            const Icon = change > 0 ? ArrowUpRight : change < 0 ? ArrowDownRight : ArrowRight;
                            const amount = `${change > 0 ? "+" : change < 0 ? "−" : ""}${formatCompact(Math.abs(change), kpi.delta.format, currency, locale)}${kpi.delta.unit ?? ""}`;
                            return (
                              <span className={cx(styles.kpiDelta, good === "good" ? styles.deltaGood : good === "bad" ? styles.deltaBad : styles.deltaNeutral)}>
                                <Icon size={13} aria-hidden="true" />{amount} <span className={styles.deltaLabel}>{kpi.delta.label}</span>
                              </span>
                            );
                          })()}
                          {kpi.hint && <span className={styles.kpiHint}>{kpi.hintKey ? t(`modules.dashboards.DashboardWorkspace.${kpi.hintKey}`, kpi.hint, kpi.hintParams) : kpi.hint}</span>}
                        </>
                      );
                      return (
                        <li key={kpi.id}>
                          {kpi.target && onNavigate ? <button type="button" className={cx(styles.kpi, styles.kpiButton)} onClick={() => onNavigate(kpi.target!)}>{content}</button> : <div className={styles.kpi}>{content}</div>}
                        </li>
                      );
                    })}
                  </ul>
                )}

                {data.insights.length > 0 && <SummaryBand insights={data.insights} evidence={data.evidence} audience={data.scope.audience} generatedAt={data.generatedAt} />}

                <div className={styles.grid}>
                  {data.panels.map((panel) => <PanelView key={`${data.board}-${panel.id}`} panel={panel} currency={currency} onNavigate={onNavigate} />)}
                </div>
              </div>
            )}

            {announcements.length > 0 && (
              <Panel title={w("announcements")} subtitle={w("announcementsSubtitle")} actions={onOpenAnnouncements ? <Button size="sm" icon={Megaphone} onClick={onOpenAnnouncements}>{w("manage")}</Button> : undefined} flush>
                <ul className={styles.list}>
                  {announcements.slice(0, 4).map((item) => (
                    <li key={String(item.id)}>
                      <div className={styles.listRow}>
                        <span className={styles.listText}><span className={styles.listLabel}>{item.title ?? w("announcementFallback")}</span>{item.content && <span className={styles.listDetail}>{item.content}</span>}</span>
                        <span className={styles.listDetail}>{[item.author, item.date].filter(Boolean).join(" · ")}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
          </>
        )}
      </div>
      {customising && <CustomiseQuickActions open={customising} onClose={() => setCustomising(false)} quick={quick} />}
    </Scope>
  );
}
