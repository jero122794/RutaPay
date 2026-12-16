-- Route cash book. Historical movements are NOT generated here: an admin previews and
-- applies the rebuild from the Treasury screen ("Recalcular libro de caja").

CREATE TYPE "CashMovementKind" AS ENUM (
  'OPENING_BALANCE', 'ADMIN_CREDIT', 'ADMIN_WITHDRAWAL', 'LOAN_DISBURSEMENT', 'LOAN_DISBURSEMENT_REVERSAL',
  'PAYMENT_COLLECTION', 'PAYMENT_REVERSAL', 'EXPENSE', 'CORRECTION'
);

CREATE TABLE "CashMovement" (
    "id" TEXT NOT NULL,
    "routeId" TEXT NOT NULL,
    "kind" "CashMovementKind" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "businessDate" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "loanId" TEXT,
    "paymentId" TEXT,
    "balanceLogId" TEXT,
    "correctsId" TEXT,
    "description" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashMovement_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CashMovement_balanceLogId_key" ON "CashMovement"("balanceLogId");
CREATE UNIQUE INDEX "CashMovement_correctsId_key" ON "CashMovement"("correctsId");
CREATE UNIQUE INDEX "CashMovement_kind_loanId_key" ON "CashMovement"("kind", "loanId");
CREATE UNIQUE INDEX "CashMovement_kind_paymentId_key" ON "CashMovement"("kind", "paymentId");
CREATE INDEX "CashMovement_routeId_businessDate_idx" ON "CashMovement"("routeId", "businessDate");

ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_routeId_fkey"
    FOREIGN KEY ("routeId") REFERENCES "Route"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "LiquidationReview" ADD COLUMN "countedCash" DECIMAL(12,2);
