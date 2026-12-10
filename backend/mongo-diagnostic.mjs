import "dotenv/config";
import { MongoClient } from "mongodb";
import { applyConfiguredDnsServers } from "./src/database.js";

applyConfiguredDnsServers();

const client = new MongoClient(process.env.MONGODB_URI, {
  serverSelectionTimeoutMS: 15000,
  connectTimeoutMS: 10000,
});

try {
  await client.connect();
  console.log("MongoDB connection successful");
  console.log(await client.db("admin").command({ ping: 1 }));
} catch (error) {
  console.error("MongoDB test failed:", error.name);
  console.error("Message:", error.message);
  console.error("Code:", error.code || "none");
} finally {
  await client.close().catch(() => {});
}
