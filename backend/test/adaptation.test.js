
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { io } from "socket.io-client";

const backendDirectory = fileURLToPath(
  new URL("../", import.meta.url)
);

let serverProcess;
let serverUrl;
let serverOutput = "";

async function getAvailablePort() {
  const temporaryServer = net.createServer();

  await new Promise((resolve, reject) => {
    temporaryServer.once("error", reject);
    temporaryServer.listen(0, "127.0.0.1", resolve);
  });

  const port = temporaryServer.address().port;

  await new Promise((resolve, reject) => {
    temporaryServer.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });

  return port;
}

async function waitForServer() {
  const deadline = Date.now() + 10000;

  while (Date.now() < deadline) {
    if (serverProcess.exitCode !== null) {
      throw new Error(
        `Test server exited unexpectedly.\n${serverOutput}`
      );
    }

    try {
      const response = await fetch(`${serverUrl}/health`);

      if (response.ok) return;
    } catch {
      // Server may still be starting.
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(
    `Test server did not become ready.\n${serverOutput}`
  );
}

function waitForEvent(socket, eventName, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(new Error(`Timed out waiting for ${eventName}`));
    }, timeoutMs);

    function handler(data) {
      clearTimeout(timer);
      resolve(data);
    }

    socket.once(eventName, handler);
  });
}

function expectNoEvent(socket, eventName, durationMs = 300) {
  return new Promise((resolve, reject) => {
    function handler() {
      clearTimeout(timer);
      reject(new Error(`Unexpected ${eventName} event received`));
    }

    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      resolve();
    }, durationMs);

    socket.once(eventName, handler);
  });
}

async function connectClient() {
  const socket = io(serverUrl, {
    transports: ["websocket"],
    reconnection: false,
    timeout: 4000,
  });

  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });

  return socket;
}

before(async () => {
  const port = await getAvailablePort();

  serverUrl = `http://127.0.0.1:${port}`;

  serverProcess = spawn(
    process.execPath,
    ["src/server.js"],
    {
      cwd: backendDirectory,
      env: {
        ...process.env,
        NODE_ENV: "test",
        PORT: String(port),
        AI_PROVIDER: "simulated",
        LOG_LEVEL: "silent",
      },
      stdio: ["ignore", "pipe", "pipe"],
    }
  );

  serverProcess.stdout.on("data", (data) => {
    serverOutput += data.toString();
  });

  serverProcess.stderr.on("data", (data) => {
    serverOutput += data.toString();
  });

  await waitForServer();
});

after(async () => {
  if (!serverProcess || serverProcess.exitCode !== null) {
    return;
  }

  serverProcess.kill("SIGTERM");

  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 5000);

    serverProcess.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });

  if (serverProcess.exitCode === null) {
    serverProcess.kill("SIGKILL");
  }
});

test("AuraGen adaptation integration", async (t) => {
  const socket = await connectClient();

  try {
    await t.test(
      "does not automatically adapt below score 60",
      async () => {
        const scorePromise = waitForEvent(socket, "load-score");
        const noAdaptation = expectNoEvent(socket, "adapt-ui");

        socket.emit("telemetry", {
          hesitations: 4,
          rageClicks: 1,
        });

        const analysis = await scorePromise;

        assert.equal(analysis.score, 44);

        await noAdaptation;
      }
    );

    await t.test(
      "automatically adapts when score reaches 60",
      async () => {
        const adaptationPromise = waitForEvent(socket, "adapt-ui");
        const scorePromise = waitForEvent(socket, "load-score");

        socket.emit("telemetry", {
          rageClicks: 2,
        });

        const analysis = await scorePromise;
        const adaptation = await adaptationPromise;

        assert.equal(analysis.score, 68);
        assert.equal(adaptation.adaptationType, "automatic");
        assert.ok(adaptation.uiConfig);
      }
    );

    await t.test(
      "prevents duplicate automatic adaptations",
      async () => {
        const noDuplicate = expectNoEvent(socket, "adapt-ui", 500);

        socket.emit("telemetry", {
          hesitations: 1,
        });

        await noDuplicate;
      }
    );

    await t.test(
      "manual adaptation emits a manual adaptation event",
      async () => {
        const adaptationPromise = waitForEvent(socket, "adapt-ui");

        socket.emit("request-adaptation", {
          completedFieldCount: 2,
        });

        const adaptation = await adaptationPromise;

        assert.equal(adaptation.adaptationType, "manual");
        assert.ok(adaptation.uiConfig);
      }
    );

    await t.test(
      "session reset clears metrics and automatic trigger state",
      async () => {
        const resetPromise = waitForEvent(socket, "load-score");

        socket.emit("reset-session");

        const analysis = await resetPromise;

        assert.equal(analysis.score, 0);

        for (const value of Object.values(analysis.metrics)) {
          assert.equal(value, 0);
        }
      }
    );
  } finally {
    socket.disconnect();
  }
});

