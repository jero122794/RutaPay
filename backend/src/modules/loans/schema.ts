// backend/src/modules/loans/schema.ts
import { z } from "zod";
import { parseBogotaDateOnlyToUTC } from "../../shared/bogota-date.js";

/** Avoids JS/Zod treating YYYY-MM-DD as UTC midnight (wrong calendar day in CO). */
const loanStartDateSchema = z.preprocess((val: unknown) => {
  if (val instanceof Date) {
    return val;
  }
  if (typeof val === "string") {
    const t = val.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
      return parseBogotaDateOnlyToUTC(t);
    }
  }
  return val;
}, z.coerce.date());

const MAX_PRINCIPAL = 9_999_999_999;
/** Monthly rate in percent. Column is Decimal(5,4) → max 9.9999 (999%). */
const MAX_INTEREST_RATE_PERCENT = 999;
const MAX_INSTALLMENTS = 730;

export const loanIdParamsSchema = z.object({
  id: z.string().cuid()
});

export const loanScheduleInterestParamsSchema = z.object({
  id: z.string().cuid(),
  scheduleId: z.string().cuid()
});

export const lateChargeParamsSchema = z.object({
  id: z.string().cuid(),
  // Legacy backfilled charges use "legacy_<scheduleId>" ids, so not strictly cuid.
  chargeId: z.string().min(1).max(64)
});

export const reverseLateChargeSchema = z.object({
  reason: z.string().trim().min(1).max(300)
});

export const createLoanSchema = z.object({
  routeId: z.string().cuid(),
  clientId: z.string().cuid(),
  managerId: z.string().cuid().optional(),
  // Upper bounds protect the Decimal(12,2) / Decimal(5,4) columns and stop a typo
  // (e.g. 3650 cuotas) from generating thousands of schedule rows.
  principal: z.number().int().positive().max(MAX_PRINCIPAL),
  interestRate: z.number().int().positive().max(MAX_INTEREST_RATE_PERCENT),
  installmentCount: z.number().int().positive().max(MAX_INSTALLMENTS),
  frequency: z.enum(["DAILY", "WEEKLY", "BIWEEKLY", "MONTHLY"]),
  startDate: loanStartDateSchema,
  excludeWeekends: z.boolean().optional().default(false)
});

export const calculateLoanSchema = createLoanSchema.omit({
  routeId: true,
  clientId: true,
  managerId: true
});

export const updateLoanStatusSchema = z.object({
  status: z.enum(["ACTIVE", "COMPLETED", "DEFAULTED", "RESTRUCTURED"])
});

export const updateLoanTermsSchema = z.object({
  interestRate: z.number().int().positive().max(MAX_INTEREST_RATE_PERCENT),
  frequency: z.enum(["DAILY", "WEEKLY", "BIWEEKLY", "MONTHLY"]),
  installmentCount: z.number().int().positive().max(MAX_INSTALLMENTS).optional()
});

export type CreateLoanInput = z.infer<typeof createLoanSchema>;
export type CalculateLoanInput = z.infer<typeof calculateLoanSchema>;
export type UpdateLoanStatusInput = z.infer<typeof updateLoanStatusSchema>;
export type UpdateLoanTermsInput = z.infer<typeof updateLoanTermsSchema>;
