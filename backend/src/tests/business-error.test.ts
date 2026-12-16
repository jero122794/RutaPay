import assert from "node:assert/strict";
import { test } from "node:test";
import { BusinessError } from "../shared/business-error.js";
import { installmentInterestPortionCOP } from "../shared/late-penalty.js";

test("BusinessError infers HTTP status from message", () => {
  assert.equal(new BusinessError("Loan not found.").statusCode, 404);
  assert.equal(new BusinessError("You do not have access to this route.").statusCode, 403);
  assert.equal(new BusinessError("Only administrators can delete loans.").statusCode, 403);
  assert.equal(new BusinessError("Payment is already reversed.").statusCode, 409);
  assert.equal(new BusinessError("El abono supera el total pendiente de esta cuota.").statusCode, 400);
  assert.equal(new BusinessError("whatever", 422).statusCode, 422);
});

test("late interest for the last installment is one share, not the whole loan interest", () => {
  // 10 installments, 200.000 interest -> 20.000 each, last one included.
  assert.equal(installmentInterestPortionCOP(200_000, 10, 10), 20_000);
  // Rounding remainder lands on the last installment only.
  assert.equal(installmentInterestPortionCOP(100_000, 3, 1), 33_333);
  assert.equal(installmentInterestPortionCOP(100_000, 3, 3), 33_334);
});
