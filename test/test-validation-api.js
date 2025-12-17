let a = 10;
let b;
if (a === 10) {
    console.log('a is 10');
} else {
    console.log('a is not 10');
}
let i;
let j;
for (let i = 0; i < 10; i++) {
    for (let j = 0; j < 10; j++) {
        console.log(i + ' ' + j);
    }
}
function test(a, b) {
    return a + b;
}
console.log(test(1, 2));
let arr = [1, 2, 3];
console.log(arr[0]);
let k;
for (let k in arr) {
    if (arr.hasOwnProperty(k)) {
        console.log(arr[k]);
    }
}
let sum = 0;
for (let i = 0; i < arr.length; i++) {
    sum += arr[i];
}
console.log(sum);