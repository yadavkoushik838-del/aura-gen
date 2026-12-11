import React from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const socketListeners = new Map();
const mockSocket = {
  connected: true,
  emit: vi.fn(),
  on: vi.fn((event, handler) => {
    socketListeners.set(event, handler);
  }),
  disconnect: vi.fn(),
};

vi.mock("../lib/socket", () => ({
  createAuraSocket: () => mockSocket,
}));

vi.mock("../hooks/useTelemetry", () => ({
  useTelemetry: vi.fn(),
}));

import Home from "../app/page.jsx";

function createWizardConfig(title = "Guided Wizard") {
  return {
    version: 1,
    mode: "wizard",
    title,
    explanation: "Step-by-step guidance.",
    steps: [
      {
        id: "personal",
        title: "Personal details",
        description: "Basic info",
        fields: [
          { name: "fullName", label: "Full name", type: "text" },
          { name: "email", label: "Email address", type: "email" },
        ],
      },
      {
        id: "employment",
        title: "Employment details",
        description: "Work info",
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
        title: "Review your details",
        description: "Confirm",
        fields: [],
      },
    ],
  };
}

describe("Home page wizard step stability", () => {
  it("ignores automatic adapt-ui when AdaptiveWizard is already open and preserves step + values", async () => {
    socketListeners.clear();
    mockSocket.emit.mockReset();
    mockSocket.on.mockClear();

    render(<Home />);

    act(() => {
      socketListeners.get("connect")?.();
    });

    // Fill standard form values
    fireEvent.change(screen.getByLabelText(/full name/i), {
      target: { value: "Demo Applicant" },
    });
    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: "demo@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/employment status/i), {
      target: { value: "Employed" },
    });
    fireEvent.change(screen.getByLabelText(/annual income/i), {
      target: { value: "600000" },
    });

    // Trigger manual adaptation
    act(() => {
      socketListeners.get("adapt-ui")?.({
        adaptationType: "manual",
        score: 52,
        uiConfig: createWizardConfig("Manual Guided Form"),
      });
    });

    expect(await screen.findByText(/STEP 1 \/ 3/i)).toBeInTheDocument();

    // User advances to Step 2
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(screen.getByText(/STEP 2 \/ 3/i)).toBeInTheDocument();

    // Backend emits an automatic adaptation while user is already on Step 2
    act(() => {
      socketListeners.get("adapt-ui")?.({
        adaptationType: "automatic",
        score: 60,
        uiConfig: createWizardConfig("Automatic Replacement Form"),
      });
    });

    // Wizard must NOT reset back to Step 1 or overwrite title/values
    await waitFor(() => {
      expect(screen.getByText(/STEP 2 \/ 3/i)).toBeInTheDocument();
    });
    expect(
      screen.getByRole("heading", { name: "Manual Guided Form" })
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Automatic Replacement Form")
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText(/annual income/i)).toHaveValue(600000);
    expect(
      screen.getByText("Automatic adaptations").nextSibling
    ).toHaveTextContent("0");
  });

  it("emits activeMode wizard on adaptation and standard when returning to full form", async () => {
    socketListeners.clear();
    mockSocket.emit.mockReset();
    mockSocket.on.mockClear();

    render(<Home />);

    act(() => {
      socketListeners.get("connect")?.();
    });

    const initialContexts = mockSocket.emit.mock.calls
      .filter(([event]) => event === "ui-context")
      .map(([, payload]) => payload);
    expect(initialContexts.length).toBeGreaterThanOrEqual(1);
    expect(initialContexts.at(-1).activeMode).toBe("standard");

    act(() => {
      socketListeners.get("adapt-ui")?.({
        adaptationType: "manual",
        score: 40,
        uiConfig: createWizardConfig("Wizard Mode Test"),
      });
    });

    await screen.findByText(/STEP 1 \/ 3/i);

    const wizardContexts = mockSocket.emit.mock.calls
      .filter(([event]) => event === "ui-context")
      .map(([, payload]) => payload);
    expect(wizardContexts.at(-1).activeMode).toBe("wizard");

    fireEvent.click(screen.getByRole("button", { name: /return to full form/i }));

    await waitFor(() => {
      const latestContexts = mockSocket.emit.mock.calls
        .filter(([event]) => event === "ui-context")
        .map(([, payload]) => payload);
      expect(latestContexts.at(-1).activeMode).toBe("standard");
    });
  });
});
