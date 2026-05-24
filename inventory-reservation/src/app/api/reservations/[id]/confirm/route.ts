import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { withIdempotency } from '@/lib/idempotency';

export async function POST(
  req: NextRequest,
  // Note: In Next.js 15, params is a Promise that must be awaited
  { params }: { params: Promise<{ id: string }> } 
) {
  return withIdempotency(req, async () => {
    try {
    const { id: reservationId } = await params;

    const result = await prisma.$transaction(async (tx) => {
      // 1. Lock the reservation row to prevent concurrent release/confirm race conditions
      // (e.g. if the user confirms payment at the EXACT millisecond the expiry cron runs)
      const reservations = await tx.$queryRaw<
        { id: string; status: string; expiresAt: Date; productId: string; warehouseId: string; quantity: number }[]
      >`
        SELECT * FROM "Reservation"
        WHERE id = ${reservationId}
        FOR UPDATE
      `;

      if (reservations.length === 0) {
        throw new Error('RESERVATION_NOT_FOUND');
      }

      const reservation = reservations[0];

      if (reservation.status !== 'PENDING') {
        throw new Error(`INVALID_STATUS_${reservation.status}`);
      }

      const inventoryRows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "Inventory"
        WHERE "productId" = ${reservation.productId} AND "warehouseId" = ${reservation.warehouseId}
        FOR UPDATE
      `;

      if (inventoryRows.length === 0) {
        throw new Error('INVENTORY_NOT_FOUND');
      }
      
      const inventory = inventoryRows[0];

      // Check if the reservation has expired
      if (new Date() > new Date(reservation.expiresAt)) {
        // Instead of throwing an error (which rolls back the transaction), we proactively 
        // release the stock right now and return a flag to trigger the 410 response.
        await tx.reservation.update({
          where: { id: reservationId },
          data: { status: 'RELEASED' }
        });

        await tx.inventory.update({
          where: { id: inventory.id },
          data: { reservedStock: { decrement: reservation.quantity } }
        });

        return { expired: true };
      }
      // 2. Lock the associated inventory row to safely adjust actual physical stock

      // 3. Mark the reservation as CONFIRMED
      const updatedReservation = await tx.reservation.update({
        where: { id: reservationId },
        data: { status: 'CONFIRMED' }
      });

      // 4. Finalize the inventory state:
      // Subtract from reservedStock (it's no longer just held)
      // Subtract from totalStock (the physical items are officially sold and leaving the warehouse)
      await tx.inventory.update({
        where: { id: inventory.id },
        data: {
          totalStock: { decrement: reservation.quantity },
          reservedStock: { decrement: reservation.quantity }
        }
      });

      return { expired: false, reservation: updatedReservation };
    });

    if (result.expired) {
      return NextResponse.json({ error: 'Reservation has expired' }, { status: 410 });
    }

    return NextResponse.json({ success: true, reservation: result.reservation }, { status: 200 });

  } catch (error: any) {
    if (error.message === 'RESERVATION_NOT_FOUND') {
      return NextResponse.json({ error: 'Reservation not found' }, { status: 404 });
    }
    if (error.message === 'EXPIRED') {
      // 410 Gone is the mathematically correct HTTP status for expired temporary resources
      return NextResponse.json({ error: 'Reservation has expired' }, { status: 410 });
    }
    if (error.message.startsWith('INVALID_STATUS')) {
      const status = error.message.replace('INVALID_STATUS_', '');
      return NextResponse.json({ error: `Cannot confirm a reservation that is already ${status}` }, { status: 400 });
    }

    console.error('[CONFIRM_RESERVATION_ERROR]', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
  });
}
