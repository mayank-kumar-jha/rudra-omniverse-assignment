import { PrismaClient } from "@prisma/client";
import { readConfig } from "./config.js";
import { startPublishing } from "./queue.js";

const config = readConfig();
const db = new PrismaClient({ datasourceUrl: config.DATABASE_URL });
await db.$connect();
const publishing = startPublishing(db, config);
await publishing.worker.waitUntilReady();
console.info("Publishing worker ready", { queue: config.QUEUE_NAME, provider: "MockSocialPublisher" });

async function stop() {
  await publishing.close();
  await db.$disconnect();
}

process.once("SIGTERM", () => void stop());
process.once("SIGINT", () => void stop());
