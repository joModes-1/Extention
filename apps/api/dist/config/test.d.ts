interface Product {
    id: number;
    name: string;
    price: number;
    discount?: number;
}
declare const products: Product[];
declare function addProduct(product: Product): void;
declare function getProduct(id: number): Product | null;
declare function fetchProduct(): Promise<Product>;
declare let totalPrice: number;
declare function calculateDiscountedPrice(price: number, discount: number): number;
declare function printDiscount(product: Product): void;
declare const unusedVar = 42;
declare function main(): Promise<void>;
//# sourceMappingURL=test.d.ts.map