"use strict";
// 40-line TypeScript test file
const products = [];
function addProduct(product) {
    products.push(product);
}
function getProduct(id) {
    const p = products.find(p => p.id === id);
    if (!p) {
        throw new Error('Product not found');
    }
    return p;
}
async function fetchProduct() {
    return {
        id: 101,
        name: "Laptop",
        price: 1000
    };
}
let totalPrice = 500;
function calculateDiscountedPrice(price, discount) {
    return price - discount;
}
calculateDiscountedPrice(200, 50);
function printDiscount(product) {
    if (product.discount !== undefined) {
        console.log(product.discount.toFixed(2));
    }
}
const unusedVar = 42;
async function main() {
    const prod = await fetchProduct();
    addProduct(prod);
    const found = getProduct(prod.id);
    if (found) {
        printDiscount(found);
    }
}
main();
//# sourceMappingURL=test.js.map