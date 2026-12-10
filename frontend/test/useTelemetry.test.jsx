import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useTelemetry } from "../hooks/useTelemetry.js";

function TelemetryHarness({ socket, enabled = true }) {
  useTelemetry({ socket, enabled });
  return (
    <div>
      <button type="button">Interactive Button</button>
    </div>
  );
}

describe("useTelemetry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T10:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("emits hesitation and pointerMovements counts without sending coordinates", () => {
    const emit = vi.fn();
    const socket = { connected: true, emit };

    render(<TelemetryHarness socket={socket} />);

    // Advance beyond 4500ms hesitation threshold and move pointer >= 120px
    vi.advanceTimersByTime(5000);
    fireEvent.pointerMove(window, { clientX: 10, clientY: 10 });

    expect(emit).toHaveBeenCalledWith("telemetry", { hesitations: 1 });

    fireEvent.pointerMove(window, { clientX: 200, clientY: 10 });
    expect(emit).toHaveBeenCalledWith("telemetry", { pointerMovements: 1 });

    for (const [, payload] of emit.mock.calls) {
      expect(payload).not.toHaveProperty("x");
      expect(payload).not.toHaveProperty("y");
      expect(payload).not.toHaveProperty("clientX");
      expect(payload).not.toHaveProperty("clientY");
    }
  });

  it("detects repeated clicks and rage clicks on interactive controls", () => {
    const emit = vi.fn();
    const socket = { connected: true, emit };

    render(<TelemetryHarness socket={socket} />);
    const button = screen.getByRole("button", { name: /interactive button/i });

    fireEvent.click(button);
    vi.advanceTimersByTime(100);
    fireEvent.click(button);
    expect(emit).toHaveBeenCalledWith("telemetry", { repeatedClicks: 1 });

    vi.advanceTimersByTime(100);
    fireEvent.click(button);
    vi.advanceTimersByTime(100);
    fireEvent.click(button);

    expect(emit).toHaveBeenCalledWith("telemetry", {
      rageClicks: 1,
      repeatedClicks: 1,
    });
  });

  it("does not emit telemetry when disconnected or disabled", () => {
    const emit = vi.fn();
    render(<TelemetryHarness socket={{ connected: false, emit }} />);

    vi.advanceTimersByTime(6000);
    fireEvent.pointerMove(window, { clientX: 100, clientY: 100 });
    fireEvent.click(screen.getByRole("button", { name: /interactive button/i }));

    expect(emit).not.toHaveBeenCalled();
  });
});
