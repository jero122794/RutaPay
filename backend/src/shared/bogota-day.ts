// backend/src/shared/bogota-day.ts
import { BusinessError } from "./business-error.js";
/** Calendar day in America/Bogota as YYYY-MM-DD. */
export const getBogotaTodayYmd = (): string => {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
};

/**
 * Inclusive start and exclusive end in UTC for a Bogota calendar day.
 * Colombia is UTC-5 year-round: local midnight = 05:00 UTC same calendar date.
 */
/** YYYY-MM-DD for an instant in America/Bogota. */
export const bogotaYmdFromUtcDate = (d: Date): string => {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(d);
};

/**
 * Whole calendar days between two instants, using Bogotá dates (payment day minus due day).
 * Same calendar day → 0. Due Monday, pay Tuesday → 1.
 */
export const bogotaCalendarDaysBetween = (dueUtc: Date, paymentUtc: Date): number => {
  const a = bogotaYmdFromUtcDate(dueUtc);
  const b = bogotaYmdFromUtcDate(paymentUtc);
  const parseYmd = (value: string): [number, number, number] => {
    const parts = value.split("-");
    if (parts.length !== 3) {
      throw new Error("Invalid Bogotá date key.");
    }
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    const d = Number(parts[2]);
    return [y, m, d];
  };
  const [ya, ma, da] = parseYmd(a);
  const [yb, mb, db] = parseYmd(b);
  const dayA = Date.UTC(ya, ma - 1, da);
  const dayB = Date.UTC(yb, mb - 1, db);
  return Math.round((dayB - dayA) / (24 * 60 * 60 * 1000));
};

export const bogotaDayBoundsUtc = (ymd: string): { start: Date; endExclusive: Date } => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) {
    throw new BusinessError("Invalid date format. Use YYYY-MM-DD.", 400);
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const start = new Date(Date.UTC(y, mo - 1, d, 5, 0, 0, 0));
  const endExclusive = new Date(Date.UTC(y, mo - 1, d + 1, 5, 0, 0, 0));
  return { start, endExclusive };
};
