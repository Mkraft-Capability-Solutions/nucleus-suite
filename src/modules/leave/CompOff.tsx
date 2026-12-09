"use client";

import { useState } from "react";
import { Gift, Plus } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { PagedRows } from "@/components/Common/usePagedRows";
import { Badge, Button, EmptyState, ErrorState, Panel, SkeletonRows, ui, type Tone } from "@/design/redesign/ui";
import { userErrorMessage } from "@/lib/errors/user-message";
import { FilterPills, PersonCell, StatStrip, type PersonOption } from "./shared";
import { useCompOffs, type CompOffEntry } from "./data";
import { COFF_EXPIRY_WARNING_DAYS, rangeLabel } from "./format";
import CompOffGrant from "./CompOffGrant";
import styles from "./Leave.module.css";

const NS = "modules.Leave.CompOff";

type Filter = "open" | "lapsed" | "consumed" | "all";
const TONE: Record<string, Tone> = { open: "success", consumed: "neutral", lapsed: "danger" };

/** Compensatory off earned for extra working days, with its expiry clock. */
export default function CompOff({ selfCode, canGrant, people }: { selfCode: string | null; canGrant: boolean; people: PersonOption[] }) {
  const { t, locale } = useTranslation();
  const compOffs = useCompOffs();
  const [filter, setFilter] = useState<Filter>("open");
  const [granting, setGranting] = useState(false);
  // The clock is organisation-wide; people who cannot grant see only their own.
  const all = (compOffs.data ?? []).filter((row) => canGrant || (selfCode !== null && row.employeeCode === selfCode));
  const rows = all.filter((row) => filter === "all" || row.status === filter);
  const soon = all.filter((row) => row.status === "open" && row.daysToExpiry !== null && row.daysToExpiry <= COFF_EXPIRY_WARNING_DAYS);
  const statusLabel = (status: string) => (["open", "consumed", "lapsed"].includes(status) ? t(NS, `status_${status}`) : status);

  return (
    <div className={styles.section}>
      <StatStrip label={t(NS, "strip_label")} items={[
        { label: t(NS, "status_open"), value: all.filter((row) => row.status === "open").length, note: t(NS, "credits") },
        { label: t(NS, "expiring", { count: COFF_EXPIRY_WARNING_DAYS }), value: soon.length, tone: soon.length ? "warning" : undefined },
        { label: t(NS, "status_lapsed"), value: all.filter((row) => row.status === "lapsed").length },
      ]} />
      <div className={styles.toolbar}>
        <FilterPills label={t(NS, "filter_status")} value={filter} onChange={setFilter} options={[
          { value: "open", label: t(NS, "status_open") }, { value: "lapsed", label: t(NS, "status_lapsed") }, { value: "consumed", label: t(NS, "status_consumed") }, { value: "all", label: t(NS, "status_all") },
        ]} />
        {canGrant && <Button variant="primary" icon={Plus} onClick={() => setGranting(true)}>{t(NS, "grant")}</Button>}
      </div>
      <Panel flush>
        {compOffs.error ? <div className={styles.pad}><ErrorState message={userErrorMessage(compOffs.error)} onRetry={() => void compOffs.mutate()} /></div>
          : !compOffs.data ? <SkeletonRows rows={4} columns={5} />
            : rows.length === 0 ? <EmptyState icon={Gift} title={t(NS, "empty")}>{t(NS, "empty_hint")}</EmptyState>
              : (
                <PagedRows<CompOffEntry> rows={rows}>
                  {(pageRows, pager) => (
                    <>
                      <div className={ui.tableWrap}>
                        <table className={ui.table}>
                          <thead><tr><th>{t(NS, "col_employee")}</th><th>{t(NS, "col_earned")}</th><th>{t(NS, "col_expires")}</th><th className={ui.numeric}>{t(NS, "col_left")}</th><th>{t(NS, "col_status")}</th></tr></thead>
                          <tbody>
                            {pageRows.map((row) => (
                              <tr key={row.id}>
                                <td><PersonCell name={row.employeeName} code={row.employeeCode} /></td>
                                <td className={ui.nowrap}>{rangeLabel(row.earnedOn, row.earnedOn, locale)}</td>
                                <td className={ui.nowrap}>{rangeLabel(row.expiresOn, row.expiresOn, locale)}{row.status === "open" && row.daysToExpiry !== null && <span className={row.daysToExpiry <= COFF_EXPIRY_WARNING_DAYS ? styles.warnText : styles.sub}>{t(NS, "expires_in", { count: row.daysToExpiry })}</span>}</td>
                                <td className={ui.numeric}>{row.daysRemaining}</td>
                                <td><Badge tone={TONE[row.status] ?? "neutral"}>{statusLabel(row.status)}</Badge></td>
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
      {granting && <CompOffGrant people={people} onClose={() => setGranting(false)} onSaved={() => { setGranting(false); void compOffs.mutate(); }} />}
    </div>
  );
}
