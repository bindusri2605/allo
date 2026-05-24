import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: reservationId } = await params;

    const result = await prisma.$transaction(async (tx) => {
      // 1. Lock the reservation row to serialize any concurrent Confirm/Release attempts
      const reservations = await tx.$queryRaw<
        { id: string; status: string; productId: string; warehouseId: string; quantity: number }[]
      >`
        SELECT * FROM "Reservation"
        WHERE id = ${reservationId}
        FOR UPDATE
      `;

      if (reservations.length === 0) {
        throw new Error('RESERVATION_NOT_FOUND');
      }

      const reservation = reservations[0];

      // 2. Prevent Duplicate Release (Idempotency check)
      // If the webhook fires twice, or the user manually cancels while the webhook is firing,
      // or if they confirmed payment, we just return early.
      if (reservation.status !== 'PENDING') {
        return { alreadyProcessed: true, status: reservation.status };
      }

      // 3. Lock the associated inventory row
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

      // 4. Update reservation status to RELEASED
      const updatedReservation = await tx.reservation.update({
        where: { id: reservationId },
        data: { status: 'RELEASED' }
      });

      // 5. Decrement reservedStock (totalStock remains unchanged because the physical items never left)
      await tx.inventory.update({
        where: { id: inventory.id },
        data: {
          reservedStock: { decrement: reservation.quantity }
        }
      });

      return { alreadyProcessed: false, reservation: updatedReservation };
    });

    if (result.alreadyProcessed) {
      // Return 200 OK so webhooks (like QStash) know it was handled successfully
      // and don't retry, even though it was a no-op.
      return NextResponse.json(
        { message: `Reservation was already processed. Current status: ${result.status}` },
        { status: 200 }
      );
    }

    return NextResponse.json({ success: true, reservation: result.reservation }, { status: 200 });

  } catch (error: any) {
    if (error.message === 'RESERVATION_NOT_FOUND') {
      return NextResponse.json({ error: 'Reservation not found' }, { status: 404 });
    }

    console.error('[RELEASE_RESERVATION_ERROR]', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
