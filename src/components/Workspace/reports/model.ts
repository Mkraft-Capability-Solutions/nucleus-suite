import type { ComponentType, SVGProps } from "react";
import { Boxes, CalendarDays, Clock, Scale, ShieldCheck, Target, UserPlus, Users, Wallet } from "lucide-react";
import type { ReportDomain, ReportFilterKey } from "@/lib/reports/types";

/** Presentation of the report areas: a hue token index (--hue-N, defined in every theme) and an icon per area. */
export const DOMAIN_HUE: Readonly<Record<ReportDomain, number>> = {
  people: 2,
  attendance_time: 6,
  leave: 3,
  payroll: 4,
  statutory: 5,
  talent: 7,
  recruitment: 1,
  assets: 8,
  audit: 8,
};

type IconType = ComponentType<SVGProps<SVGSVGElement> & { size?: number | string }>;

export const DOMAIN_ICON: Readonly<Record<ReportDomain, IconType>> = {
  people: Users,
  attendance_time: Clock,
  leave: CalendarDays,
  payroll: Wallet,
  statutory: Scale,
  talent: Target,
  recruitment: UserPlus,
  assets: Boxes,
  audit: ShieldCheck,
};

/** Native input type for each filter; the rest render as selects or text inputs (see ReportFilterBar). */
export const FILTER_INPUT_TYPE: Readonly<Partial<Record<ReportFilterKey, "month" | "date">>> = { period: "month", from: "date", to: "date" };

export const PAGE_SIZES: readonly number[] = [25, 50, 100];

/** The current calendar month as YYYY-MM in the browser's time zone. */
export function currentPeriod(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/** The last completed calendar month as YYYY-MM (payroll is run for a month after it closes). */
export function lastClosedPeriod(now: Date = new Date()): string {
  return currentPeriod(new Date(now.getFullYear(), now.getMonth() - 1, 1));
}

/** Default for a required period: the closed month for payroll and statutory registers, else the current month. */
export function defaultPeriod(domain: ReportDomain, now: Date = new Date()): string {
  return domain === "payroll" || domain === "statutory" ? lastClosedPeriod(now) : currentPeriod(now);
}
