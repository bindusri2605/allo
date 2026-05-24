'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';

type ReservationDetails = {
  id: string;
  status: string;
  expiresAt: Date | string;
  quantity: number;
  product: { name: string; price: number };
  warehouse: { name: string };
};

export function CheckoutClient({ initialData, serverTime }: { initialData: ReservationDetails, serverTime: number }) {
  const router = useRouter();
  const [reservation, setReservation] = useState(initialData);
  const [timeLeft, setTimeLeft] = useState<number>(0);
  const [loadingAction, setLoadingAction] = useState<'confirm' | 'release' | null>(null);

  // Calculate the client's clock skew relative to the server to prevent the countdown
  // from being incorrect if the user's PC clock is out of sync.
  const [clockOffset] = useState(() => new Date().getTime() - serverTime);

  // Generate once per checkout session
  const confirmIdempotencyKeyRef = useRef(crypto.randomUUID());

  useEffect(() => {
    if (reservation.status !== 'PENDING') return;

    const calculateTimeLeft = () => {
      // Ensure we parse the date properly whether it came across the RSC boundary as a string or Date
      const expiryTime = new Date(reservation.expiresAt).getTime();
      
      // Calculate current time adjusted by the clock skew offset
      const adjustedCurrentTime = new Date().getTime() - clockOffset;
      
      const diff = expiryTime - adjustedCurrentTime;
      return Math.max(0, Math.floor(diff / 1000));
    };

    // Initial set
    setTimeLeft(calculateTimeLeft());

    // Tick every second
    const timerId = setInterval(() => {
      const left = calculateTimeLeft();
      setTimeLeft(left);

      // If timer hits zero, optimistically update the UI to RELEASED
      if (left <= 0) {
        clearInterval(timerId);
        setReservation(prev => ({ ...prev, status: 'RELEASED' }));
      }
    }, 1000);

    return () => clearInterval(timerId);
  }, [reservation.expiresAt, reservation.status]);

  const handleConfirm = async () => {
    setLoadingAction('confirm');
    try {
      const res = await fetch(`/api/reservations/${reservation.id}/confirm`, {
        method: 'POST',
        headers: {
          'Idempotency-Key': confirmIdempotencyKeyRef.current
        }
      });
      
      const data = await res.json();
      
      if (!res.ok) {
        if (res.status === 410) {
          // 410 Gone: The user took too long, or the server's cron/webhook beat them to it
          alert('Sorry, this reservation has expired. Your stock was released.');
          setReservation(prev => ({ ...prev, status: 'RELEASED' }));
        } else {
          alert(data.error || 'Failed to confirm purchase.');
        }
        setLoadingAction(null);
        return;
      }

      setReservation(data.reservation);
      alert('Purchase Confirmed Successfully!');
    } catch (err) {
      alert('Network error occurred while confirming.');
    } finally {
      setLoadingAction(null);
    }
  };

  const handleCancel = async () => {
    setLoadingAction('release');
    // Optimistic UI update: Immediately hide the checkout form so they can't double-click
    setReservation(prev => ({ ...prev, status: 'RELEASED' }));
    
    try {
      const res = await fetch(`/api/reservations/${reservation.id}/release`, {
        method: 'POST',
      });
      if (!res.ok) throw new Error('Failed to release');
      router.push('/');
    } catch (err) {
      alert('Network error. Could not cancel order.');
      // Revert the optimistic UI state back to PENDING
      setReservation(prev => ({ ...prev, status: 'PENDING' }));
      setLoadingAction(null);
    }
  };

  const isExpired = timeLeft <= 0 && reservation.status === 'PENDING';
  const minutes = Math.floor(timeLeft / 60);
  const seconds = timeLeft % 60;

  return (
    <Card className="max-w-xl mx-auto shadow-xl border-t-4 border-t-primary">
      <CardHeader className="bg-white border-b">
        <CardTitle className="text-3xl font-extrabold tracking-tight">Checkout</CardTitle>
        <CardDescription className="text-base">Review your reservation details</CardDescription>
      </CardHeader>
      
      <CardContent className="p-8 space-y-8 bg-neutral-50/50">
        <div className="flex justify-between items-center pb-6 border-b border-neutral-200">
          <div>
            <h3 className="font-bold text-xl text-neutral-900">{reservation.product.name}</h3>
            <p className="text-sm text-neutral-500 font-medium mt-1">Ships from: {reservation.warehouse.name}</p>
          </div>
          <div className="text-right">
            <p className="font-black text-2xl text-emerald-600">${reservation.product.price.toFixed(2)}</p>
            <p className="text-sm text-neutral-500 font-medium mt-1">Qty: {reservation.quantity}</p>
          </div>
        </div>

        {reservation.status === 'CONFIRMED' ? (
          <div className="bg-emerald-50 text-emerald-800 p-6 rounded-xl text-center border-2 border-emerald-200 shadow-sm transition-all duration-500 animate-in fade-in zoom-in">
            <p className="font-bold text-lg mb-1">🎉 Payment Confirmed!</p>
            <p className="text-sm">Your order is being processed and will ship soon.</p>
          </div>
        ) : reservation.status === 'RELEASED' || isExpired ? (
          <div className="bg-red-50 text-red-800 p-6 rounded-xl text-center border-2 border-red-200 shadow-sm transition-all duration-500 animate-in fade-in zoom-in">
            <p className="font-bold text-lg mb-1">⏰ Reservation Expired</p>
            <p className="text-sm">This item was removed from your cart and returned to inventory.</p>
          </div>
        ) : (
          <div className="bg-amber-50 text-amber-900 p-6 rounded-xl border-2 border-amber-200 flex flex-col items-center shadow-sm">
            <span className="text-sm font-bold uppercase tracking-wider opacity-80">Time remaining to complete order</span>
            <span className="text-5xl font-black mt-2 font-mono tracking-tighter tabular-nums drop-shadow-sm">
              {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}
            </span>
          </div>
        )}
      </CardContent>
      
      <CardFooter className="bg-white border-t p-6 flex gap-4">
        {reservation.status === 'PENDING' && !isExpired && (
          <>
            <Button 
              variant="outline" 
              className="w-full text-neutral-600 font-semibold h-12" 
              onClick={handleCancel}
              disabled={loadingAction !== null}
            >
              Cancel Order
            </Button>
            <Button 
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold h-12 shadow-sm" 
              onClick={handleConfirm}
              disabled={loadingAction !== null}
            >
              {loadingAction === 'confirm' ? 'Processing Secure Payment...' : 'Confirm Payment'}
            </Button>
          </>
        )}
        {(reservation.status === 'RELEASED' || reservation.status === 'CONFIRMED' || isExpired) && (
          <Button className="w-full h-12 font-bold" onClick={() => router.push('/')}>
            Return to Store
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
