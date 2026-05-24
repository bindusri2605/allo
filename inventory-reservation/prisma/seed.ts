import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  console.log('Seeding database...')

  // Clear existing data (optional, but good for local dev)
  await prisma.reservation.deleteMany()
  await prisma.inventory.deleteMany()
  await prisma.product.deleteMany()
  await prisma.warehouse.deleteMany()

  // 1. Create Warehouses
  const warehouse1 = await prisma.warehouse.create({
    data: { name: 'Main Fulfillment Center (NY)' }
  })
  const warehouse2 = await prisma.warehouse.create({
    data: { name: 'West Coast Hub (CA)' }
  })

  // 2. Create Products
  const product1 = await prisma.product.create({
    data: { name: 'MacBook Pro 16"', price: 2499.00 }
  })
  const product2 = await prisma.product.create({
    data: { name: 'iPhone 15 Pro Max', price: 1199.00 }
  })
  const product3 = await prisma.product.create({
    data: { name: 'Sony WH-1000XM5 Headphones', price: 398.00 }
  })

  // 3. Create Inventory
  // MacBook Pro inventory
  await prisma.inventory.create({
    data: {
      productId: product1.id,
      warehouseId: warehouse1.id,
      totalStock: 50,
      reservedStock: 0,
    }
  })
  await prisma.inventory.create({
    data: {
      productId: product1.id,
      warehouseId: warehouse2.id,
      totalStock: 20,
      reservedStock: 0,
    }
  })

  // iPhone inventory
  await prisma.inventory.create({
    data: {
      productId: product2.id,
      warehouseId: warehouse1.id,
      totalStock: 100,
      reservedStock: 0,
    }
  })
  await prisma.inventory.create({
    data: {
      productId: product2.id,
      warehouseId: warehouse2.id,
      totalStock: 2, // Low stock here makes it perfect for testing race conditions!
      reservedStock: 0,
    }
  })

  // Sony Headphones inventory
  await prisma.inventory.create({
    data: {
      productId: product3.id,
      warehouseId: warehouse1.id,
      totalStock: 300,
      reservedStock: 0,
    }
  })

  console.log('Database seeded successfully! (3 Products, 2 Warehouses, 5 Inventory Records)')
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
