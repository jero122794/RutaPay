-- Late charges (recargos) as their own ledger: history, repetition per period and reversal.

CREATE TYPE "LateChargeType" AS ENUM ('INSTALLMENT_LATE', 'TERM_OVERDUE');
CREATE TYPE "LateChargeStatus" AS ENUM ('ACTIVE', 'REVERSED');

CREATE TABLE "LateCharge" (
    "id" TEXT NOT NULL,
    "loanId" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "type" "LateChargeType" NOT NULL,
    "periodNumber" INTEGER,
    "amount" DECIMAL(12,2) NOT NULL,
    "status" "LateChargeStatus" NOT NULL DEFAULT 'ACTIVE',
    "appliedById" TEXT,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reversalReason" TEXT,

    CONSTRAINT "LateCharge_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LateCharge_loanId_idx" ON "LateCharge"("loanId");
CREATE INDEX "LateCharge_scheduleId_idx" ON "LateCharge"("scheduleId");

ALTER TABLE "LateCharge" ADD CONSTRAINT "LateCharge_loanId_fkey"
    FOREIGN KEY ("loanId") REFERENCES "Loan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LateCharge" ADD CONSTRAINT "LateCharge_scheduleId_fkey"
    FOREIGN KEY ("scheduleId") REFERENCES "PaymentSchedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: every installment that already had manual interest becomes one ACTIVE charge.
-- Under the old rule the last installment's charge was the "se pasó del plazo" round.
INSERT INTO "LateCharge" ("id", "loanId", "scheduleId", "type", "periodNumber", "amount", "status", "appliedById", "appliedAt")
SELECT
    'legacy_' || s."id",
    s."loanId",
    s."id",
    CASE WHEN s."installmentNumber" = l."installmentCount" THEN 'TERM_OVERDUE'::"LateChargeType" ELSE 'INSTALLMENT_LATE'::"LateChargeType" END,
    CASE WHEN s."installmentNumber" = l."installmentCount" THEN 1 ELSE NULL END,
    s."interestAmount",
    'ACTIVE'::"LateChargeStatus",
    s."interestAppliedById",
    COALESCE(s."interestAppliedAt", CURRENT_TIMESTAMP)
FROM "PaymentSchedule" s
JOIN "Loan" l ON l."id" = s."loanId"
WHERE s."interestApplied" = true AND s."interestAmount" > 0;
