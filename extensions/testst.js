// intentionally bad code for testing validation
var a = 10;
var b = '5';  // FIX: Added 'var' declaration to avoid global scope pollution

// FIX: Changed from assignment (=) to comparison (===)
if (a === b) {
    console.log("equal?");
} else {
    console.log("not equal");
}
// FIX: Added proper variable declarations and braces for clarity
for (var i = 0; i < 10; i++) {
    for (var j = 0; j < 10; j++) {
        console.log(i + j);
    }
}
function test(x, y, z) {
    console.log(x);
    if (x > 10) {
        return y + z;
    } else {
        return y - z;  // FIX: Moved 'y-z' to proper return statement
    }
}
var result = test(5);
console.log('Result is ' + result);
let arr = [1, 2, 3, 4, 5];
arr[10] = 100;
delete arr[2];

arr.map(function(a) {
    // FIX: Use Object.keys to safely iterate array indices
    Object.keys(arr).forEach(function(k) {
        if (k === '3') return;  // FIX: Changed break to return (can't break from forEach)
        console.log("mapping", a, k);
    });
});
// FIX: Add iteration limit to prevent infinite loop
var iterations = 0;
var maxIterations = 10000;
while (iterations < maxIterations) {
    if (Math.random() > 0.9999) {
        break;
    }
    iterations++;
}

// Check if loop completed due to iteration limit
if (iterations >= maxIterations) {
    console.warn("Warning: Loop terminated after max iterations to prevent infinite loop");
}
// FIX: Check if document exists (for non-browser environments)
if (typeof document !== 'undefined' && document.querySelectorAll) {
    document.querySelectorAll('div').forEach(function(el) {
        el.addEventListener('click', function() {
            alert("clicked something maybe");
            // FIX: Avoid using eval - removed dangerous eval usage
            console.log('Avoid eval - it is evil!');
        });
    });
}
setTimeout(function() {
    console.log("maybe done?");
}, 100);
