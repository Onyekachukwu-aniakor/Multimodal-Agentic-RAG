import "../src/loadEnv.js";
import { connectDb, disconnectDb } from "@mrag/core";

const conn = await connectDb();
await conn.connection.db!.admin().ping();
const collections = await conn.connection.db!.listCollections().toArray();
console.log(`MongoDB OK: database "${conn.connection.name}", ${collections.length} collection(s)`);
await disconnectDb();
