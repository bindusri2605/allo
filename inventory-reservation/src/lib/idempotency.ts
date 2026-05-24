import { redis } from '@/lib/redis';
import { NextResponse } from 'next/server';

export async function withIdempotency(
  req: Request,
  action: () => Promise<NextResponse>
) {
  const idempotencyKey = req.headers.get('idempotency-key');

  if (!idempotencyKey) {
    // In strict environments, we might return a 400 here. 
    // For this demo, we bypass if not provided.
    return action();
  }

  const redisKey = `idempotency:${idempotencyKey}`;

  // 1. Check if we already have a saved response for this key
  const cachedResponse = await redis.get<{ status: number; body: any } | 'PROCESSING'>(redisKey);

  if (cachedResponse) {
    if (cachedResponse === 'PROCESSING') {
      return NextResponse.json(
        { error: 'Conflict - This exact request is currently being processed' }, 
        { status: 409 }
      );
    }
    // Return the exact same response as the original request
    return NextResponse.json(cachedResponse.body, { status: cachedResponse.status });
  }

  // 2. Set a lock (NX = Not Exists) to prevent concurrent identical requests
  const acquired = await redis.set(redisKey, 'PROCESSING', { nx: true, ex: 60 }); 

  if (!acquired) {
    // If acquired is null, it means another thread just set it a millisecond ago
    return NextResponse.json(
      { error: 'Conflict - This exact request is currently being processed' }, 
      { status: 409 }
    );
  }

  try {
    // 3. Execute the actual business logic
    const response = await action();
    
    // 4. Extract the response body so we can cache it
    const clonedResponse = response.clone();
    let responseBody;
    try {
      responseBody = await clonedResponse.json();
    } catch {
      responseBody = await clonedResponse.text();
    }

    // 5. Do NOT cache 5xx Server Errors so the user can safely retry later.
    if (response.status >= 500) {
      await redis.del(redisKey);
      return response;
    }

    // Save the successful or expected client-error result to Redis for 24 hours (86400 seconds)
    await redis.set(
      redisKey, 
      { status: response.status, body: responseBody }, 
      { ex: 86400 }
    );

    return response;
  } catch (error) {
    // If the server crashed unexpectedly (e.g. 500 error), remove the lock 
    // so the client can safely retry the request.
    await redis.del(redisKey);
    throw error;
  }
}
