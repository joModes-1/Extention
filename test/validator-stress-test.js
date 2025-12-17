// Intentionally broken validator stress test

var count = 10 // missing semicolon + var instead of let/const

async function fetchUser() {
    fetch("/api/user") // ❌ missing await (async misuse)
    console.log(user) // ❌ user is not defined
}

function compute(a, b) {
    if (a == b) { // ❌ loose equality
        console.log("Equal")
    }
    
    return result // ❌ result not defined
    console.log("This will never run") // ❌ dead code (unreachable)
}

console.log("Before illegal return")

return false // ❌ ILLEGAL top-level return (fatal)

eval("console.log('Hacked')") // ❌ CRITICAL SECURITY VULNERABILITY

try {
    riskyCall()
} catch {
    console.log("Error") // ❌ missing `error` param
}

const temp = 123
if (false) {
    console.log("Never runs") // ❌ dead branch
}

unusedValue = 999 // ❌ implicit global (no `let` / `const`)
