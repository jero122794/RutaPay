import assert from "node:assert/strict";
import { test } from "node:test";
import { BusinessError } from "../shared/business-error.js";

test("BusinessError infers HTTP status from message", () => {
  assert.equal(new BusinessError("Loan not found.").statusCode, 404);
  assert.equal(new BusinessError("You do not have access to this route.").statusCode, 403);
  assert.equal(new BusinessError("Only administrators can delete loans.").statusCode, 403);
  assert.equal(new BusinessError("Payment is already reversed.").statusCode, 409);
  assert.equal(new BusinessError("El abono supera el total pendiente de esta cuota.").statusCode, 400);
  assert.equal(new BusinessError("whatever", 422).statusCode, 422);
});

