// Test script for AI Code Auto-Validation & Auto-Fix

// Instructions:
// 1. Enable auto-fix mode in VS Code: Run command "AI Validator: Enable Auto Fix"
// 2. Open this file in VS Code
// 3. Paste a large chunk of AI-generated code (or simulate by pasting 200+ chars quickly)
// 4. Watch the status bar for validation and fix process

// Example problematic code to paste (simulate AI-generated code):
/*
function calculateTotal(items) {
    var total = 0;
    for (let i = 0; i < items.length; i++) {
        total = total + items[i].price;  // Missing null check
    }
    console.log("Total is: " + total)  // Missing semicolon
    return total
}

const processData = (data) => {
    if (data == null) {  // Should use ===
        return null
    }
    
    let result = new Array()  // Should use []
    for (var item of data) {  // var should be const
        if (item.active == true) {  // Redundant comparison
            result.push(item)
        }
    }
    
    return result
}

// Unused variable
let unusedVariable = 42;

// Function with multiple issues
function validateUser(user) {
    if (!user.name == "") {  // Logic error
        return false
    }
    
    if (user.age != null && user.age != undefined) {  // Redundant checks
        if (user.age < 18) {
            console.log("User is minor")
        }
    }
    
    return true
}
*/

// PASTE ABOVE CODE (uncommented) TO TRIGGER AUTO-VALIDATION

console.log('Test file ready. Paste AI-generated code above to test auto-validation.');
