
"use client";

import { useEffect, useState } from "react";
import {
  ALLOWED_EMPLOYMENT_OPTIONS,
  validateApplicationFields,
} from "../lib/applicationValidation";

const fields = [
  {
    name: "fullName",
    label: "Full name",
    type: "text",
    placeholder: "Enter your full name",
    autoComplete: "name",
  },
  {
    name: "email",
    label: "Email address",
    type: "email",
    placeholder: "name@example.com",
    autoComplete: "email",
  },
  {
    name: "employment",
    label: "Employment status",
    type: "select",
    options: ALLOWED_EMPLOYMENT_OPTIONS,
  },
  {
    name: "annualIncome",
    label: "Annual income",
    type: "number",
    placeholder: "e.g. 600000",
  },
];

export default function FinancialForm({
  values,
  onChange,
  onValidationError,
  onSubmit,
  onStepChange,
  submitting = false,
}) {
  const [step, setStep] = useState("details");
  const [fieldErrors, setFieldErrors] = useState({});

  useEffect(() => {
    onStepChange?.(step);
  }, [step, onStepChange]);

  function handleFieldChange(name, value) {
    if (fieldErrors[name]) {
      setFieldErrors((current) => {
        const next = { ...current };
        delete next[name];
        return next;
      });
    }

    onChange(name, value);
  }

  function validateAndContinue(event) {
    event.preventDefault();

    const validation = validateApplicationFields(
      values,
      fields.map((field) => field.name)
    );

    if (!validation.valid) {
      setFieldErrors(validation.errors);
      onValidationError?.(validation.errorCount);
      return;
    }

    setFieldErrors({});
    setStep("review");
  }

  if (step === "review") {
    return (
      <section className="form-card" aria-labelledby="review-heading">
        <div className="form-card-heading">
          <div>
            <span className="eyebrow">STEP 02 · REVIEW</span>
            <h3 id="review-heading">Review your application</h3>
            <p className="muted">
              Check your information carefully before submitting.
            </p>
          </div>

          <span className="form-tag">Final review</span>
        </div>

        <div className="review-list">
          {fields.map((field) => (
            <div className="review-row" key={field.name}>
              <span>{field.label}</span>
              <strong>{values[field.name]}</strong>
            </div>
          ))}
        </div>

        <div className="form-actions">
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setStep("details")}
            disabled={submitting}
          >
            Back to details
          </button>

          <button
            type="button"
            className="button button-primary"
            onClick={onSubmit}
            disabled={submitting}
          >
            {submitting ? "Submitting..." : "Submit application →"}
          </button>
        </div>
      </section>
    );
  }

  return (
    <form
      onSubmit={validateAndContinue}
      className="form-grid"
      noValidate
      aria-label="Financial application details"
    >
      {fields.map((field) => {
        const errorMessage = fieldErrors[field.name];
        const errorId = `${field.name}-error`;

        return (
          <label className="field" key={field.name}>
            <span>{field.label}</span>

            {field.type === "select" ? (
              <select
                name={field.name}
                required
                value={values[field.name] || ""}
                aria-invalid={Boolean(errorMessage)}
                aria-describedby={errorMessage ? errorId : undefined}
                onChange={(event) =>
                  handleFieldChange(field.name, event.target.value)
                }
              >
                <option value="">Select an option</option>

                {field.options.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            ) : (
              <input
                name={field.name}
                type={field.type}
                required
                min={field.type === "number" ? "0" : undefined}
                max={field.type === "number" ? "999999999999" : undefined}
                step={field.type === "number" ? "1" : undefined}
                inputMode={field.type === "number" ? "numeric" : undefined}
                autoComplete={field.autoComplete}
                placeholder={field.placeholder}
                value={values[field.name] || ""}
                aria-invalid={Boolean(errorMessage)}
                aria-describedby={errorMessage ? errorId : undefined}
                onChange={(event) =>
                  handleFieldChange(field.name, event.target.value)
                }
              />
            )}

            {errorMessage && (
              <span
                id={errorId}
                className="validation-error"
                role="alert"
              >
                {errorMessage}
              </span>
            )}
          </label>
        );
      })}

      <div className="form-actions">
        <button className="button button-primary" type="submit">
          Continue →
        </button>
      </div>
    </form>
  );
}
