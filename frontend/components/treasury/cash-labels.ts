// frontend/components/treasury/cash-labels.ts
export type CashMovementKind =
  | "OPENING_BALANCE"
  | "ADMIN_CREDIT"
  | "ADMIN_WITHDRAWAL"
  | "LOAN_DISBURSEMENT"
  | "LOAN_DISBURSEMENT_REVERSAL"
  | "PAYMENT_COLLECTION"
  | "PAYMENT_REVERSAL"
  | "EXPENSE"
  | "CORRECTION";

export const cashKindMeta: Record<CashMovementKind, { label: string; icon: string }> = {
  OPENING_BALANCE: { label: "Saldo de apertura", icon: "account_balance" },
  ADMIN_CREDIT: { label: "Crédito del administrador", icon: "add_card" },
  ADMIN_WITHDRAWAL: { label: "Entrega al administrador", icon: "outbox" },
  LOAN_DISBURSEMENT: { label: "Préstamo desembolsado", icon: "north_east" },
  LOAN_DISBURSEMENT_REVERSAL: { label: "Préstamo eliminado", icon: "undo" },
  PAYMENT_COLLECTION: { label: "Cobro en efectivo", icon: "south_west" },
  PAYMENT_REVERSAL: { label: "Cobro anulado", icon: "block" },
  EXPENSE: { label: "Gasto de ruta", icon: "local_gas_station" },
  CORRECTION: { label: "Corrección", icon: "edit_note" }
};
