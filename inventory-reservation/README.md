# Inventory Reservation System

A production-grade, concurrency-safe inventory reservation and checkout system built with Next.js 15, PostgreSQL, and Redis.

## 1. Project Overview
This project solves one of the most notoriously difficult problems in e-commerce: **preventing overselling while maintaining high availability**. When a user adds an item to their cart, the inventory is reserved for 10 minutes. If the payment succeeds, the stock is permanently deducted. If the session expires or fails, the stock is safely released back into the pool.

## 2. Architecture
- **Client (Frontend)**: Next.js 15 App Router using React Server Components for ultra-fast, direct-to-database data fetching (listing page), combined with rich Client Components for live timers and optimistic UI updates.
- **Server (API)**: Next.js Route Handlers exposing secure endpoints for reserving, confirming, and releasing stock.
- **Database**: PostgreSQL handles the ACID transactions required to serialize concurrent reservation requests.
- **Cache & Webhooks**: Redis is utilized for strict API idempotency, preventing duplicate charges, while a background Vercel Cron Job acts as a garbage collector for expired reservations.

## 3. Tech Stack
- **Framework**: Next.js 15 (App Router), TypeScript
- **Database**: PostgreSQL (via Neon / Supabase)
- **ORM**: Prisma
- **Cache/Idempotency**: Upstash Redis
- **Background Jobs**: Vercel Cron
- **Styling**: Tailwind CSS + shadcn/ui
- **Validation**: Zod

## 4. Database Schema
The database is strictly normalized to decouple abstract entities from physical constraints:
- `Product`: Metadata (name, price).
- `Warehouse`: Physical locations.
- `Inventory`: The junction table linking a Product to a Warehouse. Contains the critical `totalStock` (physical items on shelves) and `reservedStock` (items currently held in users' carts). Available stock is calculated dynamically as `totalStock - reservedStock`.
- `Reservation`: Tracks the state (`PENDING`, `CONFIRMED`, `RELEASED`) and the `expiresAt` timestamp of a specific checkout session.

## 5. Concurrency Handling
This system is hardened against race conditions using PostgreSQL's **Row-Level Locking** combined with its default isolation semantics.

### Why READ COMMITTED + FOR UPDATE is sufficient
By default, PostgreSQL operates in the `READ COMMITTED` isolation level. Without explicit locks, concurrent transactions would simultaneously read the exact same available stock value, leading directly to overselling. 
Instead of incurring the massive system-wide performance overhead of upgrading the entire database to a `SERIALIZABLE` isolation level, we surgically use `SELECT ... FOR UPDATE`. This elevates the specific inventory row to local serializability by imposing an exclusive write lock. 

When a user attempts to reserve stock, the API wraps the logic in a Prisma `$transaction` and executes:
```sql
SELECT * FROM "Inventory" WHERE "productId" = $1 AND "warehouseId" = $2 FOR UPDATE
```
The `FOR UPDATE` clause places an exclusive lock on the specific inventory row. If 500 users attempt to buy the last iPhone at the exact same millisecond, PostgreSQL forces them into a queue. The first user gets the lock, increments the `reservedStock`, and commits. The lock is released, and the second user's query executes, immediately seeing the updated stock and receiving a `409 Conflict`. No overselling is possible.

## 6. Expiry Handling
Reservations are granted a 10-minute TTL (Time-To-Live). If the user does not finalize checkout, the reservation expires.
- **Primary Mechanism**: A Vercel Cron Job triggers `/api/cron/cleanup-reservations` every minute. It executes a lightning-fast indexed query (`@@index([status, expiresAt])`) to find stale reservations, locks them (`FOR UPDATE`), sets them to `RELEASED`, and decrements the `reservedStock`.
- **Race Condition Prevention**: If a user confirms their payment at the exact millisecond the cron job attempts to release it, row-level locks force serialization. If the user's payment commits first, the cron job sees the state is no longer `PENDING` and safely exits.

## 7. Setup Instructions
Clone the repository and install the dependencies:
```bash
npm install
```

## 8. Environment Variables
Copy `.env.example` to `.env` and fill in the values:
```env
# PostgreSQL connection string (Neon/Supabase)
DATABASE_URL="postgresql://user:password@host/db?sslmode=require"

# Upstash Redis for Idempotency
UPSTASH_REDIS_REST_URL="..."
UPSTASH_REDIS_REST_TOKEN="..."

# Vercel Cron Secret (Optional for local dev)
CRON_SECRET="your_secure_secret"
```

## 9. Running Locally
1. Push the Prisma schema to your database:
   ```bash
   npx prisma db push
   ```
2. Seed the database with demo warehouses, products, and inventory:
   ```bash
   npm run prisma:seed
   ```
   *(Note: The seed script requires `tsx` which is installed as a dev dependency).*
3. Start the Next.js development server:
   ```bash
   npm run dev
   ```
4. Open [http://localhost:3000](http://localhost:3000)

## 10. Deployment Steps
1. Push the code to GitHub.
2. Import the project into Vercel.
3. Add the environment variables in the Vercel dashboard.
4. Deploy. The `vercel.json` file will automatically configure the background cron job to run every minute.

## 11. Tradeoffs
- **Postgres Row-Level Locks vs Redis Distributed Locks**: Row-level locks in Postgres were chosen over Redis Redlock because the database is the ultimate source of truth. Redis locks in a serverless environment can fail due to network partitions, leaving data out of sync. A Postgres transaction guarantees ACID compliance, even if the Node.js process crashes midway.
- **Vercel Cron vs QStash Webhooks**: A cron job running every 60 seconds means a reservation might theoretically stay locked for 10 minutes and 59 seconds. For ultra-precise millisecond releasing, a message broker like AWS SQS or Upstash QStash could be used, but Cron was chosen for architectural simplicity and reliability (no lost webhook messages).

## 12. Future Improvements
- **Optimistic Locking**: For extremely high-throughput flash sales (e.g., concert tickets), row-level locks can cause database contention (blocking). We could switch to Optimistic Concurrency Control (OCC) using a `@updatedAt` version column to throw errors faster without locking the row.
- **Sharded Inventory**: If one warehouse is hammered with requests, we could shard the `Inventory` table into distinct "bins" to allow parallel reservations.
- **Analytics**: Emit events to an EventBridge / Kafka queue upon reservation failures (409s) to track demand and alert procurement teams.
