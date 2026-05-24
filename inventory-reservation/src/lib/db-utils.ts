/**
 * Executes a Prisma transaction with automatic retries for deadlocks or transient serialization failures.
 * While our row-level lock hierarchy (Reservation -> Inventory) prevents application deadlocks,
 * PostgreSQL can still occasionally throw deadlock errors (40P01 / Prisma P2034) 
 * under extreme contention due to internal page-level locking or index updates.
 */
export async function withTransactionRetry<T>(
  action: () => Promise<T>,
  maxRetries = 3
): Promise<T> {
  let attempt = 0;
  while (attempt < maxRetries) {
    try {
      return await action();
    } catch (error: any) {
      // Prisma P2034: Transaction failed due to a write conflict or a deadlock.
      if (error.code === 'P2034' && attempt < maxRetries - 1) {
        attempt++;
        // Jittered exponential backoff (e.g. 50ms, 100ms)
        const jitter = Math.random() * 20;
        await new Promise(res => setTimeout(res, (50 * attempt) + jitter));
        
        console.warn(JSON.stringify({
          level: 'warn',
          event: 'DEADLOCK_RETRY',
          attempt,
          message: 'Retrying transaction due to Postgres P2034 deadlock error.'
        }));
        continue;
      }
      throw error;
    }
  }
  throw new Error('Transaction failed after maximum retries');
}
