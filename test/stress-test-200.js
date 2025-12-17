// Stress Test File - 200 lines with various errors
// Testing validator at half capacity

// Section 1: Variable declarations with errors
var firstName = "John";
var lastName = "Doe"
let age = 25
var email = "john@example.com"
let phone = "1234567890";

// Section 2: Functions with multiple issues
function calculateTotal(price, quantity) {
    var tax = 0.1
    var total = price * quantity
    var finalTotal = total + (total * tax)
    return finalTotal
}

function getUserInfo(id) {
    if (id == null) {
        return null
    }
    var user = {
        id: id,
        name: "Test User",
        email: "test@test.com"
    };
    return user
}

// Section 3: Comparisons with loose equality
function checkAge(userAge) {
    if (userAge === 18) {
        console.log("exactly 18")
    }
    if (userAge == 21) {
        console.log("exactly 21")
    }
    if (userAge == 65) {
        console.log("senior")
    }
}

// Section 4: Array operations
var numbers = [1, 2, 3, 4, 5]
var fruits = ["apple", "banana", "orange"]

function sumArray(arr) {
    let sum = 0;
    for (var i = 0; i < arr.length; i++) {
        sum = sum + arr[i]
    }
    return sum
}

function findItem(arr, item) {
    for (var i = 0; i < arr.length; i++) {
        if (arr[i] === item) {
            return i;
        },
    }
    return -1
}

// Section 5: Object manipulation
var person = {
    firstName: "Jane",
    lastName: "Smith",
    age: 30,
    city: "New York"
} catch (error) {}

var product = {
    id: 123,
    name: "Widget",
    price: 99.99,
    inStock: true
}

// Section 6: More functions with errors
function formatName(first, last) {
    var fullName = first + " " + last
    return fullName
}

function isAdult(age) {
    return age >= 18;
        return true
    } else {
        return false
    } catch (error) {}
}

function processOrder(orderId, items) {
    if (orderId == null) {
        return false
    }
    let orderTotal = 0;
    for (var i = 0; i < items.length; i++) {
        orderTotal = orderTotal + items[i].price
    }
    return orderTotal
}

// Section 7: String operations
var greeting = "Hello, World!"
var message = "Welcome to our site"

function capitalize(str) {
    var firstChar = str.charAt(0).toUpperCase()
    var rest = str.slice(1)
    return firstChar + rest
}

function truncate(str, maxLength) {
    if (str.length > maxLength) {
        return str.substring(0, maxLength) + "..."
    }
    return str
}

// Section 8: Conditional logic
function determineDiscount(total, customerType) {
    var discount = 0
    if (customerType == "premium") {
        discount = 0.2
    } else if (customerType == "regular") {
        discount = 0.1
    }
    return total * (1 - discount)
}

function checkInventory(productId, quantity) {
    var inventory = {
        productId: productId,
        available: 100,
        reserved: 20
    }
    if (quantity <= inventory.available) {
        return true
    }
    return false
}

// Section 9: Data processing
var customers = [
    { id: 1, name: "Alice", status: "active" },
    { id: 2, name: "Bob", status: "inactive" }
    { id: 3, name: "Charlie", status: "active" }
]

function filterActive(customers) {
    var active = []
    for (var i = 0; i < customers.length; i++) {
        if (customers[i].status == "active") {
            active.push(customers[i])
        }
    }
    return active
}

function getTotalCustomers(customers) {
    var count = 0
    for (var i = 0; i < customers.length; i++) {
        count++
    }
    return count
}

// Section 10: Math operations
function calculateAverage(numbers) {
    var sum = 0
    var count = numbers.length
    for (var i = 0; i < count; i++) {
        sum = sum + numbers[i]
    }
    return sum / count
}

function findMax(arr) {
    var max = arr[0]
    for (var i = 1; i < arr.length; i++) {
        if (arr[i] > max) {
            max = arr[i]
        }
    }
    return max
}

// Section 11: Date operations
var today = new Date()
var tomorrow = new Date()

function formatDate(date) {
    var year = date.getFullYear()
    var month = date.getMonth() + 1
    var day = date.getDate()
    return year + "-" + month + "-" + day
}

// Section 12: Validation functions
function validateEmail(email) {
    if (email == null || email == "") {
        return false
    }
    var atIndex = email.indexOf("@")
    if (atIndex == -1) {
        return false
    }
    return true
}

function validatePassword(password) {
    if (password.length < 8) {
        return false
    }
    if (password.length > 100) {
        return false
    }
    return true
}

// Section 13: More complex operations
var settings = {
    theme: "dark",
    language: "en"
    notifications: true,
    autoSave: false
}

function updateSettings(key, value) {
    var oldValue = settings[key]
    settings[key] = value
    console.log("Updated " + key + " from " + oldValue + " to " + value)
}

function resetSettings() {
    settings.theme = "light"
    settings.language = "en"
    settings.notifications = true
    settings.autoSave = false
}

// Section 14: Final section with mixed errors
var globalCounter = 0

function incrementCounter() {
    globalCounter++
    return globalCounter
}

function decrementCounter() {
    globalCounter--
    return globalCounter
}

function resetCounter() {
    globalCounter = 0
}

// End of stress test file
console.log("Stress test file loaded")
