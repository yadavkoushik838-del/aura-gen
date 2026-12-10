
"use client";

import { useEffect, useRef, useState } from "react";
let babelLoaderPromise = null;

async function loadBabel() {
  if (typeof window === "undefined") {
    throw new Error("JSX compilation is only available in the browser.");
  }

  if (!babelLoaderPromise) {
    babelLoaderPromise = import("@babel/standalone").catch((err) => {
      babelLoaderPromise = null;
      throw err;
    });
  }

  const babelModule = await babelLoaderPromise;
  return babelModule.default || babelModule;
}

const API_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.NEXT_PUBLIC_SOCKET_URL ||
  "http://localhost:4000";

const DEFAULT_SOURCE = `
import React from "react";

export default function Preview() {
  return (
    <div>
      <h2>AuraGen Dynamic Preview</h2>
      <p>Your JSX component was compiled successfully.</p>
      <button type="button">Preview Button</button>
    </div>
  );
}
`;

const ALLOWED_TAGS = [
  "div",
  "span",
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "section",
  "article",
  "header",
  "main",
  "footer",
  "strong",
  "em",
  "small",
  "ul",
  "ol",
  "li",
  "button",
  "label",
  "input",
  "select",
  "option",
  "textarea",
  "form",
  "fieldset",
  "legend",
  "img",
  "hr",
  "br",
];

