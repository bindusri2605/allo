import { Redis } from '@upstash/redis';
import { Client as QStashClient } from '@upstash/qstash';

// Initialize the Upstash Redis client for Idempotency and locking
export const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL!,
  token: process.env.UPSTASH_REDIS_REST_TOKEN!,
});

// Initialize the Upstash QStash client for webhooks and scheduled jobs
export const qstash = new QStashClient({
  token: process.env.QSTASH_TOKEN!,
});
