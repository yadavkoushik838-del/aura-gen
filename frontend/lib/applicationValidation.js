export const ALLOWED_EMPLOYMENT_OPTIONS = [
  "Employed",
  "Self-employed",
  "Student",
  "Other",
];

const ALLOWED_EMPLOYMENT_SET = new Set(ALLOWED_EMPLOYMENT_OPTIONS);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ANNUAL_INCOME_PATTERN = /^\d{1,12}$/;

/**
 * Validates a single financial application field using the exact same
 * constraints enforced by backend/src/application.js.
 */
export function validateApplicationField(name, rawValue) {
  const value =
    typeof rawValue === "string" || typeof rawValue === "number"
      ? String(rawValue).trim()
      : "";

  switch (name) {
    case "fullName": {
      if (value.length < 2 || value.length > 100) {
        return "Enter a name between 2 and 100 characters.";
      }
      return "";
    }

    case "email": {
      if (!value || value.length > 254 || !EMAIL_PATTERN.test(value)) {
        return "Enter a valid email address.";
      }
      return "";
    }

    case "employment": {
      if (!ALLOWED_EMPLOYMENT_SET.has(value)) {
        return "Choose a valid employment status.";
      }
      return "";
    }

    case "annualIncome": {
      if (
        !ANNUAL_INCOME_PATTERN.test(value) ||
        !Number.isSafeInteger(Number(value))
      ) {
        return "Enter a valid annual income (1 to 12 whole digits).";
      }
      return "";
    }

    default:
      return "";
  }
}

/**
 * Validates a list of field names against form values and returns
 * a map of { [fieldName]: errorMessage } plus errorCount.
 */
export function validateApplicationFields(values = {}, fieldNames) {
  const names =
    Array.isArray(fieldNames) && fieldNames.length > 0
      ? fieldNames
      : ["fullName", "email", "employment", "annualIncome"];

  const errors = {};

  for (const name of names) {
    const message = validateApplicationField(name, values?.[name]);
    if (message) {
      errors[name] = message;
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errorCount: Object.keys(errors).length,
    errors,
  };
}
