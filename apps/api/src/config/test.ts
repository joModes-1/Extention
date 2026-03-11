// 40-line TypeScript test file

interface Product {
  id: number;
  name: string;
  price: number;
  discount?: number;
}

const products: Product[] = []

function addProduct(product: Product) {
  products.push(product)
}

function getProduct(id: number): Product | null {
  const p = products.find(p => p.id === id)
  if (!p) {
    throw new Error('Product not found');
  }
  return p
}

async function fetchProduct(): Promise<Product> {
  return {
    id: 101,
    name: "Laptop",
    price: 1000
  }
}

let totalPrice: number = 500

function calculateDiscountedPrice(price: number, discount: number) {
  return price - discount
}

calculateDiscountedPrice(200, 50)

function printDiscount(product: Product) {
  if (product.discount !== undefined) {
    console.log(product.discount.toFixed(2))
  }
}

const unusedVar = 42

async function main() {
  const prod = await fetchProduct()
  addProduct(prod)

  const found = getProduct(prod.id)
  if (found) {
    printDiscount(found)
  }
}

main()