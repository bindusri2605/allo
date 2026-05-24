export {};

declare global {
  namespace NodeJS {
    interface ProcessEnv {
      UPSTASH_REDIS_REST_URL: string;
      UPSTASH_REDIS_REST_TOKEN: string;
      QSTASH_TOKEN: string;
      DATABASE_URL: string;
      CRON_SECRET?: string;
    }
  }
}
