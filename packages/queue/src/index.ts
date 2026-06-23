import { Queue } from "bullmq";
import IORedis from "ioredis";

// @ts-ignore
const connection = new IORedis(process.env.REDIS_URL ?? "redis://localhost:6379", {
  maxRetriesPerRequest: null,
});

export const myQueue = new Queue("docker-container-process", { connection });
