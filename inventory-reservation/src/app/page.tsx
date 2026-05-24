import { prisma } from '@/lib/prisma';
import { ReserveButton } from '@/components/reserve-button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

// Next.js 15: Force this Server Component to render dynamically on every request
// so that it always fetches the absolute latest stock counts from the DB.
export const dynamic = 'force-dynamic';

export default async function Home() {
  let products;
  try {
    // Fetch products and eagerly include their inventories and warehouse details
    products = await prisma.product.findMany({
      include: {
        inventories: {
          include: {
            warehouse: true,
          },
        },
      },
    });
  } catch (error: any) {
    console.error("Database connection failed:", error);
    return (
      <main className="min-h-screen bg-neutral-50 p-6 md:p-12 flex items-center justify-center">
        <div className="max-w-2xl mx-auto space-y-6 bg-white p-8 rounded-xl border border-red-200 shadow-sm text-center">
          <h1 className="text-2xl font-bold text-red-600">Database Connection Failed</h1>
          <p className="text-neutral-600 text-lg">
            The application cannot connect to the PostgreSQL database.
          </p>
          <div className="bg-neutral-100 p-4 rounded text-left overflow-auto text-sm text-neutral-800 font-mono">
            {error.message || "Unknown error"}
          </div>
          <p className="text-neutral-500">
            Please ensure you have replaced the placeholder <code>DATABASE_URL</code> in your <code>.env</code> file with your actual Neon or Supabase connection string.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-neutral-50 p-6 md:p-12">
      <div className="max-w-6xl mx-auto space-y-10">
        <div className="space-y-2">
          <h1 className="text-4xl font-extrabold tracking-tight lg:text-5xl text-neutral-900">
            Tech Inventory Demo
          </h1>
          <p className="text-muted-foreground text-lg max-w-2xl">
            This page utilizes Next.js 15 Server Components to read directly from PostgreSQL. Try reserving the last iPhone in the West Coast Hub simultaneously in two browsers to test the concurrency locks!
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {products.map((product) => (
            <Card key={product.id} className="flex flex-col shadow-sm hover:shadow-md transition-shadow">
              <CardHeader className="pb-4">
                <CardTitle className="text-2xl">{product.name}</CardTitle>
                <CardDescription className="text-xl font-medium text-emerald-600">
                  ${product.price.toFixed(2)}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex-1 space-y-6">
                <div>
                  <h4 className="font-semibold text-xs tracking-wider uppercase text-neutral-500 mb-3">
                    Available at Warehouses:
                  </h4>
                  <div className="space-y-4">
                    {product.inventories.map((inventory) => {
                      const availableStock = inventory.totalStock - inventory.reservedStock;
                      const isLowStock = availableStock > 0 && availableStock <= 5;
                      
                      return (
                        <div key={inventory.id} className="bg-white p-4 rounded-xl border flex flex-col justify-between">
                          <div>
                            <p className="font-semibold text-neutral-800">{inventory.warehouse.name}</p>
                            <div className="flex justify-between items-center mt-2 text-xs text-neutral-500">
                              <span>Total: {inventory.totalStock}</span>
                              <span>Reserved: {inventory.reservedStock}</span>
                            </div>
                            
                            <div className="mt-3 text-sm font-bold flex items-center">
                              {availableStock > 0 ? (
                                <span className={isLowStock ? "text-amber-500" : "text-emerald-600"}>
                                  {availableStock} Available {isLowStock && " (Almost Gone!)"}
                                </span>
                              ) : (
                                <span className="text-red-500">Out of Stock</span>
                              )}
                            </div>
                          </div>
                          <ReserveButton 
                            productId={product.id} 
                            warehouseId={inventory.warehouseId} 
                            availableStock={availableStock} 
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </main>
  );
}
