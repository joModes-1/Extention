// Test file for AI Auto Fix
// This file contains intentional issues that should be fixed

// Issue 1: Using var instead of const/let
var myVariable = 10;

// Issue 2: Using == instead of ===
if (myVariable == 10) {
    console.log("Equal");
}

// Issue 3: Missing semicolon
const test = "hello"

// Issue 4: Console.log in production code
console.log("Debug message");

// Issue 5: Function with no return type (for TypeScript)
function add(a, b) {
    return a + b
}

// Issue 6: Unused variable
const unusedVar = "I am not used";

// Issue 7: String concatenation instead of template literal
const name = "World";
const greeting = "Hello " + name + "!";
