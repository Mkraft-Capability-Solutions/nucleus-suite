import { describe, expect, it } from "vitest";
import { computeLeaveDays, DayRulesViolation, isoDayNumber, localIsoDate, type DayRulesInput } from "./rules";

// Week of 7 December 2026: Mon 07, Tue 08, Wed 09, Thu 10, Fri 11, Sat 12, Sun 13, Mon 14.
const base: DayRulesInput = {
  startsOn: "2026-12-07",
  endsOn: "2026-12-11",
  workWeek: "mon_fri",
  holidays: [],
  sandwichRule: "exclude_holidays_and_rest_days",
  halfDaySession: null,
};

const quote = (patch: Partial<DayRulesInput>) => computeLeaveDays({ ...base, ...patch });

describe("computeLeaveDays", () => {
  it("charges every working day of a Monday-to-Friday week", () => {
    const result = quote({});
    expect(result.calendarDays).toBe(5);
    expect(result.chargeableDays).toBe(5);
    expect(result.restDays).toBe(0);
  });

  it("does not charge the weekly offs inside a Friday-to-Monday leave by default", () => {
    const result = quote({ startsOn: "2026-12-11", endsOn: "2026-12-14" });
    expect(result.chargeableDays).toBe(2);
    expect(result.restDays).toBe(2);
    expect(result.sandwichedDays).toBe(0);
    expect(result.days.map((day) => day.kind)).toEqual(["working", "rest_day", "rest_day", "working"]);
  });

  it("charges sandwiched weekly offs when the leave type includes rest days", () => {
    const result = quote({ startsOn: "2026-12-11", endsOn: "2026-12-14", sandwichRule: "include_rest_days" });
    expect(result.chargeableDays).toBe(4);
    expect(result.sandwichedDays).toBe(2);
    expect(result.days.filter((day) => day.sandwiched).map((day) => day.date)).toEqual(["2026-12-12", "2026-12-13"]);
  });

  it("skips a holiday by default and charges it only when holidays are sandwiched", () => {
    const holidays = [{ date: "2026-12-09", name: "Foundation Day" }];
    expect(quote({ holidays }).chargeableDays).toBe(4);
    const included = quote({ holidays, sandwichRule: "include_holidays" });
    expect(included.chargeableDays).toBe(5);
    expect(included.holidayDays).toBe(1);
    expect(included.days[2]).toMatchObject({ kind: "holiday", holidayName: "Foundation Day", sandwiched: true, charge: 1 });
  });

  it("never sandwiches a non-working day at the edge of the leave", () => {
    const result = quote({ startsOn: "2026-12-07", endsOn: "2026-12-09", holidays: [{ date: "2026-12-07", name: "Holiday" }], sandwichRule: "include_both" });
    expect(result.chargeableDays).toBe(2);
    expect(result.sandwichedDays).toBe(0);
  });

  it("follows the configured work week", () => {
    expect(quote({ startsOn: "2026-12-11", endsOn: "2026-12-12", workWeek: "mon_sat" }).chargeableDays).toBe(2);
    expect(quote({ startsOn: "2026-12-11", endsOn: "2026-12-11", workWeek: "mon_thu_half_fri" }).chargeableDays).toBe(0.5);
    expect(quote({ startsOn: "2026-12-10", endsOn: "2026-12-14", workWeek: "mon_thu_half_fri", sandwichRule: "include_rest_days" }).chargeableDays).toBe(4.5);
  });

  it("treats no date as a weekly off when the company has not set its work week", () => {
    const result = quote({ startsOn: "2026-12-11", endsOn: "2026-12-14", workWeek: null });
    expect(result.chargeableDays).toBe(4);
    expect(result.restDays).toBe(0);
  });

  it("charges half a day for a half-day request, and nothing on a weekly off", () => {
    expect(quote({ startsOn: "2026-12-08", endsOn: "2026-12-08", halfDaySession: "first_half" }).chargeableDays).toBe(0.5);
    expect(quote({ startsOn: "2026-12-13", endsOn: "2026-12-13", halfDaySession: "second_half" }).chargeableDays).toBe(0);
  });

  it("charges nothing for a span of weekly offs only", () => {
    expect(quote({ startsOn: "2026-12-12", endsOn: "2026-12-13" }).chargeableDays).toBe(0);
  });

  it("rejects malformed spans with a named reason", () => {
    const reason = (patch: Partial<DayRulesInput>) => {
      try {
        quote(patch);
        return null;
      } catch (error) {
        return error instanceof DayRulesViolation ? error.reason : "other";
      }
    };
    expect(reason({ startsOn: "2026-02-30" })).toBe("invalid_date");
    expect(reason({ startsOn: "2026-12-11", endsOn: "2026-12-07" })).toBe("ends_before_start");
    expect(reason({ startsOn: "2026-01-01", endsOn: "2027-01-02" })).toBe("span_too_long");
    expect(reason({ startsOn: "2026-12-07", endsOn: "2026-12-08", halfDaySession: "first_half" })).toBe("half_day_single_date");
  });
});

describe("isoDayNumber", () => {
  it("accepts real dates only", () => {
    expect(isoDayNumber("1970-01-02")).toBe(1);
    expect(isoDayNumber("2026-02-29")).toBeNull();
    expect(isoDayNumber("2026-12-7")).toBeNull();
  });
});

describe("localIsoDate", () => {
  it("uses the company's time zone, not UTC", () => {
    const lateEveningUtc = new Date("2026-12-08T22:00:00Z");
    expect(localIsoDate(lateEveningUtc, "Asia/Kolkata")).toBe("2026-12-09");
    expect(localIsoDate(lateEveningUtc, null)).toBe("2026-12-08");
  });
});
