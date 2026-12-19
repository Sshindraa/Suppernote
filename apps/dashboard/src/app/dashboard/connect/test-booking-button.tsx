'use client';

import { useState } from 'react';
import { CalendarCheck, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useApi } from '@/lib/api';
import { openTestBooking } from '@/lib/test-booking';

export function TestBookingButton() {
  const { post } = useApi();
  const [loading, setLoading] = useState(false);

  async function handleClick() {
    setLoading(true);
    try {
      const outcome = await openTestBooking({ post: (path) => post(path) });
      if (outcome) toast.error(outcome.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button onClick={handleClick} disabled={loading}>
      {loading ? <Loader2 className="animate-spin" /> : <CalendarCheck />}
      Tester une réservation
    </Button>
  );
}
