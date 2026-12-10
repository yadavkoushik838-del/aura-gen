import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import FinancialForm from "../components/FinancialForm.jsx";

function ControlledFinancialForm({
  initialValues = {
    fullName: "",
    email: "",
    employment: "",
    annualIncome: "",
  },
  onValidationError = vi.fn(),
  onSubmit = vi.fn(),
  onStepChange = vi.fn(),
  submitting = false,
}) {
  const [values, setValues] = useState(initialValues);

  return (
    <FinancialForm
      values={values}
      onChange={(name, value) =>
        setValues((prev) => ({ ...prev, [name]: value }))
      }
      onValidationError={onValidationError}
      onSubmit={onSubmit}
      onStepChange={onStepChange}
      submitting={submitting}
    />
  );
}

describe("FinancialForm", () => {
  it("renders all financial fields and reports validation errors for empty submission", () => {
    const onValidationError = vi.fn();
    render(<ControlledFinancialForm onValidationError={onValidationError} />);

    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    expect(onValidationError).toHaveBeenCalledWith(4);
    expect(
      screen.getByText("Enter a name between 2 and 100 characters.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Enter a valid email address.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Choose a valid employment status.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("Enter a valid annual income (1 to 12 whole digits).")
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/full name/i)).toHaveAttribute(
      "aria-invalid",
      "true"
    );
  });

  it("rejects decimal annualIncome and clears field error on edit", () => {
    const onValidationError = vi.fn();
    render(
      <ControlledFinancialForm
        initialValues={{
          fullName: "Demo Applicant",
          email: "demo@example.com",
          employment: "Employed",
          annualIncome: "50000.75",
        }}
        onValidationError={onValidationError}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(onValidationError).toHaveBeenCalledWith(1);

    const incomeInput = screen.getByLabelText(/annual income/i);
    expect(incomeInput).toHaveAttribute("aria-invalid", "true");

    fireEvent.change(incomeInput, { target: { value: "500000" } });
    expect(incomeInput).toHaveAttribute("aria-invalid", "false");
  });

  it("advances to review step with valid inputs and calls onSubmit", () => {
    const onSubmit = vi.fn();
    const onStepChange = vi.fn();

    render(
      <ControlledFinancialForm
        initialValues={{
          fullName: "Demo Applicant",
          email: "demo@example.com",
          employment: "Self-employed",
          annualIncome: "750000",
        }}
        onSubmit={onSubmit}
        onStepChange={onStepChange}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    expect(
      screen.getByRole("heading", { name: /review your application/i })
    ).toBeInTheDocument();
    expect(screen.getByText("Demo Applicant")).toBeInTheDocument();
    expect(screen.getByText("demo@example.com")).toBeInTheDocument();
    expect(onStepChange).toHaveBeenCalledWith("review");

    fireEvent.click(
      screen.getByRole("button", { name: /submit application/i })
    );
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("disables review actions while submitting", () => {
    render(
      <ControlledFinancialForm
        initialValues={{
          fullName: "Demo Applicant",
          email: "demo@example.com",
          employment: "Employed",
          annualIncome: "600000",
        }}
        submitting={true}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /continue/i }));

    expect(
      screen.getByRole("button", { name: /back to details/i })
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /submitting/i })
    ).toBeDisabled();
  });
});