test("wizard activeMode suppresses Ollama automatic adaptation over Socket.IO and switching back restores it", async () => {
  let ollamaCallCount = 0;

  const mockOllama = http.createServer((_req, res) => {
    ollamaCallCount += 1;
    const responsePayload = {
      title: `Ollama Call ${ollamaCallCount}`,
      explanation: "Clearer step-by-step guidance.",
      steps: [
        {
          id: "personal",
          title: "Personal details",
          description: "Enter your name and email.",
          fields: [
            { name: "fullName", label: "Full name" },
            { name: "email", label: "Email address" },
          ],
        },
        {
          id: "employment",
          title: "Employment details",
          description: "Tell us about your work.",
          fields: [
            { name: "employment", label: "Employment status" },
            { name: "annualIncome", label: "Annual income" },
          ],
        },
        {
          id: "review",
          title: "Review your details",
          description: "Confirm before submitting.",
          fields: [],
        },
      ],
    };

    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ response: JSON.stringify(responsePayload) }));
  });

  await new Promise((resolve) => mockOllama.listen(0, "127.0.0.1", resolve));
  const mockOllamaPort = mockOllama.address().port;
  const isolatedPort = await getAvailablePort();
  const isolatedUrl = `http://127.0.0.1:${isolatedPort}`;

  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: backendDirectory,
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(isolatedPort),
      AI_PROVIDER: "ollama",
      OLLAMA_URL: `http://127.0.0.1:${mockOllamaPort}/api/generate`,
      LOG_LEVEL: "silent",
    },
    stdio: "ignore",
  });

  let client;

  try {
    for (let i = 0; i < 40; i += 1) {
      if (child.exitCode !== null) {
        throw new Error(`Isolated test server exited (${child.exitCode}).`);
      }

      try {
        const res = await fetch(`${isolatedUrl}/health`);
        if (res.ok) break;
      } catch {
        // Server still starting.
      }

      await new Promise((r) => setTimeout(r, 150));
    }

    client = io(isolatedUrl, {
      transports: ["websocket"],
      reconnection: false,
      timeout: 4000,
    });

    await new Promise((resolve, reject) => {
      client.once("connect", resolve);
      client.once("connect_error", reject);
    });

    // 1. Switch to wizard mode and push score >= 60 -> Ollama must NOT be called.
    client.emit("ui-context", { activeMode: "wizard", currentStep: "personal" });

    const scorePromise = waitForEvent(client, "load-score");
    const noAutoAdapt = expectNoEvent(client, "adapt-ui", 400);
    client.emit("telemetry", { rageClicks: 4, hesitations: 4 });

    const analysis = await scorePromise;
    assert.ok(analysis.score >= 60);
    await noAutoAdapt;
    assert.equal(ollamaCallCount, 0);

    // 2. Manual adaptation in wizard mode must still invoke Ollama.
    const manualPromise = waitForEvent(client, "adapt-ui");
    client.emit("request-adaptation", { completedFieldCount: 1 });
    const manualAdapt = await manualPromise;
    assert.equal(manualAdapt.adaptationType, "manual");
    assert.equal(manualAdapt.uiConfig.generatedBy, "ollama");
    assert.equal(ollamaCallCount, 1);

    // 3. Switch back to standard mode and emit another friction signal -> auto adaptation restores.
    client.emit("ui-context", { activeMode: "standard", currentStep: "personal" });
    const autoPromise = waitForEvent(client, "adapt-ui");
    client.emit("telemetry", { hesitations: 1 });
    const autoAdapt = await autoPromise;
    assert.equal(autoAdapt.adaptationType, "automatic");
    assert.equal(autoAdapt.uiConfig.generatedBy, "ollama");
    assert.equal(ollamaCallCount, 2);
  } finally {
    client?.disconnect();
    if (child.exitCode === null) {
      child.kill("SIGTERM");
    }
    await new Promise((resolve) => mockOllama.close(resolve));
  }
});
