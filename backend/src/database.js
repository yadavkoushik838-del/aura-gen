import dns from "node:dns";
import { MongoClient } from "mongodb";
import { config } from "./config/environment.js";

let client;
let database;

/**
 * Applies configured custom DNS servers (if any) idempotently before
 * MongoDB performs SRV/hostname lookups.
 */
export function applyConfiguredDnsServers() {
  const dnsServers = (process.env.DNS_SERVERS || "")
    .split(",")
    .map((server) => server.trim())
    .filter(Boolean);

  if (dnsServers.length === 0) {
    return [];
  }

  const currentServers = dns.getServers();
  const alreadyConfigured =
    currentServers.length === dnsServers.length &&
    currentServers.every((server, index) => server === dnsServers[index]);

  if (!alreadyConfigured) {
    dns.setServers(dnsServers);
  }

  return dns.getServers();
}

applyConfiguredDnsServers();

function getConnectionUri() {
  // Use the original MongoDB Atlas SRV connection URI.
  // The MongoDB driver handles DNS discovery and replica-set selection.
  return config.mongoUri;
}

export async function connectDatabase() {
  if (database) {
    return database;
  }

  if (!config.mongoUri) {
    throw new Error("MONGODB_URI is not configured.");
  }

  applyConfiguredDnsServers();

  const connectionUri = getConnectionUri();

  client = new MongoClient(connectionUri, {
    serverSelectionTimeoutMS: 15000,
    connectTimeoutMS: 10000,
    socketTimeoutMS: 20000,
    retryReads: true,
    retryWrites: true,
  });

  try {
    await client.connect();

    database = client.db("auragen");

    // Verify MongoDB connectivity.
    await database.command({ ping: 1 });

    // Applications collection indexes.
    await database.collection("applications").createIndex(
      { applicationId: 1 },
      { unique: true }
    );

    await database.collection("applications").createIndex(
      { submittedAt: -1 }
    );

    // Admin sessions collection indexes.
    const sessions = database.collection("admin_sessions");

    await sessions.createIndex(
      { tokenHash: 1 },
      { unique: true }
    );

    await sessions.createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0 }
    );

    // Telemetry sessions collection indexes.
    const telemetrySessions = database.collection("telemetry_sessions");

    await telemetrySessions.createIndex(
      { sessionId: 1 },
      { unique: true }
    );

    await telemetrySessions.createIndex(
      { lastActivityAt: -1 }
    );

    await telemetrySessions.createIndex(
      { startedAt: -1 }
    );

    // Adaptation events collection indexes.
    const adaptationEvents = database.collection("adaptation_events");

    await adaptationEvents.createIndex(
      { eventId: 1 },
      { unique: true }
    );

    await adaptationEvents.createIndex(
      { sessionId: 1, createdAt: -1 }
    );

    await adaptationEvents.createIndex(
      { createdAt: -1 }
    );

    await adaptationEvents.createIndex(
      { adaptationType: 1, provider: 1 }
    );

    console.log("MongoDB connected successfully.");
    console.log("AuraGen application indexes verified.");
    console.log("AuraGen admin session indexes verified.");
    console.log("AuraGen telemetry and adaptation indexes verified.");

    return database;
  } catch (error) {
    console.error("MongoDB connection diagnostic:", {
      name: error?.name || "UnknownError",
      code: error?.code || null,
      codeName: error?.codeName || null,
      message: String(error?.message || "Unknown database error")
        .replace(
          /mongodb(\+srv)?:\/\/[^@\s]+@/gi,
          "mongodb$1://[REDACTED]@"
        )
        .slice(0, 1000),
    });

    if (client) {
      await client.close().catch(() => {});
    }

    client = undefined;
    database = undefined;

    throw error;
  }
}

export function isDatabaseConnected() {
  return Boolean(database);
}

export function isDatabaseUnavailableError(error) {
  const name = error?.name || "";
  const message = String(error?.message || "");

  return (
    name === "MongoServerSelectionError" ||
    name === "MongoNetworkError" ||
    name === "MongoTopologyClosedError" ||
    message === "MongoDB database is not connected."
  );
}

export function getDatabase() {
  if (!database) {
    throw new Error("MongoDB database is not connected.");
  }

  return database;
}

export function getApplicationsCollection() {
  return getDatabase().collection("applications");
}

export function getAdminSessionsCollection() {
  return getDatabase().collection("admin_sessions");
}

export function getTelemetrySessionsCollection() {
  return getDatabase().collection("telemetry_sessions");
}

export function getAdaptationEventsCollection() {
  return getDatabase().collection("adaptation_events");
}

export async function closeDatabase() {
  if (client) {
    await client.close();

    client = undefined;
    database = undefined;

    console.log("MongoDB connection closed.");
  }
}
