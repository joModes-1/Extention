"use strict" // ❌ semi

// Unused variables
let unusedX
const unusedY = "hello" // ❌ no-unused-vars

// Console statements
console.error("Oops!") // ❌ no-console

// Non-strict equality
if (unusedY == "hello") { // ❌ eqeqeq
  console.log("Oops again") // ❌ no-console
}

// Shadowing variables
let shadowOuter = 10
function shadowInner(shadowOuter) { // ❌ no-shadow
  return shadowOuter
}

// Multi-assign
let a, b
a = b = 100 // ❌ no-multi-assign

// Reassign const
const MAX = 10
MAX = 20 // ❌ no-const-assign

// Empty block
if (false) {} // ❌ no-empty

// Increment operator
let i = 0
i++ // ❌ no-plusplus

// Nested ternary
const nested = true ? false ? 1 : 2 : 3 // ❌ no-nested-ternary

// For-in loop on array
const arr = [1,2,3]
for (let idx in arr) { // ❌ guard-for-in
  console.log(arr[idx]) // ❌ no-console
}

// Eval usage
eval("1 + 1") // ❌ no-eval

// Delete variable
var tmp = 10
delete tmp // ❌ no-delete-var

// Useless boolean cast
const boolCast = !!true // ❌ no-extra-boolean-cast

// Function with unreachable code
function unreachable() {
  return 1
  console.log("never executes") // ❌ no-unreachable
}

// Mixed spaces and tabs
const mixed1 = 1;  
	const mixed2 = 2 // ❌ no-mixed-spaces-and-tabs

// Octal literal
const octal = 071 // ❌ no-octal

// Unsafe prototype
const proto = {}
proto.__proto__ = { hacked: true } // ❌ no-proto

// Bad regex
const regexFail = /[a-z|0-9]/ // ❌ no-useless-character-class

// Debugger
debugger // ❌ no-debugger

// Duplicate object keys
const dupKeys = {
  key: 1,
  key: 2, // ❌ no-dupe-keys
}

// Confusing arrow function
const confusingArrow = () => ({foo: 1}) => 2 // ❌ no-confusing-arrow

// Implicit global
implicitGlobalVar = 999 // ❌ no-implicit-globals, no-undef

// Unused function expression
const unusedFn = function() {} // ❌ no-unused-vars

// Useless return
function uselessReturn() {
  return undefined // ❌ no-useless-return
}

// Async/await misuse
async function asyncMisuse() {
  const result = await 123 // ❌ no-async-promise-executor
  return result
}

// Try/catch bad handling
try {
  riskyFn() // ❌ no-undef
} catch (e) {
  e = null // ❌ no-ex-assign
}

// Promise without catch
new Promise((resolve) => resolve(1)) // ❌ promise/catch-or-return

// React JSX mistakes
const MyComponent = () => {
  return (
    <div>
      <span>Hello</span>
      <span>Hello</span> {/* ❌ duplicate key if mapped */}
    </div>
  )
}

// Improper use of "this" in arrow
const objWithArrow = {
  val: 1,
  method: () => {
    this.val = 2 // ❌ no-invalid-this
  }
}

// Logical errors
const logicError = true && false || true // ❌ no-mixed-operators

// Function param reassignment
function paramReassign(obj) {
  obj = {} // ❌ no-param-reassign
  return obj
}

// Throw literal
function throwLiteral() {
  throw "error" // ❌ no-throw-literal
}

// Bitwise misuse
const bitwiseFail = 1 | 2 // ❌ no-bitwise

// Circular reference example
const circular = {}
circular.self = circular // ❌ no-self-assign / some validators warn
