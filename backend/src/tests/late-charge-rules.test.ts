import assert from "node:assert/strict";
import { test } from "node:test";
import { checkInstallmentLateCharge, computeTermChargeStatus, type RuleLoan, type RuleSchedule } from "../shared/late-charge-rules.js";

// Bogotá midnight = 05:00 UTC.
const day = (ymd: string): Date => new Date(`${ymd}T05:00:00.000Z`);

const loan: RuleLoan = { status: "ACTIVE", totalInterest: 466_667, installmentCount: 10, endDate: day("2027-02-17") };
const sched = (n: number, due: string, status: RuleSchedule["status"] = "PENDING", pending = 146_667): RuleSchedule => ({
  id: `s${n}`, installmentNumber: n, dueDate: day(due), status, pendingAmount: pending
});

test("E1: only overdue installments can get a late charge", () => {
  const s4 = sched(4, "2027-01-06");
  assert.equal(checkInstallmentLateCharge(loan, s4, false, day("2027-01-06")).eligible, false, "due today is not overdue");
  const ok = checkInstallmentLateCharge(loan, s4, false, day("2027-01-07"));
  assert.equal(ok.eligible, true);
  assert.equal(ok.amount, 46_667);
});

test("E1: last installment, paid installment and duplicates are rejected", () => {
  const today = day("2027-03-01");
  assert.equal(checkInstallmentLateCharge(loan, sched(10, "2027-02-17"), false, today).eligible, false);
  assert.equal(checkInstallmentLateCharge(loan, sched(3, "2026-12-30", "PAID", 0), false, today).eligible, false);
  assert.equal(checkInstallmentLateCharge(loan, sched(3, "2026-12-30", "OVERDUE"), true, today).eligible, false);
});

test("C2: a partial payment does not block the charge", () => {
  const partial = sched(3, "2026-12-30", "OVERDUE", 96_667);
  assert.equal(checkInstallmentLateCharge(loan, partial, false, day("2027-01-05")).eligible, true);
});

test("A3: term charge only after the end date, attached to the oldest unpaid installment", () => {
  const schedules = [sched(7, "2027-01-27", "OVERDUE"), sched(10, "2027-02-17", "PAID", 0)];
  const before = computeTermChargeStatus(loan, schedules, [], day("2027-02-17"));
  assert.equal(before.available, false);
  const after = computeTermChargeStatus(loan, schedules, [], day("2027-02-18"));
  assert.equal(after.available, true);
  assert.equal(after.targetScheduleId, "s7", "last one paid, still charges via installment 7");
});

test("B2: term charge is always one full round of interest", () => {
  const st = computeTermChargeStatus(loan, [sched(10, "2027-02-17", "OVERDUE")], [], day("2027-02-20"));
  assert.equal(st.amount, 466_667);
});

test("D2: one term charge per 30-day period after the end date", () => {
  const s = [sched(10, "2027-02-17", "OVERDUE")];
  // Period 1 charged; day 30 after end -> still period 1.
  const d30 = computeTermChargeStatus(loan, s, [1], day("2027-03-19"));
  assert.equal(d30.available, false);
  assert.equal(d30.nextAvailableFrom, "2027-03-20");
  // Day 31 -> period 2 opens.
  const d31 = computeTermChargeStatus(loan, s, [1], day("2027-03-20"));
  assert.equal(d31.available, true);
  assert.equal(d31.nextPeriodNumber, 2);
  // Nothing owed -> nothing to charge.
  assert.equal(computeTermChargeStatus(loan, [sched(10, "2027-02-17", "PAID", 0)], [], day("2027-04-01")).available, false);
});

test("D2: a reversed period is charged again with its own number", () => {
  const s = [sched(10, "2027-02-17", "OVERDUE")];
  // Periods 1 and 2 elapsed; period 1 reversed, 2 active -> next is 1.
  const st = computeTermChargeStatus(loan, s, [2], day("2027-03-25"));
  assert.equal(st.nextPeriodNumber, 1);
  assert.equal(st.available, true);
});
