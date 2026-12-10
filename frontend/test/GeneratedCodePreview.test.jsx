import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mockTransform = vi.fn();

vi.mock("@babel/standalone", () => ({
  transform: (...args) => mockTransform(...args),
  default: {
    transform: (...args) => mockTransform(...args),
  },
}));

import GeneratedCodePreview from "../components/GeneratedCodePreview.jsx";

describe("GeneratedCodePreview", () => {
  beforeEach(() => {
    mockTransform.mockReset();
  });

  it("validates with backend, dynamically loads Babel, compiles, and renders sandboxed iframe", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: true, issues: [] }),
    });
    vi.stubGlobal("fetch", fetchMock);

    mockTransform.mockReturnValue({
      code: "exports.default = function Preview() { return React.createElement('div', null, 'Safe'); };",
    });

    render(<GeneratedCodePreview />);

    expect(
      screen.queryByTitle("AuraGen generated component preview")
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /validate, compile and preview/i })
    );

    await waitFor(() => {
      expect(
        screen.getByTitle("AuraGen generated component preview")
      ).toBeInTheDocument();
    });

    const iframe = screen.getByTitle("AuraGen generated component preview");
    expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
    expect(iframe.getAttribute("srcdoc")).toContain("Content-Security-Policy");
    expect(screen.getByText(/preview up to date/i)).toBeInTheDocument();
    expect(mockTransform).toHaveBeenCalledTimes(1);
  });

  it("displays backend validation rejection without compiling or rendering preview", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({
        valid: false,
        issues: ['Access to "window" is not allowed.'],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<GeneratedCodePreview />);

    fireEvent.click(
      screen.getByRole("button", { name: /validate, compile and preview/i })
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Access to "window" is not allowed\./i)
      ).toBeInTheDocument();
    });

    expect(mockTransform).not.toHaveBeenCalled();
    expect(
      screen.queryByTitle("AuraGen generated component preview")
    ).not.toBeInTheDocument();
  });

  it("handles Babel compilation failure safely", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: true, issues: [] }),
    });
    vi.stubGlobal("fetch", fetchMock);

    mockTransform.mockImplementation(() => {
      throw new Error("Simulated Babel transform failure");
    });

    render(<GeneratedCodePreview />);

    fireEvent.click(
      screen.getByRole("button", { name: /validate, compile and preview/i })
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Simulated Babel transform failure/i)
      ).toBeInTheDocument();
    });

    expect(
      screen.getByText("Validation / compilation failed")
    ).toBeInTheDocument();
  });

  it("streams NDJSON tokens from backend and handles cancellation", async () => {
    const encoder = new TextEncoder();
    let streamController;

    const streamBody = new ReadableStream({
      start(controller) {
        streamController = controller;
        controller.enqueue(
          encoder.encode(
            `${JSON.stringify({
              type: "token",
              token: "export default function Preview() {",
            })}\n`
          )
        );
      },
    });

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      body: streamBody,
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<GeneratedCodePreview initialSource="const initial = 1;" />);

    fireEvent.click(screen.getByRole("button", { name: /generate with ai/i }));

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /cancel generation/i })
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /cancel generation/i }));

    try {
      streamController.close();
    } catch {
      // Stream may already be closed after abort.
    }

    await waitFor(() => {
      expect(screen.getByText(/AI generation cancelled\./i)).toBeInTheDocument();
    });

    expect(screen.getByLabelText(/generated jsx source/i)).toHaveValue(
      "const initial = 1;"
    );
  });

  it("handles stream HTTP failure cleanly", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<GeneratedCodePreview />);

    fireEvent.click(screen.getByRole("button", { name: /generate with ai/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/AI generation request failed \(HTTP 503\)/i)
      ).toBeInTheDocument();
    });

    expect(screen.getByText("AI generation failed")).toBeInTheDocument();
  });

  it("permits h5 and h6 tags in the sandboxed iframe renderer", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: true, issues: [] }),
    });
    vi.stubGlobal("fetch", fetchMock);

    mockTransform.mockReturnValue({
      code: "exports.default = function Preview() { return React.createElement('footer', null, React.createElement('h5', null, 'Footer Title'), React.createElement('h6', null, 'Subnote')); };",
    });

    render(<GeneratedCodePreview />);

    fireEvent.click(
      screen.getByRole("button", { name: /validate, compile and preview/i })
    );

    await waitFor(() => {
      expect(
        screen.getByTitle("AuraGen generated component preview")
      ).toBeInTheDocument();
    });

    const iframe = screen.getByTitle("AuraGen generated component preview");
    const srcdoc = iframe.getAttribute("srcdoc");
    expect(srcdoc).toContain('"h5"');
    expect(srcdoc).toContain('"h6"');
  });
});
