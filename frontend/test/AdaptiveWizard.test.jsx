import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import AdaptiveWizard from "../components/AdaptiveWizard.jsx";

const SAMPLE_CONFIG = {
  version: 1,
  mode: "wizard",
  title: "Guided Application",
  explanation: "Let us complete this one step at a time.",
  steps: [
    {
      id: "personal",
      title: "Personal details",
      description: "Enter your name and email.",
      fields: [
        { name: "fullName", label: "Full name", type: "text" },
        { name: "email", label: "Email address", type: "email" },
      ],
    },
    {
      id: "employment",
      title: "Employment details",
      description: "Share your employment and income.",
      fields: [
        {
          name: "employment",
          label: "Employment status",
          type: "select",
          options: ["Employed", "Self-employed", "Student", "Other"],
        },
        { name: "annualIncome", label: "Annual income", type: "number" },
      ],
    },
    {
      id: "review",
      title: "Review details",
      description: "Confirm before submitting.",
      fields: [],
    },
  ],
};

function ControlledWizard({
  config = SAMPLE_CONFIG,
  initialValues = {
    fullName: "",
    email: "",
    employment: "",
    annualIncome: "",
  },
  onValidationError = vi.fn(),
  onExit = vi.fn(),
  onSubmit = vi.fn(),
  onStepChange = vi.fn(),
}) {
  const [values, setValues] = useState(initialValues);

  return (
    <AdaptiveWizard
      config={config}
      values={values}
      onChange={(name, value) =>
        setValues((prev) => ({ ...prev, [name]: value }))
      }
      onValidationError={onValidationError}
      onExit={onExit}
      onSubmit={onSubmit}
      onStepChange={onStepChange}
    />
  );
}

describe("AdaptiveWizard", () => {
  it("renders unavailable message when config has no steps", () => {
    render(<ControlledWizard config={{ steps: [] }} />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      /adaptive form configuration is unavailable/i
    );
  });

  it("blocks step advance and reports validation error count on invalid personal details", () => {
    const onValidationError = vi.fn();
    render(
      <ControlledWizard
        initialValues={{
          fullName: "A",
          email: "invalid-email",
          employment: "",
          annualIncome: "",
        }}
        onValidationError={onValidationError}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    expect(onValidationError).toHaveBeenCalledWith(2);
    expect(screen.getByText(/STEP 1 \/ 3/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/full name/i)).toHaveAttribute(
      "aria-invalid",
      "true"
    );
    expect(screen.getByLabelText(/email address/i)).toHaveAttribute(
      "aria-invalid",
      "true"
    );
  });

  it("navigates across all steps, validates income integer format, and submits", () => {
    const onSubmit = vi.fn();
    const onValidationError = vi.fn();
    const onStepChange = vi.fn();

    render(
      <ControlledWizard
        initialValues={{
          fullName: "Demo Applicant",
          email: "demo@example.com",
          employment: "Employed",
          annualIncome: "123.45",
        }}
        onSubmit={onSubmit}
        onValidationError={onValidationError}
        onStepChange={onStepChange}
      />
    );

    // Step 1 -> Step 2
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(screen.getByText(/STEP 2 \/ 3/i)).toBeInTheDocument();
    expect(onStepChange).toHaveBeenCalledWith("employment");

    // Reject decimal annualIncome on Step 2
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(onValidationError).toHaveBeenCalledWith(1);
    expect(screen.getByText(/STEP 2 \/ 3/i)).toBeInTheDocument();

    // Fix income -> Step 3
    fireEvent.change(screen.getByLabelText(/annual income/i), {
      target: { value: "600000" },
    });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(screen.getByText(/STEP 3 \/ 3/i)).toBeInTheDocument();
    expect(onStepChange).toHaveBeenCalledWith("review");

    // Submit on review step
    fireEvent.click(screen.getByRole("button", { name: /finish review/i }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("calls onExit when returning to full form from step 1", () => {
    const onExit = vi.fn();
    render(<ControlledWizard onExit={onExit} />);

    fireEvent.click(
      screen.getByRole("button", { name: /return to full form/i })
    );
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("preserves current wizard step and form values if config updates while already active", () => {
    const { rerender } = render(
      <AdaptiveWizard
        config={SAMPLE_CONFIG}
        values={{
          fullName: "Demo Applicant",
          email: "demo@example.com",
          employment: "Employed",
          annualIncome: "600000",
        }}
        onChange={vi.fn()}
        onExit={vi.fn()}
        onSubmit={vi.fn()}
      />
    );

    // Move to Step 2 (Employment details)
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(screen.getByText(/STEP 2 \/ 3/i)).toBeInTheDocument();

    // Update config prop as if an automatic adaptation arrived
    rerender(
      <AdaptiveWizard
        config={{
          ...SAMPLE_CONFIG,
          title: "Updated Adaptive Title",
        }}
        values={{
          fullName: "Demo Applicant",
          email: "demo@example.com",
          employment: "Employed",
          annualIncome: "600000",
        }}
        onChange={vi.fn()}
        onExit={vi.fn()}
        onSubmit={vi.fn()}
      />
    );

    expect(screen.getByText(/STEP 2 \/ 3/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/annual income/i)).toHaveValue(600000);
  });
});
