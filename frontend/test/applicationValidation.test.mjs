import test from "node:test";
import assert from "node:assert/strict";

import {
  validateApplicationField,
  validateApplicationFields,
} from "../lib/applicationValidation.js";

test("accepts valid application fields including boundary lengths and 12-digit income", () => {
  const result = validateApplicationFields({
    fullName: "Ab",
    email: "applicant@example.com",
    employment: "Employed",
    annualIncome: "999999999999",
  });

  assert.equal(result.valid, true);
  assert.equal(result.errorCount, 0);
  assert.deepEqual(result.errors, {});
});

test("enforces fullName length boundaries (2 to 100 characters)", () => {
  assert.notEqual(validateApplicationField("fullName", "A"), "");
  assert.equal(validateApplicationField("fullName", "A".repeat(100)), "");
  assert.notEqual(validateApplicationField("fullName", "A".repeat(101)), "");
});

test("enforces email format and 254-character limit", () => {
  assert.notEqual(validateApplicationField("email", ""), "");
  assert.notEqual(validateApplicationField("email", "not-an-email"), "");
  assert.notEqual(
    validateApplicationField("email", `${"a".repeat(243)}@example.com`),
    ""
  );
  assert.equal(validateApplicationField("email", "valid.user@domain.co"), "");
});

test("enforces allowed employment options", () => {
  for (const option of ["Employed", "Self-employed", "Student", "Other"]) {
    assert.equal(validateApplicationField("employment", option), "");
  }

  assert.notEqual(validateApplicationField("employment", "Retired"), "");
  assert.notEqual(validateApplicationField("employment", ""), "");
});

test("enforces annualIncome as 1-12 digit integer", () => {
  assert.equal(validateApplicationField("annualIncome", "0"), "");
  assert.equal(validateApplicationField("annualIncome", "600000"), "");
  assert.equal(validateApplicationField("annualIncome", 999999999999), "");

  assert.notEqual(validateApplicationField("annualIncome", ""), "");
  assert.notEqual(validateApplicationField("annualIncome", "-100"), "");
  assert.notEqual(validateApplicationField("annualIncome", "100.50"), "");
  assert.notEqual(validateApplicationField("annualIncome", "1e5"), "");
  assert.notEqual(
    validateApplicationField("annualIncome", "1000000000000"),
    ""
  );
});

test("validateApplicationFields supports step-level subset validation", () => {
  const stepResult = validateApplicationFields(
    {
      fullName: "A",
      email: "bad",
      employment: "",
      annualIncome: "",
    },
    ["fullName", "email"]
  );

  assert.equal(stepResult.valid, false);
  assert.equal(stepResult.errorCount, 2);
  assert.ok(stepResult.errors.fullName);
  assert.ok(stepResult.errors.email);
  assert.equal(stepResult.errors.employment, undefined);
});
