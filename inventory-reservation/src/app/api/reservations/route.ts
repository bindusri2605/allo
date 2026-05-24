import { qstash } from '@/lib/redis';
import { reserveSchema } from '@/lib/validations';
import { withIdempotency } from '@/lib/idempotency';
import { withTransactionRetry } from '@/lib/db-utils';

export async function POST(req: NextRequest) {
  return withIdempotency(req, async () => {
    try {
    const body = await req.json();
    const result = reserveSchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json(
        { error: 'Validation Error', details: result.error.errors },
        { status: 400 }
      );
    }

    const { productId, warehouseId, quantity, sessionId } = result.data;

    // Begin Database Transaction with auto-retries for deadlocks
    const reservation = await withTransactionRetry(() => prisma.$transaction(async (tx) => {
      // 1. Lock the inventory row using PostgreSQL's row-level lock (FOR UPDATE)
      // This forces concurrent requests targeting the same product/warehouse
      // to queue up and execute sequentially.
      const inventoryRows = await tx.$queryRaw<
        { id: string; totalStock: number; reservedStock: number }[]
      >`
        SELECT id, "totalStock", "reservedStock"
        FROM "Inventory"
        WHERE "productId" = ${productId} AND "warehouseId" = ${warehouseId}
        FOR UPDATE
      `;

      if (inventoryRows.length === 0) {
        throw new Error('INVENTORY_NOT_FOUND');
      }

      const inventory = inventoryRows[0];
      
      // Calculate available stock based on the freshly locked row data
      const availableStock = inventory.totalStock - inventory.reservedStock;

      // 2. Safely check if we have enough stock to fulfill this reservation
      if (availableStock < quantity) {
        throw new Error('INSUFFICIENT_STOCK');
      }

      // 3. Increment the reservedStock
      await tx.inventory.update({
        where: { id: inventory.id },
        data: {
          reservedStock: { increment: quantity },
        },
      });

      // 4. Create the PENDING reservation with a 10-minute expiry
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
      
      const newReservation = await tx.reservation.create({
        data: {
          productId,
          warehouseId,
          quantity,
          status: 'PENDING',
          expiresAt,
          sessionId,
        },
      });

      return newReservation;
    })); // 5. Transaction Commits, lock is released!

    // Structured Logging for Observability
    console.log(JSON.stringify({
      level: 'info',
      event: 'RESERVATION_CREATED',
      reservationId: reservation.id,
      productId: reservation.productId,
      warehouseId: reservation.warehouseId,
      quantity: reservation.quantity
    }));

    // 6. Schedule a webhook delay via Upstash QStash to auto-release stock in 10 mins
    if (process.env.QSTASH_TOKEN) {
      const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
      await qstash.publishJSON({
        url: `${appUrl}/api/reservations/${reservation.id}/release`,
        body: { reservationId: reservation.id },
        delay: '10m',
      }).catch(err => {
        // Non-blocking catch. A fallback client-side check can also handle expiry
        console.error('[QSTASH_ERROR] Failed to schedule expiry webhook:', err);
      });
    }

    return NextResponse.json({ success: true, reservation }, { status: 201 });

  } catch (error: any) {
    if (error.message === 'INSUFFICIENT_STOCK') {
      return NextResponse.json(
        { error: 'Conflict - Insufficient stock available to fulfill reservation' },
        { status: 409 }
      );
    }
    if (error.message === 'INVENTORY_NOT_FOUND') {
      return NextResponse.json({ error: 'Inventory record not found' }, { status: 404 });
    }

    console.error('[RESERVATION_ERROR]', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
  });
}
