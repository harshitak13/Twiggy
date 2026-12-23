import { describe, expect, test } from "vitest";
import { isOpen, minutesOfDayIST } from "./hours.js";

// Builds the UTC instant for a given IST wall-clock time (IST = UTC+5:30).
const ist = (hhmm: string, day = "2026-12-23") => new Date(`${day}T${hhmm}:00+05:30`);

const daytime = { isActive: true, opensAtMinute: 600, closesAtMinute: 1380 }; // 10:00-23:00
const lateNight = { isActive: true, opensAtMinute: 1080, closesAtMinute: 120 }; // 18:00-02:00

describe("minutesOfDayIST", () => {
  test("converts UTC to IST, including across the UTC date line", () => {
    expect(minutesOfDayIST(ist("00:00"))).toBe(0);
    expect(minutesOfDayIST(ist("13:45"))).toBe(13 * 60 + 45);
    // 23:59 IST is 18:29 UTC the same day; 00:30 IST is 19:00 UTC the previous day.
    expect(minutesOfDayIST(ist("23:59"))).toBe(1439);
    expect(minutesOfDayIST(new Date("2026-12-22T19:00:00Z"))).toBe(30);
  });
});

describe("isOpen", () => {
  test("daytime window: open at opening minute, closed at closing minute", () => {
    expect(isOpen(daytime, ist("09:59"))).toBe(false);
    expect(isOpen(daytime, ist("10:00"))).toBe(true);
    expect(isOpen(daytime, ist("22:59"))).toBe(true);
    expect(isOpen(daytime, ist("23:00"))).toBe(false);
  });

  test("window past midnight is open late evening and early morning, closed in between", () => {
    expect(isOpen(lateNight, ist("17:59"))).toBe(false);
    expect(isOpen(lateNight, ist("18:00"))).toBe(true);
    expect(isOpen(lateNight, ist("23:59"))).toBe(true);
    expect(isOpen(lateNight, ist("00:00"))).toBe(true);
    expect(isOpen(lateNight, ist("01:59"))).toBe(true);
    expect(isOpen(lateNight, ist("02:00"))).toBe(false);
    expect(isOpen(lateNight, ist("12:00"))).toBe(false);
  });

  test("is_open=false (closed today) wins over the hours", () => {
    expect(isOpen({ ...daytime, isActive: false }, ist("12:00"))).toBe(false);
  });

  test("equal open and close means open all day", () => {
    expect(isOpen({ isActive: true, opensAtMinute: 0, closesAtMinute: 0 }, ist("03:00"))).toBe(true);
  });
});
