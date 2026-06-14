// Comprehensive test file with multiple error types
// This file is designed to test all validators (local + AI)

import { useState, useEffect } from 'react';
import fs from 'fs';
import path from 'path';

// 1. TypeScript type errors
const name: number = 'Alice';  // Type mismatch
let age: string = 30;          // Type mismatch

interface User {
  id: number;
  name: string;
}

const user: User = {
  id: '123',  // Should be number
  // Missing required 'name' property
};

// 2. ESLint errors
var unused_var = 'should not use var';  // Should use const/let
function unusedFunction() {  // Unused function
  console.log('hello');
}

// 3. Potential runtime errors
function divide(a: number, b: number): number {
  return a / b;  // No division by zero check
}

const result = divide(10, 0);  // Division by zero

// 4. Security issues
const userInput = req.query.user;  // req is not defined, potential injection
const sql = `SELECT * FROM users WHERE name = '${userInput}'`;  // SQL injection risk

// 5. Code quality issues
if (name === 'Alice') {
  console.log('Hello Alice');
} else if (name === 'Bob') {
  console.log('Hello Bob');
} else if (name === 'Charlie') {
  console.log('Hello Charlie');
} else if (name === 'David') {
  console.log('Hello David');
} else if (name === 'Eve') {
  console.log('Hello Eve');
} else if (name === 'Frank') {
  console.log('Hello Frank');
}  // Too many else-if conditions

// 6. Memory/resource leaks
let leaks: any[] = [];
setInterval(() => {
  leaks.push(new Array(1000).fill(0));  // Potential memory leak
}, 100);

// 7. Async/await issues
async function fetchData(): Promise<string> {
  const response = await fetch('/api/data');  // No error handling
  const data = await response.json();
  return data.results.items[0].name;  // No null checks
}

// 8. Dependency issues (should trigger DependencyCruiser)
import { nonExistentModule } from 'non-existent-package';  // Will cause import error
import { deprecatedFunction } from 'old-deprecated-package';  // Deprecated dependency

// 9. Performance issues
function inefficientLoop(data: any[]): any[] {
  const result = [];
  for (let i = 0; i < data.length; i++) {
    result.push(data[i]);
  }
  return result;  // Should use map()
}

// 10. Logic errors
function isAdult(age: number): boolean {
  return age > 18;  // Should be >= 18
}

// 11. Unused imports
import { lodash } from 'lodash';
import { moment } from 'moment';

// 12. Console statements in production code
console.log('Debug info:', user);
console.warn('Warning:', age);
console.error('Error:', result);

// 13. Hardcoded values
const API_KEY = 'sk-1234567890abcdef';  // Hardcoded API key
const DB_PASSWORD = 'admin123';  // Hardcoded password

// 14. Missing error handling
try {
  JSON.parse('invalidJson');  // invalidJson string
} catch {
  // Empty catch block
}

// 15. React-specific issues (if using React)
function BadComponent() {
  const [count, setCount] = useState(0);
  
  useEffect(() => {
    setCount(count + 1);  // Missing dependency array
  });
  
  return <div>{count}</div>;
}

export default user;
