let a = 10;
let b;
if (a = 10) {
    console.log('a is 10');
} else {
    console.log('a is not 10');
}
let c = 20;
for (let i = 0; i < 10; i++) {
    for (let j = 0; j < 10; j++) {
        console.log(i + ' ' + j);
    }
}
function test(a, b) {
    return a + b;
}
console.log(test(10, 20));
let arr = [1, 2, 3, 4, 5];
console.log(arr[4]);
let k = 10;
for (let i = 0; i < arr.length; i++) {
    if (arr[i] === 5) {
        console.log('found 5');
    }
}
let sum = 0;
for (let i = 0; i < 10; i++) {
    sum += i;
}
console.log(sum);
let obj = {
    a: 10,
    b: 20
};
for (let key in obj) {
    if (obj.hasOwnProperty(key)) {
        console.log(key + ': ' + obj[key]);
    }
}
let func = function() {
    console.log('func called');
};
func();
let arr2 = [1, 2, 3, 4, 5];
arr2.map((x) => {
    return x * 2;
});
console.log(arr2);
let num = 10;
if (num === 10) {
    console.log('num is 10');
} else {
    console.log('num is not 10');
}
let str = 'hello';
console.log(str);
let bool = true;
if (bool) {
    console.log('bool is true');
} else {
    console.log('bool is false');
}