/**
 * Automated people reminders: birthdays and visa expiry.
 *
 * Visa expiry is announced in stages - once when the visa enters its last three
 * months, again inside the last month, and once more if it lapses unrenewed. Each
 * stage has its own dedupe key (employee, stage, expiry date), so a nightly run and
 * an on-demand run never notify twice, an employee first seen inside the last month
 * gets the one-month notice rather than a stale three-month one, and a renewed visa
 * (a new expiry date) starts its own cycle.
 *
 * Pure: no database, so the thresholds are unit tested directly.
 */

export const VISA_NOTICE_DAYS = { first: 90, second: 30 } as const;

export type ReminderPerson = {
  employeeId: string;
  employeeCode: string;
  name: string;
  dateOfBirth: string | null;
  visaExpiryDate: string | null;
  managerEmployeeId: string | null;
};

export type ReminderKind = "birthday" | "visa_90" | "visa_30" | "visa_expired";

export type ReminderEvent = {
  kind: ReminderKind;
  dedupeKey: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  managerEmployeeId: string | null;
  /** Days until the visa expires (negative once lapsed); null for birthdays. */
  daysLeft: number | null;
  dueDate: string;
  /** What the employee reads. */
  self: { title: string; body: string };
  /** What their manager and HR read. */
  others: { title: string; body: string };
};

const DAY_MS = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function dayNumber(isoDate: string): number {
  return Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS);
}

export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** The date a birthday is observed in `year`; 29 February falls on 28 February in common years. */
export function birthdayIn(dateOfBirth: string, year: number): string {
  const month = dateOfBirth.slice(5, 7);
  let day = dateOfBirth.slice(8, 10);
  if (month === "02" && day === "29" && !isLeapYear(year)) day = "28";
  return `${year}-${month}-${day}`;
}

/** The next observed birthday on or after `asOf`. */
export function nextBirthday(dateOfBirth: string, asOf: string): string {
  const year = Number(asOf.slice(0, 4));
  const thisYear = birthdayIn(dateOfBirth, year);
  return thisYear >= asOf ? thisYear : birthdayIn(dateOfBirth, year + 1);
}

export function visaStage(daysLeft: number): Exclude<ReminderKind, "birthday"> | null {
  if (daysLeft < 0) return "visa_expired";
  if (daysLeft <= VISA_NOTICE_DAYS.second) return "visa_30";
  if (daysLeft <= VISA_NOTICE_DAYS.first) return "visa_90";
  return null;
}

function formatDate(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** The reminders due on `asOf`. Deterministic for a given input. */
export function planReminders(people: readonly ReminderPerson[], asOf: string): ReminderEvent[] {
  const events: ReminderEvent[] = [];
  const year = Number(asOf.slice(0, 4));
  for (const person of people) {
    const base = {
      employeeId: person.employeeId,
      employeeName: person.name,
      employeeCode: person.employeeCode,
      managerEmployeeId: person.managerEmployeeId,
    };
    if (person.dateOfBirth && ISO_DATE.test(person.dateOfBirth) && birthdayIn(person.dateOfBirth, year) === asOf) {
      events.push({
        ...base,
        kind: "birthday",
        dedupeKey: `birthday:${person.employeeId}:${year}`,
        daysLeft: null,
        dueDate: asOf,
        self: { title: `Happy birthday, ${person.name.split(" ")[0]}!`, body: "Wishing you a wonderful year ahead from everyone in the group." },
        others: { title: `It's ${person.name}'s birthday today`, body: `${person.name} (${person.employeeCode}) celebrates a birthday today. Send your wishes.` },
      });
    }
    if (person.visaExpiryDate && ISO_DATE.test(person.visaExpiryDate)) {
      const daysLeft = daysBetween(asOf, person.visaExpiryDate);
      const stage = visaStage(daysLeft);
      if (stage) {
        const when = formatDate(person.visaExpiryDate);
        const lapsed = stage === "visa_expired";
        const window = lapsed ? `lapsed ${plural(-daysLeft, "day")} ago` : `expires in ${plural(daysLeft, "day")}`;
        events.push({
          ...base,
          kind: stage,
          dedupeKey: `${stage}:${person.employeeId}:${person.visaExpiryDate}`,
          daysLeft,
          dueDate: person.visaExpiryDate,
          self: {
            title: lapsed ? "Your visa has expired" : `Your visa expires on ${when}`,
            body: lapsed
              ? `Your visa expired on ${when}. Contact HR immediately to regularise your work authorisation.`
              : `Your visa ${window}. Start the renewal with HR now so your work authorisation does not lapse.`,
          },
          others: {
            title: lapsed ? `Visa expired: ${person.name}` : `Visa expiring: ${person.name}`,
            body: `${person.name} (${person.employeeCode}) - visa ${window} (${when}).${lapsed ? " Work authorisation must be regularised." : " Renewal should be under way."}`,
          },
        });
      }
    }
  }
  return events;
}

export type UpcomingReminder = {
  kind: "birthday" | "visa";
  employeeId: string;
  employeeCode: string;
  name: string;
  date: string;
  daysLeft: number;
  stage: ReminderKind | null;
};

/** Birthdays in the next `birthdayWindow` days and visas inside the notice window or lapsed. */
export function upcomingReminders(people: readonly ReminderPerson[], asOf: string, birthdayWindow = 30): UpcomingReminder[] {
  const rows: UpcomingReminder[] = [];
  for (const person of people) {
    if (person.dateOfBirth && ISO_DATE.test(person.dateOfBirth)) {
      const next = nextBirthday(person.dateOfBirth, asOf);
      const daysLeft = daysBetween(asOf, next);
      if (daysLeft <= birthdayWindow) {
        rows.push({ kind: "birthday", employeeId: person.employeeId, employeeCode: person.employeeCode, name: person.name, date: next, daysLeft, stage: daysLeft === 0 ? "birthday" : null });
      }
    }
    if (person.visaExpiryDate && ISO_DATE.test(person.visaExpiryDate)) {
      const daysLeft = daysBetween(asOf, person.visaExpiryDate);
      const stage = visaStage(daysLeft);
      if (stage) rows.push({ kind: "visa", employeeId: person.employeeId, employeeCode: person.employeeCode, name: person.name, date: person.visaExpiryDate, daysLeft, stage });
    }
  }
  return rows.sort((left, right) => left.daysLeft - right.daysLeft || left.name.localeCompare(right.name));
}
