'use client';

import { useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';

export function ReserveButton({ 
  productId, 
  warehouseId, 
  availableStock 
}: { 
  productId: string, 
  warehouseId: string, 
  availableStock: number 
}) {
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  
  // Generate a unique ID once per component mount.
  // If the user clicks multiple times or the network retries, 
  // the exact same key is sent, preventing duplicate reservations.
  const idempotencyKeyRef = useRef(crypto.randomUUID());

  const handleReserve = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/reservations', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKeyRef.current
        },
        body: JSON.stringify({ productId, warehouseId, quantity: 1 }),
      });

      const data = await res.json();
      
      if (!res.ok) {
        alert(data.error || 'Failed to reserve');
        setLoading(false);
        // Refresh the Server Component to grab the newest stock values (e.g. if we hit a 409 conflict)
        if (res.status === 409) {
          router.refresh();
        }
        return;
      }

      // On success, navigate to the checkout page using the reservation ID
      router.push(`/checkout/${data.reservation.id}`);
    } catch (err) {
      alert('Network error occurred while reserving.');
      setLoading(false);
    }
  }

  return (
    <Button 
      onClick={handleReserve} 
      disabled={loading || availableStock <= 0}
      className="w-full mt-3 font-semibold transition-all"
      variant={availableStock > 0 ? 'default' : 'secondary'}
    >
      {loading ? 'Reserving Lock...' : availableStock > 0 ? 'Reserve 1 Unit' : 'Out of Stock'}
    </Button>
  );
}
