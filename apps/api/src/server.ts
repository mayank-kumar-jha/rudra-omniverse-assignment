import { PrismaClient } from "@prisma/client";
import { createPipeline } from "./ai.js";
import { createApp } from "./app.js";
import { readConfig } from "./config.js";

const config = readConfig();
const db = new PrismaClient({ datasourceUrl: config.DATABASE_URL });
await db.$connect();

const server = createApp(db, config, createPipeline(config)).listen(config.PORT, "0.0.0.0", () => {
  console.info("Social Ops API listening on port " + config.PORT);
});

function stop() {
  server.close(() => void db.$disconnect());
}

process.once("SIGTERM", stop);
process.once("SIGINT", stop);
