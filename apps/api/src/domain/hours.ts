import { IST_OFFSET_MIN } from "./delivery.config.js";

export type OpeningHours = { isActive: boolean; opensAtMinute: number; closesAtMinute: number };

const MINUTES_PER_DAY = 24 * 60;

/** Minutes after midnight in India for an instant. */
export function minutesOfDayIST(now: Date): number {
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  return (utcMinutes + IST_OFFSET_MIN) % MINUTES_PER_DAY;
}

/** "2026-12-23T13:04:00+05:30": an exact instant that a person in India reads correctly. */
export function toISTString(date: Date): string {
  const shifted = new Date(date.getTime() + IST_OFFSET_MIN * 60_000);
  return shifted.toISOString().replace(/\.\d{3}Z$/, "+05:30");
}

/**
 * Open = not switched off for today (the dataset's is_open) AND inside today's window.
 * Opening minute counts as open and closing minute as closed. A window whose close is not
 * after its open ("18:00-02:00") runs past midnight; equal open and close means 24 hours.
 */
export function isOpen(restaurant: OpeningHours, now: Date): boolean {
  if (!restaurant.isActive) return false;
  const m = minutesOfDayIST(now);
  const { opensAtMinute: open, closesAtMinute: close } = restaurant;
  if (open === close) return true;
  if (open < close) return m >= open && m < close;
  return m >= open || m < close;
}
