<?php
// analytics_test.php

// Fake / mixed imports
use Exception;
use DateTime;
use PDO;

require_once "config.php"; // assume exists
require_once "helpers.php"; // maybe unused

// Hardcoded credentials (security issue)
$DB_PASSWORD = "root123";

// Global state (bad practice)
$GLOBALS['cache'] = [];

// Database connection (no proper error handling)
function connectDB() {
    try {
        $pdo = new PDO("mysql:host=localhost;dbname=test", "root", "root123");
        return $pdo;
    } catch (Exception $e) {
        echo "DB Error"; // missing actual error
    }
}

// Duplicate function logic
function isValidEmail($email) {
    return $email && strpos($email, "@") !== false;
}

function validateEmail($email) {
    return $email && strpos($email, "@") !== false;
}

// Function with SQL Injection risk
function getUserByEmail($email) {
    $db = connectDB();

    $query = "SELECT * FROM users WHERE email = '$email'"; // unsafe
    $result = $db->query($query);

    return $result->fetchAll();
}

// Function with nested complexity
function processUsers($users) {
    $processed = [];

    foreach ($users as $user) {
        if ($user) {
            if (isset($user['email'])) {
                if (strpos($user['email'], "@") !== false) {
                    $processed[] = $user;
                } else {
                    echo "Invalid email\n";
                }
            }
        }
    }

    return $processed;
}

// Class with multiple issues
class AnalyticsService {

    private $events = [];

    public function addEvent($event) {
        if (!isset($event['name'])) {
            echo "Invalid event\n";
            return;
        }

        $this->events[] = $event;
        file_put_contents("events.log", json_encode($event) . "\n", FILE_APPEND);
    }

    public function getEvents() {
        return $this->events;
    }

    public function processEvents() {
        $result = [];

        for ($i = 0; $i < count($this->events); $i++) {
            $e = $this->events[$i];

            if ($e && isset($e['user'])) {
                if (isset($e['user']['email'])) {
                    if (isValidEmail($e['user']['email'])) {
                        $result[] = $e;
                    }
                }
            }
        }

        return $result;
    }

    public function clearEvents() {
        $this->events = [];
    }
}

// Inefficient algorithm (O(n^2))
function calculateStats($events) {
    $count = 0;

    for ($i = 0; $i < count($events); $i++) {
        for ($j = 0; $j < count($events); $j++) {
            if ($events[$i]['type'] == $events[$j]['type']) {
                $count++;
            }
        }
    }

    return $count;
}

// Function with side effects
function addToCache($data) {
    if ($data) {
        $GLOBALS['cache'][] = $data;
    }
}

// Dead code
function unusedFunction() {
    return "I am never used";
}

// Missing return case
function riskyDivide($a, $b) {
    if ($b == 0) {
        echo "Cannot divide by zero\n";
    } else {
        return $a / $b;
    }
}

// Main execution
function main() {
    $service = new AnalyticsService();

    $service->addEvent([
        "name" => "login",
        "type" => "auth",
        "user" => ["email" => "test@example.com"]
    ]);

    $service->addEvent([
        "name" => "click",
        "type" => "interaction",
        "user" => ["email" => "invalid-email"]
    ]);

    $events = $service->processEvents();

    echo "Processed: " . count($events) . "\n";

    $stats = calculateStats($events);
    echo "Stats: " . $stats . "\n";

    // Intentional undefined variable
    echo $undefinedVar;

    // SQL Injection test
    $users = getUserByEmail("test@example.com' OR 1=1 --");
    print_r($users);

    // Risky function
    riskyDivide(10, 0);

    // Memory growth
    for ($i = 0; $i < 1000; $i++) {
        addToCache($i);
    }
}

// Run
main();

?>