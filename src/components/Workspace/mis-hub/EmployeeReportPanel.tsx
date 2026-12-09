"use client";

import { CalendarCheck, Clock, FileBarChart, Info, Timer, UserRound } from "lucide-react";
import { DialogBody, DialogButton, DialogFrame, DialogSection, FactList, KitDialog, Meter, PersonChip, StatTiles } from "@/components/ui/dialog-kit";
import type { MisRecord } from "./data";
import { label, type T } from "./labels";

/**
 * Detail of one row of the MIS employee report, beside the table it came from (kit "review" side panel):
 * the period figures as tiles, attendance as a meter, the record facts, and what this source does not carry.
 * Read-only: every value is the row the report already loaded.
 */
export default function EmployeeReportPanel({ record, masked, onClose, t, locale }: {
  record: MisRecord | null;
  masked: boolean;
  onClose: () => void;
  t: T;
  locale: string;
}) {
  const n = new Intl.NumberFormat(locale);
  const notRecorded = label(t, "notRecorded");
  const deptName = (d: string | null) => d || label(t, "noDepartment");
  const pct = (v: number | null) => (v === null ? notRecorded : label(t, "percent", { value: n.format(v) }));
  const money = (v: number | null) => (masked ? label(t, "restricted") : v === null ? notRecorded : n.format(v));
  return (
    <KitDialog archetype="review" open={record !== null} onClose={onClose} labelledBy="mis-employee-title">
      {record && (
        <DialogFrame as="div" titleId="mis-employee-title" icon={FileBarChart} hue={5} title={record.name}
          subtitle={label(t, "detailSubtitle", { code: record.empId })}
          onClose={onClose} closeLabel={label(t, "close")}
          status={{ tone: "idle", text: label(t, "detailFoot") }}
          actions={<DialogButton variant="primary" onClick={onClose}>{label(t, "close")}</DialogButton>}>
          <DialogBody>
            <PersonChip label={label(t, "detailEmployee")} name={record.name} meta={[record.empId, deptName(record.dept), record.location]} locale={locale} hue={5} />
            <DialogSection id="mis-employee-figures" icon={CalendarCheck} hue={5} title={label(t, "detailFigures")}>
              <StatTiles items={[
                { id: "attendance", label: label(t, "colAttendance"), value: pct(record.attendancePct), icon: CalendarCheck, tone: record.attendancePct === null ? "neutral" : undefined },
                { id: "days", label: label(t, "colDays"), value: n.format(record.recordedDays), icon: Clock },
                { id: "overtime", label: label(t, "colOvertime"), value: label(t, "hours", { value: n.format(record.overtimeHrs) }), icon: Timer },
              ]} />
              {record.attendancePct !== null && (
                <Meter value={record.attendancePct / 100} label={label(t, "detailAttendanceMeter")} valueText={pct(record.attendancePct)} hue={5} />
              )}
            </DialogSection>
            <DialogSection id="mis-employee-record" icon={UserRound} hue={5} title={label(t, "detailRecord")}>
              <FactList items={[
                { id: "dept", label: label(t, "colDept"), value: deptName(record.dept), tone: record.dept ? undefined : "muted" },
                { id: "location", label: label(t, "colLocation"), value: record.location ?? notRecorded, tone: record.location ? undefined : "muted" },
                { id: "basic", label: label(t, "colBasic"), value: money(record.basicSalary), tone: masked || record.basicSalary === null ? "muted" : undefined },
              ]} />
            </DialogSection>
            <DialogSection id="mis-employee-unavailable" icon={Info} tone="neutral" title={label(t, "detailUnavailableTitle")}>
              <FactList items={[
                { id: "rating", label: label(t, "colRating"), value: label(t, "ratingUnavailable"), tone: "muted" },
                { id: "risk", label: label(t, "colRisk"), value: label(t, "riskUnavailable"), tone: "muted" },
              ]} />
            </DialogSection>
          </DialogBody>
        </DialogFrame>
      )}
    </KitDialog>
  );
}
