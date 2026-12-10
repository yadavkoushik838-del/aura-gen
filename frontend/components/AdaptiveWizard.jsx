
"use client";

import { useEffect, useMemo, useState } from "react";
import { validateApplicationFields } from "../lib/applicationValidation";

function SafeField({ field, value, error, onChange }) {
  const allowed = ["text", "email", "number", "select"];

  if (!field || !allowed.includes(field.type)) return null;

  const inputId = `adaptive-${field.name}`;
  const errorId = `${inputId}-error`;
  const label = field.label || field.name;

  return (
    <label className="field" htmlFor={inputId}>
      <span>{label}</span>

      {field.type === "select" ? (
        <select
          id={inputId}
          name={field.name}
          value={value ?? ""}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) =>
            onChange(field.name, event.target.value)
          }
        >
          <option value="">Choose an option</option>
          {(Array.isArray(field.options) ? field.options : [])
            .filter((item) => typeof item === "string")
            .map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
        </select>
      ) : (
        <input
          id={inputId}
          name={field.name}
          type={field.type}
          min={field.type === "number" ? "0" : undefined}
          max={field.type === "number" ? "999999999999" : undefined}
          step={field.type === "number" ? "1" : undefined}
          inputMode={field.type === "number" ? "numeric" : undefined}
          placeholder={field.placeholder || ""}
          value={value ?? ""}
          required={field.required !== false}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) =>
            onChange(field.name, event.target.value)
          }
        />
      )}

      {error && (
        <span id={errorId} className="validation-error" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

export default function AdaptiveWizard({
  config,
  values,
  onChange,
  onValidationError,
  onExit,
  onSubmit,
  onStepChange,
  submitting = false,
}) {
  const [stepIndex, setStepIndex] = useState(0);
  const [validationMessage, setValidationMessage] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});

  const steps = Array.isArray(config?.steps) ? config.steps : [];

  useEffect(() => {
    setValidationMessage("");
    setFieldErrors({});
    setStepIndex((current) =>
      steps.length === 0 || current >= steps.length ? 0 : current
    );
  }, [config, steps.length]);

  const safeStepIndex = Math.min(
    stepIndex,
    Math.max(steps.length - 1, 0)
  );

  const step = steps[safeStepIndex];

  const summary = useMemo(
    () =>
      Object.entries(values || {}).filter(([, value]) =>
        String(value ?? "").trim()
      ),
    [values]
  );

  useEffect(() => {
    if (step?.id && typeof onStepChange === "function") {
      onStepChange(step.id);
    }
  }, [step?.id, onStepChange]);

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

  function handleContinue() {
    if (!step || submitting) return;

    setValidationMessage("");

    const requiredFieldNames = (step.fields || [])
      .filter(
        (field) =>
          field &&
          field.required !== false &&
          typeof field.name === "string"
      )
      .map((field) => field.name);

    if (requiredFieldNames.length > 0) {
      const validation = validateApplicationFields(values, requiredFieldNames);

      if (!validation.valid) {
        setFieldErrors(validation.errors);
        setValidationMessage(
          Object.values(validation.errors)[0] ||
            "Please check the highlighted fields."
        );
        onValidationError?.(validation.errorCount);
        return;
      }
    }

    setFieldErrors({});
    setStepIndex((current) => current + 1);
  }

  function handleBack() {
    setValidationMessage("");
    setFieldErrors({});
    setStepIndex((current) => Math.max(0, current - 1));
  }

  if (!step || steps.length === 0) {
    return (
      <p className="muted" role="alert">
        The adaptive form configuration is unavailable. Return to
        the standard form and try again.
      </p>
    );
  }

  const progress = ((safeStepIndex + 1) / steps.length) * 100;
  const isLastStep = safeStepIndex === steps.length - 1;

  return (
    <section
      className="wizard-card"
      aria-label="AuraGen adaptive form"
    >
      <div className="wizard-topline">
        <div>
          <span className="eyebrow">AURAGEN ADAPTIVE MODE</span>
          <h2 className="wizard-title">
            {config.title || "Let's make this easier"}
          </h2>
        </div>

        <span className="step-count" aria-live="polite">
          STEP {safeStepIndex + 1} / {steps.length}
        </span>
      </div>

      <div
        className="progress-track"
        role="progressbar"
        aria-label="Form completion"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress)}
      >
        <div
          className="progress-fill"
          style={{ width: `${progress}%` }}
        />
      </div>

      {config.explanation && (
        <p className="muted">{config.explanation}</p>
      )}

      <div className="wizard-step">
        {validationMessage && (
          <p className="validation-error" role="alert">
            {validationMessage}
          </p>
        )}

        <span className="eyebrow">
          STEP {String(safeStepIndex + 1).padStart(2, "0")}
        </span>

        <h3>{step.title || "Complete this step"}</h3>

        {step.description && (
          <p className="muted">{step.description}</p>
        )}

        {step.id === "review" ? (
          <div className="review-list">
            {summary.length > 0 ? (
              summary.map(([key, value]) => (
                <div className="review-row" key={key}>
                  <span>
                    {key
                      .replace(/[A-Z]/g, (match) => ` ${match}`)
                      .replace(/^./, (match) => match.toUpperCase())}
                  </span>
                  <strong>{String(value)}</strong>
                </div>
              ))
            ) : (
              <p className="muted">No details entered yet.</p>
            )}
          </div>
        ) : (
          <div className="form-grid">
            {(Array.isArray(step.fields) ? step.fields : []).map(
              (field, index) => (
                <SafeField
                  key={field?.name || index}
                  field={field}
                  value={values?.[field?.name]}
                  error={fieldErrors[field?.name]}
                  onChange={handleFieldChange}
                />
              )
            )}
          </div>
        )}
      </div>

      <div className="wizard-actions">
        <button
          type="button"
          className="button button-secondary"
          onClick={() =>
            safeStepIndex === 0 ? onExit() : handleBack()
          }
          disabled={submitting}
        >
          {safeStepIndex === 0 ? "Return to full form" : "Back"}
        </button>

        {isLastStep ? (
          <button
            type="button"
            className="button button-primary"
            onClick={onSubmit}
            disabled={submitting}
          >
            {submitting ? "Submitting..." : "Finish review"}
          </button>
        ) : (
          <button
            type="button"
            className="button button-primary"
            onClick={handleContinue}
            disabled={submitting}
          >
            Continue <span aria-hidden="true">→</span>
          </button>
        )}
      </div>
    </section>
  );
}
