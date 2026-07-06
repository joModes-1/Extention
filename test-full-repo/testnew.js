// testValidator.js

// Fake imports (some used, some unused)
const fs = require("fs");
const path = require("path");
const axios = require("axios"); // used
const os = require("os"); // unused

// Global variable (bad practice)
let globalCounter = 0;

// Utility function
function formatUser(user) {
    if (!user) return null;

    return {
        id: user.id || Math.random(),
        name: user.name?.trim() || "Anonymous",
        email: user.email || null,
    };
}

// Async function with error handling issue
async function fetchUsers() {
    try {
        const response = await axios.get("https://jsonplaceholder.typicode.com/users");
        return response.data;
    } catch (err) {
        console.log("Error fetching users"); // missing err log
    }
}

// Function with duplicated logic
function filterActiveUsers(users) {
    return users.filter(u => u.active === true);
}

function filterInactiveUsers(users) {
    return users.filter(u => u.active === false);
}

// Class example
class UserService {
    constructor() {
        this.users = [];
    }

    async loadUsers() {
        const data = await fetchUsers();

        if (!data) return;

        this.users = data.map(formatUser);
    }

    getUserById(id) {
        return this.users.find(u => u.id === id); // strict equality
    }

    addUser(user) {
        this.users.push(user);
    }

    removeUser(id) {
        this.users = this.users.filter(u => u.id !== id);
    }
}

// Function with nested complexity
function processUsers(users) {
    let result = [];

    for (let i = 0; i < users.length; i++) {
        const user = users[i];

        if (user) {
            if (user.email) {
                if (user.email.includes("@")) {
                    result.push(user);
                } else {
                    console.log("Invalid email");
                }
            }
        }
    }

    return result;
}

// Duplicate function (intentional for validator)
function processUsersDuplicate(users) {
    let result = [];

    for (let i = 0; i < users.length; i++) {
        const user = users[i];

        if (user && user.email && user.email.includes("@")) {
            result.push(user);
        }
    }

    return result;
}

// Main execution
async function main() {
    const service = new UserService();

    await service.loadUsers();

    const activeUsers = filterActiveUsers(service.users);

    const processed = processUsers(activeUsers);

    console.log("Processed Users:", processed.length);

    // Intentional bug: undefined variable
    console.log(totalUsers);

    // Intentional memory growth
    for (let i = 0; i < 1000; i++) {
        globalCounter++;
    }
}

// Run
main();

module.exports = {
    UserService,
    fetchUsers,
    processUsers,
};