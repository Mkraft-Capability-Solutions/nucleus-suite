"use client";

import { missingText } from "@/lib/display/missing";
import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, ScrollText, Users } from "lucide-react";
import { Details, EmptyState, ErrorState, IconButton, Panel, SkeletonRows, ui } from "@/design/redesign/ui";
import { PagedRows } from "@/components/Common/usePagedRows";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useEngine, type EngineConsole } from "./data";
import { dayLabel, humanise } from "./format";
import { useAtt } from "./i18n";
import styles from "./Attendance.module.css";

/** The organisation's attendance rules: rule pack, worker categories and holiday calendars per site. Read-only. */
export default function Rules() {
  const { t, locale } = useAtt("Rules");
  const [year, setYear] = useState(new Date().getFullYear());
  const engine = useEngine(year);
  const data = engine.data;
  const yearLabel = new Intl.NumberFormat(locale, { useGrouping: false }).format(year);

  if (engine.error) return <ErrorState message={userErrorMessage(engine.error)} onRetry={() => void engine.mutate()} />;
  if (!data) return <Panel><SkeletonRows rows={6} columns={3} /></Panel>;

  return (
    <div className={styles.section}>
      <div className={ui.grid2}>
        <Panel title={t("rule_pack")} subtitle={t("rule_pack_sub")}>
          {data.engine.rulePackCode || data.engine.rules.length ? (
            <>
              <Details items={[
                { label: t("rule_pack_name"), value: data.engine.rulePackCode },
                { label: t("version"), value: data.engine.rulePackVersion },
                { label: t("in_force_from"), value: data.engine.effectiveFrom ? dayLabel(data.engine.effectiveFrom, locale, true) : null },
              ]} />
              {data.engine.rules.length > 0 && (
                <ul className={styles.ruleList} aria-label={t("rules_aria")}>
                  {data.engine.rules.map((rule) => <li key={rule}>{rule}</li>)}
                </ul>
              )}
            </>
          ) : <EmptyState icon={ScrollText} title={t("no_rule_pack")}>{t("no_rule_pack_hint")}</EmptyState>}
        </Panel>

        <Panel title={t("categories")} subtitle={t("categories_sub")} flush>
          {data.workerCategories.length === 0 ? <EmptyState icon={Users} title={t("no_categories")} /> : (
            <PagedRows<EngineConsole["workerCategories"][number]> rows={data.workerCategories}>
              {(pageRows, pager) => (
                <>
                  <div className={ui.tableWrap}>
                    <table className={ui.table}>
                      <thead><tr><th>{t("th_category")}</th><th>{t("th_wage")}</th><th>{t("th_rest")}</th><th>{t("th_overtime")}</th><th className={styles.hideSm}>{t("th_leave")}</th></tr></thead>
                      <tbody>
                        {pageRows.map((category) => (
                          <tr key={category.code}>
                            <td><span className={styles.person}><span className={styles.personName}>{category.name}</span><span className={styles.personCode}>{category.code}</span></span></td>
                            <td>{humanise(category.wageType)}</td>
                            <td>{category.restDayPattern ?? missingText(locale)}</td>
                            <td>{category.otEligibility ?? missingText(locale)}</td>
                            <td className={styles.hideSm}>{category.leaveEligible ?? missingText(locale)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {pager}
                </>
              )}
            </PagedRows>
          )}
        </Panel>
      </div>

      <Panel title={t("calendars")} subtitle={t("calendars_sub")}
        actions={
          <div className={styles.monthNav}>
            <IconButton label={t("prev_year")} icon={ChevronLeft} variant="ghost" onClick={() => setYear((value) => value - 1)} />
            <span className={styles.monthTitle} aria-live="polite">{yearLabel}</span>
            <IconButton label={t("next_year")} icon={ChevronRight} variant="ghost" onClick={() => setYear((value) => value + 1)} />
          </div>
        } flush>
        {data.plantCalendars.length === 0 ? <EmptyState icon={CalendarDays} title={t("no_sites")}>{t("no_sites_hint")}</EmptyState> : (
          <ul className={styles.sites}>
            {data.plantCalendars.map((site) => (
              <li key={site.locationCode ?? site.locationName}>
                <details className={styles.site}>
                  <summary>
                    <span className={styles.personName}>{site.locationName ?? site.locationCode ?? t("site")}</span>
                    <span className={styles.personCode}>{site.locationCode}</span>
                    <span className={styles.siteCount}>{t("holiday_count", { count: site.holidayCount })}</span>
                  </summary>
                  {site.holidays.length === 0 ? <p className={styles.formNote}>{t("no_holidays", { year: yearLabel })}</p> : (
                    <ul className={styles.holidays}>
                      {site.holidays.map((holiday) => <li key={`${holiday.date}-${holiday.name}`}><span className={ui.mono}>{dayLabel(holiday.date, locale)}</span><span>{holiday.name}</span></li>)}
                    </ul>
                  )}
                </details>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
