// Test file with JavaScript errors for AI Fix Engine
const x = 5
var y = 10  // Should use const or let
console.log('test')  // Should not use console.log in production
if (x == 5) {  // Should use ===
  return true
}

// Missing semicolons
const obj = {
  name: 'test',
  value: 42
}

// Unused variable
var unusedVar = 'not used'

// Inconsistent quotes
const str1 = "double quotes"
const str2 = 'single quotes'

// Using var in loop
for (var i = 0; i < 10; i++) {
  console.log(i)
}

// Function without return
function getUser() {
  const user = { id: 1, name: 'John' }
  // Missing return statement
}

module.exports = { getUser }
