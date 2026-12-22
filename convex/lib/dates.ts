import { ConvexError } from "convex/values";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_LOAN_DAYS = 30;

export function todayUTC(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function isValidDate(s: string): boolean {
  if (!ISO_DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Inclusive ranges [s1, e1] and [s2, e2] overlap. ISO dates compare correctly as strings. */
export function overlaps(s1: string, e1: string, s2: string, e2: string): boolean {
  return s1 <= e2 && s2 <= e1;
}

export function validateRange(startDate: string, endDate: string, now = Date.now()) {
  if (!isValidDate(startDate) || !isValidDate(endDate)) throw new ConvexError("Dates must be valid (YYYY-MM-DD).");
  if (startDate < todayUTC(now)) throw new ConvexError("The start date can't be in the past.");
  if (endDate < startDate) throw new ConvexError("The return date must be on or after the start date.");
  if (daysBetween(startDate, endDate) + 1 > MAX_LOAN_DAYS)
    throw new ConvexError(`Loans can be at most ${MAX_LOAN_DAYS} days.`);
}
