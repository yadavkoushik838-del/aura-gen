
import test from "node:test";
import assert from "node:assert/strict";

import {
  validateGeneratedCode,
} from "../src/security/generatedCodeValidator.js";

// ==========================================
// VALID NATIVE FORM ELEMENTS
// ==========================================

test("accepts native form elements and standard attributes", () => {
  const source = `
    export default function Preview() {
      return (
        <form>
          <label htmlFor="name">Name</label>
          <input
            id="name"
            name="name"
            type="text"
            placeholder="Enter your name"
            required
          />
          <textarea name="description" />
          <select name="employment" defaultValue="student">
            <option value="student">Student</option>
            <option value="employed">Employed</option>
          </select>
          <input type="checkbox" name="agree" required />
          <button type="submit">Submit</button>
        </form>
      );
    }
  `;

  const result = validateGeneratedCode(source);

  assert.equal(result.valid, true);
  assert.deepEqual(result.issues, []);
});

// ==========================================
// EVENT HANDLER PROTECTION
// ==========================================

test("rejects JSX onClick handlers", () => {
  const source = `
    export default function Preview() {
      return <button onClick={() => {}}>Click</button>;
    }
  `;

  const result = validateGeneratedCode(source);

  assert.equal(result.valid, false);
  assert.ok(
    result.issues.some((issue) => issue.includes("onClick"))
  );
});

test("rejects JSX onChange handlers", () => {
  const source = `
    export default function Preview() {
      return <input onChange={() => {}} />;
    }
  `;

  const result = validateGeneratedCode(source);

  assert.equal(result.valid, false);
  assert.ok(
    result.issues.some((issue) => issue.includes("onChange"))
  );
});

test("rejects other JSX event handlers", () => {
  const source = `
    export default function Preview() {
      return <form onSubmit={() => {}} />;
    }
  `;

  const result = validateGeneratedCode(source);

  assert.equal(result.valid, false);
  assert.ok(
    result.issues.some((issue) => issue.includes("onSubmit"))
  );
});

// ==========================================
// JSX ATTRIBUTE PROTECTION
// ==========================================

test("rejects JSX spread attributes", () => {
  const source = `
    export default function Preview(props) {
      return <input {...props} />;
    }
  `;

  const result = validateGeneratedCode(source);

  assert.equal(result.valid, false);
  assert.ok(
    result.issues.some((issue) => issue.includes("spread"))
  );
});

test("rejects dangerouslySetInnerHTML", () => {
  const source = `
    export default function Preview() {
      return <div dangerouslySetInnerHTML={{ __html: "unsafe" }} />;
    }
  `;

  const result = validateGeneratedCode(source);

  assert.equal(result.valid, false);
  assert.ok(
    result.issues.some((issue) =>
      issue.includes("dangerouslySetInnerHTML")
    )
  );
});

test("rejects JSX ref attributes", () => {
  const source = `
    export default function Preview() {
      return <input ref="unsafe" />;
    }
  `;

  const result = validateGeneratedCode(source);

  assert.equal(result.valid, false);
  assert.ok(
    result.issues.some((issue) => issue.includes('"ref"'))
  );
});

// ==========================================
// BROWSER GLOBAL PROTECTION
// ==========================================

test("rejects browser document access", () => {
  const source = `
    export default function Preview() {
      return <div>{document.title}</div>;
    }
  `;

  const result = validateGeneratedCode(source);

  assert.equal(result.valid, false);
  assert.ok(
    result.issues.some((issue) => issue.includes("document"))
  );
});

test("rejects network fetch calls", () => {
  const source = `
    export default function Preview() {
      fetch("https://example.com");
      return <div>Hello</div>;
    }
  `;

  const result = validateGeneratedCode(source);

  assert.equal(result.valid, false);
  assert.ok(
    result.issues.some((issue) => issue.includes("fetch"))
  );
});

// ==========================================
// IMPORT PROTECTION
// ==========================================

test("rejects imports other than React", () => {
  const source = `
    import axios from "axios";

    export default function Preview() {
      return <div>Hello</div>;
    }
  `;

  const result = validateGeneratedCode(source);

  assert.equal(result.valid, false);
  assert.ok(
    result.issues.some((issue) => issue.includes("axios"))
  );
});

// ==========================================
// INVALID SOURCE PROTECTION
// ==========================================

test("rejects empty generated source", () => {
  const result = validateGeneratedCode("");

  assert.equal(result.valid, false);
  assert.ok(result.issues.length > 0);
});

test("rejects malformed JSX syntax", () => {
  const source = `
    export default function Preview() {
      return <div>Hello</span>;
    }
  `;

  const result = validateGeneratedCode(source);

  assert.equal(result.valid, false);
  assert.ok(result.issues.length > 0);
});

test("rejects generated source exceeding the size limit", () => {
  const source = "x".repeat(20_001);

  const result = validateGeneratedCode(source);

  assert.equal(result.valid, false);
  assert.ok(
    result.issues.some((issue) => issue.includes("maximum allowed size"))
  );
});

// ==========================================
// JSX ELEMENT TAG ALLOWLIST PROTECTION
// ==========================================

test("accepts h5 and h6 headings alongside standard safe layout elements", () => {
  const source = `
    export default function Preview() {
      return (
        <section>
          <header><h1>Title</h1></header>
          <main>
            <h5>Section Subheading</h5>
            <h6>Footnote Heading</h6>
          </main>
          <footer><small>AuraGen</small></footer>
        </section>
      );
    }
  `;

  const result = validateGeneratedCode(source);

  assert.equal(result.valid, true);
  assert.deepEqual(result.issues, []);
});

test("rejects prohibited intrinsic HTML and SVG tags", () => {
  for (const tag of ["script", "iframe", "svg", "style", "a"]) {
    const source = `
      export default function Preview() {
        return <${tag}>Blocked</${tag}>;
      }
    `;

    const result = validateGeneratedCode(source);

    assert.equal(result.valid, false, `Expected <${tag}> to be rejected`);
    assert.ok(
      result.issues.some((issue) => issue.includes(`<${tag}>`)),
      `Expected issue mentioning <${tag}>`
    );
  }
});

test("rejects JSX member expression element syntax", () => {
  const source = `
    export default function Preview() {
      return <Custom.Unsafe />;
    }
  `;

  const result = validateGeneratedCode(source);

  assert.equal(result.valid, false);
  assert.ok(
    result.issues.some((issue) => issue.includes("Unsupported JSX element syntax"))
  );
});