function createSandboxDocument(compiledCode) {
  const safeCode = JSON.stringify(compiledCode)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta
  http-equiv="Content-Security-Policy"
  content="
    default-src 'none';
    script-src 'unsafe-inline' 'unsafe-eval';
    style-src 'unsafe-inline';
    img-src data: blob:;
    connect-src 'none';
    form-action 'none';
    frame-src 'none';
    object-src 'none';
    base-uri 'none';
  "
>
<style>
  body {
    font-family: Arial, sans-serif;
    padding: 20px;
    color: #202938;
    background: #ffffff;
  }

  button {
    padding: 9px 15px;
    border: 0;
    border-radius: 6px;
    background: #2563eb;
    color: white;
    cursor: pointer;
  }

  input,
  select,
  textarea {
    max-width: 100%;
    box-sizing: border-box;
  }

  .preview-error {
    color: #b91c1c;
    white-space: pre-wrap;
  }
</style>
</head>
<body>
<div id="preview-root"></div>

<script>
(function () {
  "use strict";

  const compiledCode = ${safeCode};
  const root = document.getElementById("preview-root");
  // Intercept all preview form submissions before browser navigation.
root.addEventListener(
  "submit",
  function (event) {
    const form = event.target;

    if (!(form instanceof HTMLFormElement)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    let feedback = form.querySelector("[data-preview-feedback]");

    if (!feedback) {
      feedback = document.createElement("p");
      feedback.setAttribute("data-preview-feedback", "");
      feedback.setAttribute("role", "status");
      form.appendChild(feedback);
    }

    feedback.textContent =
      "Form submitted successfully in preview. No data was sent.";
  },
  true
);
  const React = {
    Fragment: Symbol("Fragment"),

    createElement(type, props, ...children) {
      const nextProps = { ...(props || {}) };

      if (children.length === 1) {
        nextProps.children = children[0];
      } else if (children.length > 1) {
        nextProps.children = children;
      }

      return {
        type,
        props: nextProps,
      };
    },
  };

  const jsxRuntime = {
    Fragment: React.Fragment,

    jsx(type, props, key) {
      const nextProps = { ...(props || {}) };

      if (key !== undefined) {
        nextProps.key = key;
      }

      return React.createElement(type, nextProps);
    },

    jsxs(type, props, key) {
      const nextProps = { ...(props || {}) };

      if (key !== undefined) {
        nextProps.key = key;
      }

      return React.createElement(type, nextProps);
    },
  };

  function renderNode(node, parent) {
    if (
      node === null ||
      node === undefined ||
      typeof node === "boolean"
    ) {
      return;
    }

    if (Array.isArray(node)) {
      node.forEach((child) => renderNode(child, parent));
      return;
    }

    if (
      typeof node === "string" ||
      typeof node === "number"
    ) {
      parent.appendChild(
        document.createTextNode(String(node))
      );
      return;
    }

    if (!node || typeof node !== "object") {
      return;
    }

    if (node.type === React.Fragment) {
      renderNode(node.props.children, parent);
      return;
    }

    if (typeof node.type === "function") {
      const result = node.type(node.props || {});
      renderNode(result, parent);
      return;
    }

    if (
      typeof node.type !== "string" ||
      !${JSON.stringify(ALLOWED_TAGS)}.includes(node.type)
    ) {
      throw new Error(
        "Unsupported preview element: " +
          (
            typeof node.type === "string"
              ? node.type
              : Object.prototype.toString.call(node.type)
          )
      );
    }

    const element = document.createElement(node.type);
    const props = node.props || {};

    for (const [name, value] of Object.entries(props)) {
      if (
        name === "children" ||
        name === "key" ||
        name === "ref" ||
        name === "dangerouslySetInnerHTML" ||
        /^on/i.test(name)
      ) {
        continue;
      }

      if (
        name === "style" &&
        value &&
        typeof value === "object"
      ) {
        for (const [property, styleValue] of Object.entries(value)) {
          if (
            typeof styleValue === "string" ||
            typeof styleValue === "number"
          ) {
            const safeValue = String(styleValue);

            if (
              !/url\\s*\\(|expression\\s*\\(|@import/i.test(safeValue)
            ) {
              element.style[property] = safeValue;
            }
          }
        }

        continue;
      }

      const allowed =
        name === "className" ||
        name === "htmlFor" ||
        name === "id" ||
        name === "title" ||
        name === "role" ||
        name === "type" ||
        name === "placeholder" ||
        name === "value" ||
        name === "defaultValue" ||
        name === "name" ||
        name === "disabled" ||
        name === "required" ||
        name === "multiple" ||
        name === "selected" ||
        name === "checked" ||
        name === "readOnly" ||
        name === "autoComplete" ||
        name === "min" ||
        name === "max" ||
        name === "step" ||
        name === "rows" ||
        name === "cols" ||
        name === "maxLength" ||
        name === "minLength" ||
        name === "pattern" ||
        name === "accept" ||
        name === "alt" ||
        name === "src" ||
        name.startsWith("aria-") ||
        name.startsWith("data-");

      if (
        !allowed ||
        typeof value === "object" ||
        value === null
      ) {
        continue;
      }

      if (
        name === "src" &&
        !/^data:image\\//i.test(String(value)) &&
        !/^blob:/i.test(String(value))
      ) {
        continue;
      }

      const attributeName =
        name === "className"
          ? "class"
          : name === "htmlFor"
            ? "for"
            : name;

      const booleanAttributes = [
        "disabled",
        "required",
        "multiple",
        "selected",
        "checked",
        "readOnly",
      ];

      if (booleanAttributes.includes(name)) {
        if (value === true) {
          element.setAttribute(attributeName, "");
        }

        continue;
      }

      element.setAttribute(
        attributeName,
        String(value)
      );
    }

    parent.appendChild(element);

    renderNode(props.children, element);

    // Handle form submission locally inside the isolated preview.
    if (node.type === "form") {
      element.addEventListener("submit", function (event) {
        event.preventDefault();

        let feedback = element.querySelector("[data-preview-feedback]");

        if (!feedback) {
          feedback = document.createElement("p");
          feedback.setAttribute("data-preview-feedback", "");
          feedback.setAttribute("role", "status");
          element.appendChild(feedback);
        }

        feedback.textContent =
          "Form submitted successfully in preview. No data was sent.";
      });
    }
    
    // Apply select values after option elements have been rendered.
    if (node.type === "select") {
      const selectedValue =
        props.value !== undefined
          ? props.value
          : props.defaultValue;

      if (
        Array.isArray(selectedValue) &&
        element.multiple
      ) {
        const selectedValues = new Set(
          selectedValue.map(String)
        );

        for (const option of element.options) {
          option.selected = selectedValues.has(
            option.value
          );
        }
      } else if (
        selectedValue !== undefined &&
        selectedValue !== null &&
        typeof selectedValue !== "object"
      ) {
        element.value = String(selectedValue);
      }
    }
  }

  try {
    const module = { exports: {} };

    function requireModule(name) {
      if (name === "react") {
        return React;
      }

      if (name === "react/jsx-runtime") {
        return jsxRuntime;
      }

      if (name === "react/jsx-dev-runtime") {
        return jsxRuntime;
      }

      throw new Error(
        "Module is not available in preview: " + name
      );
    }

    const execute = new Function(
      "React",
      "module",
      "exports",
      "require",
      compiledCode
    );

    execute(
      React,
      module,
      module.exports,
      requireModule
    );

    const Component =
      module.exports.default || module.exports;

    if (typeof Component !== "function") {
      throw new Error(
        "Generated source must export a default React component."
      );
    }

    renderNode(
      React.createElement(Component, null),
      root
    );
  } catch (error) {
    const message = document.createElement("pre");

    message.className = "preview-error";
    message.textContent =
      error.message || "Preview rendering failed.";

    root.replaceChildren(message);
  }
})();
</script>
</body>
</html>`;
}

export default function GeneratedCodePreview({
  initialSource = DEFAULT_SOURCE,
}) {
  const [source, setSource] = useState(initialSource);
  const [previewDocument, setPreviewDocument] = useState("");
  const [compiledSource, setCompiledSource] = useState("");
  const [previewRefreshFailed, setPreviewRefreshFailed] = useState(false);

  const isPreviewOutdated =
    Boolean(previewDocument) && source !== compiledSource;

  const [error, setError] = useState("");
  const [status, setStatus] = useState("Not compiled");
  const [isValidating, setIsValidating] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);

  const activeControllerRef = useRef(null);
  const isMountedRef = useRef(false);

  const validationLockRef = useRef(false);
  const generationLockRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;

    return () => {
      isMountedRef.current = false;

      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
    };
  }, []);

  // STEP 1: Validate and compile generated JSX.
  async function compileAndPreview(
    sourceToCompile = source,
    options = {}
  ) {
    const externalSignal = options.signal;

    if (
      validationLockRef.current ||
      (generationLockRef.current && !externalSignal)
    ) {
      return false;
    }

    if (!isMountedRef.current) {
      return false;
    }

    const controller = externalSignal
      ? null
      : new AbortController();

    const requestSignal =
      externalSignal || controller.signal;

    if (requestSignal.aborted) {
      return false;
    }

    validationLockRef.current = true;

    if (controller) {
      activeControllerRef.current = controller;
    }

    setError("");
    setIsValidating(true);
    setStatus("Validating generated code with backend...");

    try {
      if (
        typeof sourceToCompile !== "string" ||
        !sourceToCompile.trim()
      ) {
        throw new Error("Generated source cannot be empty.");
      }

      if (sourceToCompile.length > 20000) {
        throw new Error(
          "Generated source exceeds 20,000 characters."
        );
      }

      const response = await fetch(
        `${API_URL}/api/generated-code/validate`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            source: sourceToCompile,
          }),
          signal: requestSignal,
        }
      );

      if (requestSignal.aborted || !isMountedRef.current) {
        return false;
      }

      const validationResult = await response.json();

      if (requestSignal.aborted || !isMountedRef.current) {
        return false;
      }

      if (!response.ok || validationResult.valid !== true) {
        const issues = Array.isArray(validationResult.issues)
          ? validationResult.issues
              .map((issue) =>
                typeof issue === "string"
                  ? issue
                  : issue.message || JSON.stringify(issue)
              )
              .join("\n")
          : "";

        throw new Error(
          issues ||
            validationResult.message ||
            "Backend security validation rejected the generated code."
        );
      }

      setStatus(
        "Backend validation successful. Compiling JSX..."
      );

      setStatus(
        "Backend validation successful. Loading JSX compiler..."
      );

      const Babel = await loadBabel();

      if (requestSignal.aborted || !isMountedRef.current) {
        return false;
      }

      setStatus(
        "Backend validation successful. Compiling JSX..."
      );

      const result = Babel.transform(sourceToCompile, {
        filename: "GeneratedPreview.jsx",
        sourceType: "module",
        presets: [
          ["env", { modules: "commonjs" }],
          ["react", { runtime: "classic" }],
        ],
      });

      if (requestSignal.aborted || !isMountedRef.current) {
        return false;
      }

      if (!result.code) {
        throw new Error("Babel did not produce compiled code.");
      }

      setPreviewDocument(
        createSandboxDocument(result.code)
      );

      setCompiledSource(sourceToCompile);
      setPreviewRefreshFailed(false);

      setStatus(
        "Backend validation successful. Compilation successful."
      );

      return true;
    } catch (compileError) {
      if (
        requestSignal.aborted ||
        compileError.name === "AbortError" ||
        !isMountedRef.current
      ) {
        return false;
      }

      setError(
        compileError.message ||
          "Generated code validation or compilation failed."
      );

      if (!externalSignal) {
        setPreviewRefreshFailed(true);
      }

      setStatus("Validation / compilation failed");

      return false;
    } finally {
      if (controller) {
        if (activeControllerRef.current === controller) {
          activeControllerRef.current = null;
        }
      }

      validationLockRef.current = false;

      if (isMountedRef.current) {
        setIsValidating(false);
      }
    }
  }

  // STEP 2: Stream JSX tokens from the backend.
  async function generateWithAI() {
    if (
      generationLockRef.current ||
      validationLockRef.current ||
      !isMountedRef.current
    ) {
      return;
    }

    generationLockRef.current = true;

    const previousSource = source;
    const controller = new AbortController();

    activeControllerRef.current = controller;

    let generatedSource = "";
    let buffer = "";
    let completionEvent = null;
    let reader = null;

    setIsGenerating(true);
    setError("");
    setStatus("Connecting to AuraGen AI...");

    try {
      const response = await fetch(
        `${API_URL}/api/generated-code/stream`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/x-ndjson",
          },
          body: JSON.stringify({}),
          signal: controller.signal,
        }
      );

      if (controller.signal.aborted || !isMountedRef.current) {
        return;
      }

      if (!response.ok) {
        throw new Error(
          `AI generation request failed (HTTP ${response.status}).`
        );
      }

      if (!response.body) {
        throw new Error(
          "Streaming response is not supported by this browser."
        );
      }

      reader = response.body.getReader();

      const decoder = new TextDecoder();

      setStatus("Receiving JSX tokens from Ollama...");

      function processEventLine(line) {
        const trimmedLine = line.trim();

        if (!trimmedLine) {
          return;
        }

        let event;

        try {
          event = JSON.parse(trimmedLine);
        } catch {
          throw new Error(
            "The backend returned an invalid streaming event."
          );
        }

        if (event.type === "token") {
          if (typeof event.token !== "string") {
            throw new Error(
              "The backend returned an invalid JSX token."
            );
          }

          generatedSource += event.token;

          if (generatedSource.length > 20000) {
            throw new Error(
              "Generated source exceeds 20,000 characters."
            );
          }

          if (
            isMountedRef.current &&
            !controller.signal.aborted
          ) {
            setSource(generatedSource);
          }

          return;
        }

        if (event.type === "complete") {
          completionEvent = event;
          return;
        }

        if (event.type === "error") {
          throw new Error(
            event.message || "AI generation failed on the backend."
          );
        }
      }

      while (true) {
        if (
          controller.signal.aborted ||
          !isMountedRef.current
        ) {
          return;
        }

        const { value, done } = await reader.read();

        if (done) {
          break;
        }

        if (
          controller.signal.aborted ||
          !isMountedRef.current
        ) {
          return;
        }

        buffer += decoder.decode(value, {
          stream: true,
        });

        const lines = buffer.split("\n");

        buffer = lines.pop() || "";

        for (const line of lines) {
          processEventLine(line);
        }
      }

      buffer += decoder.decode();

      if (buffer.trim()) {
        processEventLine(buffer);
      }

      if (
        controller.signal.aborted ||
        !isMountedRef.current
      ) {
        return;
      }

      if (!completionEvent) {
        throw new Error(
          "AI generation ended without a completion event."
        );
      }

      if (completionEvent.valid !== true) {
        const issues = Array.isArray(completionEvent.issues)
          ? completionEvent.issues
              .map((issue) =>
                typeof issue === "string"
                  ? issue
                  : issue.message || JSON.stringify(issue)
              )
              .join("\n")
          : "";

        throw new Error(
          issues ||
            "The backend rejected the generated JSX."
        );
      }

      if (!generatedSource.trim()) {
        throw new Error(
          "Ollama completed generation without returning JSX."
        );
      }

      setStatus(
        "AI generation complete. Starting security validation..."
      );

      const previewSuccessful =
        await compileAndPreview(generatedSource, {
          signal: controller.signal,
        });

      if (
        controller.signal.aborted ||
        !isMountedRef.current
      ) {
        return;
      }

      if (!previewSuccessful) {
        throw new Error(
          "Generated JSX could not pass validation or compilation."
        );
      }
    } catch (generationError) {
      if (!isMountedRef.current) {
        return;
      }

      if (
        controller.signal.aborted ||
        generationError.name === "AbortError"
      ) {
        setSource(previousSource);
        setStatus("AI generation cancelled.");
        return;
      }

      setSource(previousSource);

      setError(
        generationError.message ||
          "Unable to generate the component."
      );

      setStatus("AI generation failed");
    } finally {
      if (
        controller.signal.aborted &&
        isMountedRef.current
      ) {
        setSource(previousSource);
        setStatus("AI generation cancelled.");
      }

      if (reader) {
        try {
          reader.releaseLock();
        } catch {
          // The stream may already have released its reader.
        }
      }

      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }

      generationLockRef.current = false;

      if (isMountedRef.current) {
        setIsGenerating(false);
      }
    }
  }

  // STEP 3: Cancel the active AI generation.
  function cancelGeneration() {
    if (!generationLockRef.current) {
      return;
    }

    const controller = activeControllerRef.current;

    if (!controller || controller.signal.aborted) {
      return;
    }

    setStatus("Cancelling AI generation...");
    controller.abort();
  }

  // STEP 4: User interface.
  return (
    <section
      style={{
        border: "1px solid #d1d5db",
        borderRadius: "10px",
        padding: "18px",
        margin: "16px 0",
        background: "#ffffff",
      }}
    >
      <h2>AuraGen Dynamic Code Preview</h2>

      <p>
        Generate JSX with Ollama, stream it into the editor,
        validate it through the AuraGen backend, and compile
        it before displaying the preview.
      </p>

      <textarea
        value={source}
        onChange={(event) => {
          const nextSource = event.target.value;
          setSource(nextSource);
          setError("");
          setPreviewRefreshFailed(false);
          setStatus(
            previewDocument
              ? "Changes pending. Validate, compile and preview to refresh."
              : "Source edited. Validate and compile to display the preview."
          );
        }}
        spellCheck={false}
        aria-label="Generated JSX source"
        disabled={isGenerating || isValidating}
        style={{
          width: "100%",
          minHeight: "220px",
          padding: "12px",
          border: "1px solid #9ca3af",
          borderRadius: "6px",
          fontFamily: "monospace",
          fontSize: "13px",
          resize: "vertical",
        }}
      />

      <p role="status" title="JSX source size: characters used, remaining characters, and line count."
        aria-live="polite"
        style={{
          marginTop: "6px",
          fontSize: "12px",
          color: source.length >= 20000
            ? "#dc2626"
            : source.length >= 18000
              ? "#d97706"
              : "#6b7280",
          textAlign: "right",
        }}
      >
        {source.length.toLocaleString()} / 20,000 characters
        · {Math.max(0, 20000 - source.length).toLocaleString()} remaining
        · {source.split(/\r?\n/).length.toLocaleString()} lines
        {source.length >= 20000 ? " · Character limit reached" : ""}
      </p>

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "10px",
          marginTop: "12px",
        }}
      >
        <button
          type="button"
          onClick={generateWithAI}
          disabled={isGenerating || isValidating}
          style={{
            padding: "10px 16px",
            border: "none",
            borderRadius: "6px",
            background:
              isGenerating || isValidating
                ? "#9ca3af"
                : "#059669",
            color: "#ffffff",
            cursor:
              isGenerating || isValidating
                ? "not-allowed"
                : "pointer",
          }}
        >
          {isGenerating
            ? "Generating..."
            : "Generate with AI"}
        </button>

        {isGenerating && (
          <button
            type="button"
            onClick={cancelGeneration}
            style={{
              padding: "10px 16px",
              border: "none",
              borderRadius: "6px",
              background: "#dc2626",
              color: "#ffffff",
              cursor: "pointer",
            }}
          >
            Cancel Generation
          </button>
        )}

        <button
          type="button"
          onClick={() => compileAndPreview()}
          disabled={isGenerating || isValidating}
          style={{
            padding: "10px 16px",
            border: "none",
            borderRadius: "6px",
            background:
              isGenerating || isValidating
                ? "#9ca3af"
                : "#2563eb",
            color: "#ffffff",
            cursor:
              isGenerating || isValidating
                ? "not-allowed"
                : "pointer",
          }}
        >
          {isValidating
            ? "Validating..."
            : "Validate, Compile and Preview"}
        </button>
      </div>

      <p role="status" aria-live="polite">
        {status}
      </p>

      {previewRefreshFailed ? (
        <p
          role="alert"
          style={{ color: "#b91c1c", fontWeight: 600 }}
        >
          Preview refresh failed. The previous successful preview is still displayed.
        </p>
      ) : isPreviewOutdated ? (
        <p
          role="status"
          style={{ color: "#b45309", fontWeight: 600 }}
        >
          Preview update pending. Compile the latest JSX to refresh the preview.
        </p>
      ) : previewDocument ? (
        <p
          role="status"
          style={{ color: "#15803d", fontWeight: 600 }}
        >
          Preview up to date.
        </p>
      ) : null}

      {error && (
        <pre
          role="alert"
          style={{
            color: "#b91c1c",
            whiteSpace: "pre-wrap",
          }}
        >
          {error}
        </pre>
      )}

      <h3>Component Preview</h3>

      {previewDocument ? (
        <iframe
          title="AuraGen generated component preview"
          sandbox="allow-scripts"
          srcDoc={previewDocument}
          style={{
            width: "100%",
            minHeight: "300px",
            border: "1px solid #9ca3af",
            borderRadius: "6px",
            background: "#ffffff",
          }}
        />
      ) : (
        <p>
          Backend validation and compilation are required
          before displaying the preview.
        </p>
      )}
    </section>
  );
}
