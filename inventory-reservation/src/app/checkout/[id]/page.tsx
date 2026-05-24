import { notFound } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { CheckoutClient } from '@/components/checkout-client';

export const dynamic = 'force-dynamic';

export default async function CheckoutPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  // Fetch the reservation and include nested relational data needed for the UI
  const reservation = await prisma.reservation.findUnique({
    where: { id },
    include: {
      product: true,
      warehouse: true,
    }
  });

  if (!reservation) {
    notFound();
  }

  return (
    <main className="min-h-screen bg-neutral-100 p-6 md:p-12 flex items-start justify-center">
      <div className="w-full">
        <CheckoutClient initialData={reservation} serverTime={Date.now()} />
      </div>
    </main>
  );
}
