import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

// Ensure this route is evaluated dynamically (never cached)
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    // 1. Security Check
    // Vercel securely triggers crons by passing a Bearer token matching CRON_SECRET.
    const authHeader = req.headers.get('authorization');
    if (
      process.env.CRON_SECRET && 
      authHeader !== `Bearer ${process.env.CRON_SECRET}`
    ) {
      return new NextResponse('Unauthorized', { status: 401 });
    }

    const startTime = Date.now();
    // Vercel Serverless Functions have a strict max duration (e.g., 10s for Hobby).
    // We enforce an early exit at 9 seconds to guarantee a graceful termination.
    const MAX_EXECUTION_TIME_MS = 9000;

    // 2. Find all expired PENDING reservations
    // Thanks to our @@index([status, expiresAt]), this query is lightning fast
    // even with millions of rows in the database.
    const expiredReservations = await prisma.reservation.findMany({
      where: {
        status: 'PENDING',
        expiresAt: {
          lt: new Date(), // Where expiresAt is in the past
        },
      },
      select: { id: true, productId: true, warehouseId: true, quantity: true },
      take: 100, // Batch limit prevents OOM and database connection exhaustion
    });

    if (expiredReservations.length === 0) {
      return NextResponse.json({ success: true, processed: 0, message: 'No stale reservations found.' });
    }

    let processedCount = 0;

    // 3. Process each one cleanly inside its own transaction
    // We process sequentially (for ... of) instead of Promise.all() to prevent
    // overwhelming the database connection pool or causing massive deadlock cascades.
    for (const res of expiredReservations) {
      if (Date.now() - startTime > MAX_EXECUTION_TIME_MS) {
        console.warn(`[CRON_CLEANUP] Exiting early to prevent serverless timeout. Processed ${processedCount}.`);
        break;
      }

      try {
        await prisma.$transaction(async (tx) => {
          // Step A: Lock the reservation and verify it hasn't changed since we queried it
          const lockedResRows = await tx.$queryRaw<{ status: string }[]>`
            SELECT status FROM "Reservation"
            WHERE id = ${res.id} FOR UPDATE
          `;
          
          if (lockedResRows.length === 0 || lockedResRows[0].status !== 'PENDING') {
            return; // Someone else (or another worker) already processed it
          }

          // Step B: Lock the inventory row
          const inventoryRows = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM "Inventory"
            WHERE "productId" = ${res.productId} AND "warehouseId" = ${res.warehouseId}
            FOR UPDATE
          `;

          if (inventoryRows.length === 0) {
            return;
          }

          // Step C: Mark RELEASED and free up reservedStock
          await tx.reservation.update({
            where: { id: res.id },
            data: { status: 'RELEASED' }
          });

          await tx.inventory.update({
            where: { id: inventoryRows[0].id },
            data: { reservedStock: { decrement: res.quantity } }
          });
        });

        processedCount++;
      } catch (err) {
        // Log individual failures but continue processing the rest of the queue
        console.error(`[CRON_CLEANUP] Failed to cleanup reservation ${res.id}`, err);
      }
    }

    return NextResponse.json({ 
      success: true, 
      processed: processedCount,
      totalFound: expiredReservations.length 
    });

  } catch (error) {
    console.error('[CRON_CLEANUP_FATAL_ERROR]', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
