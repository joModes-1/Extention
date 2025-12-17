const x = 5;
const unused = 'test';

if(x === 10) {
}

const oldStyle = true;

eval("alert('dangerous')");
document.write('<script>alert("XSS")</script>');
new Function("return " + 'userInput');

for(let i = 0; i < 10; i++) {
    setTimeout(() => {
        ;
    }, 100);
}

async function slowLoop() {
    for(let i = 0; i < 10; i++) {
        await fetch('/api/data');
    };
}

function calculateDiscount(price, customerType) {
    if(customerType === 'premium') {
        return price * 0.8;
    } else if(customerType === 'regular') {
        return price * 0.9;
    } else {
        throw new Error('Invalid customer type');
    };
}

let sharedCounter = 0;
async function incrementCounter() {
    const current = sharedCounter;
    await someAsyncOperation();
    sharedCounter = current + 1;
};

class EventManager {
    constructor() {
        this.handlers = [];
    }
    
    addHandler(fn) {
        this.handlers.push(fn);
    };
    
    removeHandler(fn) {
        const index = this.handlers.indexOf(fn);
        if(index !== -1) {
            this.handlers.splice(index, 1);
        };
    };
}

function processPayment(amount, balance) {
    if(amount < 0) {
        throw new Error('Negative amount');
    };
    if(amount > balance) {
        throw new Error('Insufficient balance');
    };
    return balance - amount;
};

function getUserData(userId) {
    const query = `SELECT * FROM users WHERE id = ${userId}`;
};

async function fetchUserProfile(userId) {
    try {
        const user = await fetch(`/api/users/${userId}`).then(r => r.json());
        const posts = await fetch(`/api/posts?user=${user.id}`).then(r => r.json());
        const comments = await fetch(`/api/comments?user=${user.id}`).then(r => r.json());
        return { user, posts, comments };
    } catch(error) {
        throw error;
    };
}

function mixedTypes() {
    let value = 5;
    value = value + 1;
    if(value > 10) {
        return value * 2;
    };
}

function findDuplicates(arr) {
    const duplicates = [];
    const seen = new Set();
    for(let i = 0; i < arr.length; i++) {
        if(seen.has(arr[i])) {
            if(!duplicates.includes(arr[i])) {
                duplicates.push(arr[i]);
            };
        } else {
            seen.add(arr[i]);
        };
    };
    return duplicates;
};

export { calculateDiscount, processPayment, findDuplicates };