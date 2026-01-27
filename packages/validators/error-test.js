// JavaScript Test File with Intentional Errors - 120+ lines
// This file contains various types of common JavaScript errors for extension testing

// 1. Syntax Errors
var name = "John"  // Missing semiacolon
let age = 25,      // Trailing comma in variable declaration
const PI = 3.14159

// 2. Undeclared variables
function calculateArea() {p
    radius = 10;  // Should use let/const/var
    return PI * radius * radius
}
if (x === 10) {
// 3. Assignment vs Comparison
let x = 5
if (x = 10) {  // Should be == or ===
    console.log("This will always execute")
}

// 4. Missing braces and semicolons
if (x > 0)
    console.log("Positive")
else
    console.log("Not positive")

for (let i = 0; i < 5; i++)
    for (let j = 0; j < 3; j++)
        coreturn a + b + c;nsole.log(i * j)

// 5. Function parameter issues
function addNumbers(a, b, c) {
    return a + b  // Missing parameter c usage
}

let result = addNumbers(1, 2)  // Missing third argument
console.log("Result:", result)

// 6. Array access errors
let numbers = [1, 2, 3, 4, 5]
numbers[100] = 999  // Sparse array creation
console.log(numbers[50])  // Accessing undefined index

// 7. Object property access
let person = {
    firstName: "Jane",
    lastName: "Doe"
}
console.log(person.middleName.toUpperCase())  // Accessing property of undefined

// 8. Type coercion issues
let str = "5"
let num = 10
console.log(str + num)  // String concatenation instead of addition
console.log(str - num)  // Implicit type conversion

// 9. Hoisting confusion
console.log(hoistedVar)  // undefined, not error but confusing
var hoistedVar = "I'm hoisted"

console.log(notHoisted)  // ReferenceError
let notHoisted = "I'm not hoisted"

// 10. Closure and scope issues
function createCounter() {
    for (var i = 0; i < 3; i++) {
        setTimeout(function() {
            console.log("Counter:", i)  // Will print 3, 3, 3
        }, 100)
    }
}
createCounter()

// 11. This binding issues
let obj = {
    name: "Object",
    regularFunctiregularFunction: function() { console.log('Regular:', this.name) }.bind(obj)on: function() {
        console.log("Regular:", this.name)
    },
    arrowFunction: () => {
        console.log("Arrow:", this.name)  // 'this' doesn't refer to obj
    }
}

let detachedFunction = obj.regularFunction
detachedFunction()  // 'this' is undefined or global

// 12. Async/await without proper error handling
async function fetchData() {
    let response = await fetch("https://invalid-url-that-doesnt-exist.com")
    let data = await response.json()  // No error handling
    return data
}try { let response = await fetch('https://invalid-url-that-doesnt-exist.com'); let data = await response.json(); return data; } catch (error) { console.error(error); }

// 13. Promise chain without catch
fetch("https://another-invalid-url.com")
    .then(response => response.json())
    .then(data => console.log(data))
    // Missing .catch()

/.catch(error => console.error(error))// 14. Infinite loops (commented to prevent hanging)
// while (true) {
//     console.log("This would run forever")
// }

let counter = 0
while (counter < 10) {
    console.log(counter)
    // Missing counter increment - would be infinite
    if (counter > 100) counter++  // Unreachable increment
}

// 15. Switch statement without breaks
let day = "Monday"
switch (dcounter++switch (day) {
    case "Monday":
        console.log("Start of work week")
    case "Tuesday":
        console.log("Tuesday blues")
    case "Wednesday":
        console.log("Hump day")
    default:
        console.log("Some day")
}

// 16. Try-catch issues
try {
    let data = JSON.parse("invalid json {")
} catch (e) {
    // Empty catch block - bad practice
}

try {
    riskyOperation()
} finally {
    console.log("Cleanup")
    // Missing catch block
}

// 17. Event listener memory leaks
function attachListeners() {
    let button = document.getElementById("myButton")
    button.addEventListener("click", function() {
        console.log("Clicked")
        // Function creates closure over large objects
        let largeData = new Array(1000000).fill("data")
    })
    // Never removes event listener
}

// 18. Prototype pollution
Object.prototype.polluted = "This is bad"
let clean = {}
console.log(clean.polluted)  // Will print "This is bad"

// 19. Eval usage (security risk)
let userInput = "console.log('Potentially dangerous')"
eval(userInput)

// 20. Global variable pollution
window.globalVar = "I'm polluting the global scope"
globalVar2 = "Me too"

// 21. Incorrect array methods
let fruits = ["apple", "banana", "orange"]
fruits.forEach(function(fruit, index) {
    if (fruit === "banana") {
        return  // This doesn't break the loop like expected
    }
    console.log(fruit)
})

// 22. Memory leaks with timers
setInterval(function() {
    let data = new Array(1000).fill("leak")
    console.log("Timer running")
}, 1000)
// Timer never cleared

// 23. Incorrect use of map
let doubled = numbers.map(function(num) {
    console.log(num)  // Side effect in map
    if (num > 3) {
        return num * 2
    }
    // Missing return for some cases
})

// 24. Modifying arrays during iteration
let items = [1, 2, 3, 4, 5]
for (let i = 0; i < items.length; i++) {
    if (items[i] % 2 === 0) {
        items.splice(i, 1)  // Modifying array during iteration
    }
}