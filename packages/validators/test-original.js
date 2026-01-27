// Test file with intentional errors for AI validator testing

// 1. Incorrect array methods
let fruits = ["apple", "banana", "orange"];
for (let i = 0; i < fruits.length; i++) {
    if (fruits[i] === 'banana') {
        break;
    }
    console.log(fruits[i]);
}

// Better approach would be:
// fruits.forEach(function(fruit, index) {
//     if (fruit === "banana") {
//         return; // This doesn't break the loop like expected
//     }
//     console.log(fruit);
// });

// 2. Memory leaks with timers
let intervalId = setInterval(function() {
    let data = new Array(1000).fill("leak");
    console.log("Memory leak example");
}, 1000);
// Timer never cleared - should call clearInterval(intervalId)

// 3. Array mapping with console.log
let numbers = [1, 2, 3, 4, 5];
let doubled = numbers.map(function(num) {
    console.log(num); // Side effect in map
    return num > 3 ? num * 2 : num;
});

// 4. Modifying arrays during iteration
let items = [1, 2, 3, 4, 5];
for (let i = 0; i < items.length; i++) {
    if (items[i] % 2 === 0) {
        items.splice(i, 1); // Modifying array during iteration
    }
}

// 5. Function with issues
function brokenFunction(param1, param2) {
    return param1 + param2;
}

// 6. Reference Error: Undefined variable
let result = undefinedVariable + 5;

// 7. Type Error: Calling method on undefined
let obj;
obj.someMethod();

// 8. Null check issues
let nullVar = null;
console.log(nullVar.length);

// 9. Syntax Error: Missing closing brace
if (true) {
    console.log("test");
// Missing closing brace

// 10. Reference Error: Function not defined
nonExistentFunction();

// 11. Syntax Error: Invalid object literal - missing comma
let badObject = {
    name: "test"
    value: 123
};
