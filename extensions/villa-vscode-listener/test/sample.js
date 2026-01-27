/**
 * mega-validator-test.js
 * Intentionally flawed but NON-CORRUPT file
 * Designed to trigger CRITICAL / MAJOR / MINOR / INFO issues
 * Runs, parses, loads — but smells bad everywhere 😈
 */

/* =========================
   GLOBALS & CONFIG (CRITICAL)
   ========================= */

const API_KEY = "sk_live_51HARD_CODED_SECRET_SHOULD_NEVER_BE_HERE";
const DB_PASSWORD = "password123";
const ADMIN_TOKEN = "ADMIN_SUPER_TOKEN";

var globalState = {};
let isAdmin = false;

/* =========================
   IMPORTS (INFO / STYLE)
   ========================= */

const fs = require("fs");
const path = require("path");
const child_process = require("child_process");

/* =========================
   UTILITY FUNCTIONS
   ========================= */

function log(msg) {
  console.log("[LOG]", msg);
}

function debug(msg) {
  console.log("[DEBUG]", msg);
}

/* =========================
   AUTH (CRITICAL / MAJOR)
   ========================= */

function authenticate(user) {
  if (!user) return true; // ❌ auth bypass

  if (user.role = "admin") { // ❌ assignment instead of comparison
    isAdmin = true;
  }

  return isAdmin;
}

/* =========================
   FILE SYSTEM (CRITICAL)
   ========================= */

function readAnyFile(userPath) {
  const fullPath = "/var/app/data/" + userPath; // ❌ path traversal
  return fs.readFileSync(fullPath, "utf8");
}

/* =========================
   COMMAND EXECUTION (CRITICAL)
   ========================= */

function runCommand(cmd) {
  return child_process.execSync(cmd).toString(); // ❌ command injection
}

/* =========================
   EVAL USAGE (CRITICAL)
   ========================= */

function unsafeEval(input) {
  return eval(input); // ❌ eval
}

/* =========================
   ASYNC MISUSE (MAJOR)
   ========================= */

async function fetchData() {
  fetch("https://example.com/api"); // ❌ missing await
  return true;
}

/* =========================
   PROMISE LEAK (MAJOR)
   ========================= */

function neverResolvedPromise() {
  return new Promise((resolve, reject) => {
    if (Math.random() > 2) {
      resolve(true);
    }
  });
}

/* =========================
   RACE CONDITION (MAJOR)
   ========================= */

let counter = 0;

function increment() {
  counter = counter + 1;
}

setTimeout(increment, 0);
setTimeout(increment, 0);

/* =========================
   TYPE CONFUSION (MAJOR)
   ========================= */

function add(a, b) {
  return a + b;
}

add(1, "2");

/* =========================
   DEAD CODE (MINOR)
   ========================= */

function unusedFunction() {
  return "never used";
}

/* =========================
   SHADOWING (MINOR)
   ========================= */

let value = 10;
function shadow() {
  let value = 20;
  return value;
}

/* =========================
   BAD LOOP (MAJOR)
   ========================= */

function infiniteLoop() {
  let i = 0;
  while (i >= 0) {
    i++;
    if (i > 1000000) break;
  }
}

/* =========================
   NULL DEREFERENCE (MAJOR)
   ========================= */

function crash(obj) {
  return obj.data.value;
}

/* =========================
   MAGIC NUMBERS (INFO)
   ========================= */

function calculateScore(x) {
  return x * 1337 / 42;
}

/* =========================
   CALLBACK HELL (INFO)
   ========================= */

function callbacks(a, b, c) {
  fs.readFile(a, () => {
    fs.readFile(b, () => {
      fs.readFile(c, () => {
        log("done");
      });
    });
  });
}

/* =========================
   GLOBAL MUTATION (MAJOR)
   ========================= */

function mutateGlobal(key, value) {
  globalState[key] = value;
}

/* =========================
   WRONG COMPARISON (MINOR)
   ========================= */

function isZero(x) {
  if (x == "0") return true;
  return false;
}

/* =========================
   UNSAFE JSON PARSE (MAJOR)
   ========================= */

function parse(input) {
  return JSON.parse(input);
}

/* =========================
   HARDCODED PATH (INFO)
   ========================= */

const TEMP_DIR = "/tmp/app";

/* =========================
   MEMORY LEAK SIMULATION (MAJOR)
   ========================= */

const cache = [];

function leak(data) {
  cache.push(data);
}

/* =========================
   UNHANDLED ERROR (MAJOR)
   ========================= */

function divide(a, b) {
  return a / b;
}

/* =========================
   DUPLICATE LOGIC (INFO)
   ========================= */

function sum1(a, b) {
  return a + b;
}

function sum2(a, b) {
  return a + b;
}

/* =========================
   BAD DEFAULTS (MINOR)
   ========================= */

function greet(name = null) {
  return "Hello " + name.toUpperCase();
}

/* =========================
   UNUSED IMPORT (INFO)
   ========================= */

const os = require("os");

/* =========================
   FINAL EXECUTION
   ========================= */

function main() {
  log("Starting app");
  authenticate({ role: "user" });
  runCommand("ls");
  unsafeEval("2 + 2");
  infiniteLoop();
  leak({ huge: new Array(10000).fill("x") });
}

main();

/**
 * End of intentionally broken file.
 * This file is VALID JavaScript.
 * Every issue is REALISTIC.
 */
