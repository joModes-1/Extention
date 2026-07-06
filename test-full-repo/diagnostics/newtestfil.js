const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const os = require('os');
const osUtils = require('os-utils');
const disk = require('node-disk-info');
const { exec } = require('child_process');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 4000;

/**
 * @section SYSTEM_LOGIC
 * Functions to pull raw hardware data
 */

// 1. CPU & Memory Metrics
const getSystemMetrics = () => {
    return new Promise((resolve) => {
        osUtils.cpuUsage((v) => {
            const metrics = {
                cpuUsage: (v * 100).toFixed(2),
                freeMem: (os.freemem() / 1024 / 1024 / 1024).toFixed(2),
                totalMem: (os.totalmem() / 1024 / 1024 / 1024).toFixed(2),
                uptime: os.uptime(),
                loadAvg: os.loadavg(),
                platform: os.platform(),
                arch: os.arch()
            };
            resolve(metrics);
        });
    });
};

// 2. Disk Space Metrics
const getDiskMetrics = async () => {
    try {
        const disks = await disk.getDiskInfo();
        return disks.map(d => ({
            drive: d.mounted,
            usedPercentage: d.capacity,
            available: (d.available / 1024 / 1024 / 1024).toFixed(2) + " GB"
        }));
    } catch (e) {
        return [{ error: "Could not read disk" }];
    }
};

// 3. Network Connections (via Shell)
const getNetworkConnections = () => {
    return new Promise((resolve) => {
        // Run a system command to count active TCP connections
        const cmd = os.platform() === 'win32' ? 'netstat -an | find /c "ESTABLISHED"' : 'netstat -an | grep ESTABLISHED | wc -l';
        exec(cmd, (err, stdout) => {
            resolve(stdout.trim() || "0");
        });
    });
};

/**
 * @section WEBSOCKET_BROADCAST
 * Pushes data to the frontend every 2 seconds
 */

const clients = new Set();

wss.on('connection', (ws) => {
    console.log('--- New Monitor Connected ---');
    clients.add(ws);

    ws.on('close', () => {
        clients.delete(ws);
        console.log('--- Monitor Disconnected ---');
    });
});

// The Heartbeat: Collects all data and broadcasts it
setInterval(async () => {
    if (clients.size === 0) return;

    const [sys, disks, net] = await Promise.all([
        getSystemMetrics(),
        getDiskMetrics(),
        getNetworkConnections()
    ]);

    const payload = JSON.stringify({
        timestamp: new Date().toLocaleTimeString(),
        system: sys,
        storage: disks,
        activeConnections: net,
        nodeVersion: process.version
    });

    clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
            client.send(payload);
        }
    });
}, 2000);

/**
 * @section FRONTEND_DASHBOARD
 * A single-file HTML/JS dashboard served as the "Visual Graph"
 */

app.get('/', (req, res) => {
    res.send(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <title>Villa Conductor | System Health</title>
        <script src="https://cdn.tailwindcss.com"></script>
        <style>
            .metric-card { background: #1a1a1a; border: 1px solid #333; padding: 20px; border-radius: 12px; }
            .bar-bg { background: #333; height: 10px; width: 100%; border-radius: 5px; overflow: hidden; }
            .bar-fill { background: #4f46e5; height: 100%; transition: width 0.5s ease; }
            body { background: #0a0a0a; color: #eee; font-family: sans-serif; }
        </style>
    </head>
    <body class="p-8">
        <header class="mb-8 border-b border-gray-800 pb-4">
            <h1 class="text-3xl font-bold text-indigo-500">Villa Conductor</h1>
            <p class="text-gray-400">Live Infrastructure Monitoring</p>
        </header>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
            <!-- CPU CARD -->
            <div class="metric-card">
                <h3 class="text-gray-500 uppercase text-xs font-bold mb-2">CPU Usage</h3>
                <div class="text-4xl font-mono" id="cpu-text">0.00%</div>
                <div class="bar-bg mt-4"><div id="cpu-bar" class="bar-fill" style="width: 0%"></div></div>
            </div>

            <!-- RAM CARD -->
            <div class="metric-card">
                <h3 class="text-gray-500 uppercase text-xs font-bold mb-2">RAM (Available)</h3>
                <div class="text-4xl font-mono" id="ram-text">0.00 GB</div>
                <div class="text-sm text-gray-400 mt-2">Total: <span id="ram-total"></span> GB</div>
            </div>

            <!-- NETWORK CARD -->
            <div class="metric-card">
                <h3 class="text-gray-500 uppercase text-xs font-bold mb-2">Active TCP Conns</h3>
                <div class="text-4xl font-mono text-green-500" id="net-text">0</div>
                <div class="text-sm text-gray-400 mt-2">Server Platform: <span id="platform"></span></div>
            </div>
        </div>

        <div class="mt-8 metric-card">
            <h3 class="text-gray-500 uppercase text-xs font-bold mb-4">Storage Drives</h3>
            <div id="disk-list" class="space-y-4"></div>
        </div>

        <div class="mt-8 text-xs text-gray-600 font-mono">
            Last Update: <span id="time">--:--:--</span> | Status: <span id="status" class="text-yellow-500 font-bold">CONNECTING</span>
        </div>

        <script>
            const ws = new WebSocket('ws://' + window.location.host);
            
            ws.onopen = () => document.getElementById('status').innerText = 'LIVE';
            ws.onclose = () => document.getElementById('status').innerText = 'OFFLINE';

            ws.onmessage = (event) => {
                const data = JSON.parse(event.data);
                
                // Update CPU
                document.getElementById('cpu-text').innerText = data.system.cpuUsage + '%';
                document.getElementById('cpu-bar').style.width = data.system.cpuUsage + '%';

                // Update RAM
                document.getElementById('ram-text').innerText = data.system.freeMem + ' GB';
                document.getElementById('ram-total').innerText = data.system.totalMem;

                // Update Network
                document.getElementById('net-text').innerText = data.activeConnections;
                document.getElementById('platform').innerText = data.system.platform + ' (' + data.system.arch + ')';

                // Update Time
                document.getElementById('time').innerText = data.timestamp;

                // Update Disks
                const diskHtml = data.storage.map(d => \`
                    <div>
                        <div class="flex justify-between text-sm mb-1">
                            <span>Mount: \${d.drive}</span>
                            <span>\${d.available} Free</span>
                        </div>
                        <div class="bar-bg"><div class="bar-fill bg-green-600" style="width: \${d.usedPercentage}"></div></div>
                    </div>
                \`).join('');
                document.getElementById('disk-list').innerHTML = diskHtml;
            };
        </script>
    </body>
    </html>
    `);
});

/**
 * @section SERVER_INIT
 */

server.listen(PORT, () => {
    console.log(\`
    -------------------------------------------
    MONITOR CONDUCTOR ACTIVE
    -------------------------------------------
    Access Dashboard: http://localhost:\${PORT}
    Stats Interval: 2000ms
    -------------------------------------------
    \`);
});