const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// Create temp directory named "extension" (required by VSIX format)
const tempDir = 'extension';
if (fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true });
}
fs.mkdirSync(tempDir);

// Copy files into extension folder
['dist', 'images', 'package.json', '.vscodeignore'].forEach(item => {
    if (fs.existsSync(item)) {
        const dest = path.join(tempDir, item);
        if (fs.statSync(item).isDirectory()) {
            fs.cpSync(item, dest, { recursive: true });
        } else {
            fs.copyFileSync(item, dest);
        }
    }
});

// Create zip with "extension" folder at root
const vsixName = 'villa-code-1.1.0.vsix';
if (fs.existsSync(vsixName)) {
    fs.unlinkSync(vsixName);
}

// Use PowerShell to create zip (extension folder becomes root in zip)
execSync(`powershell -Command "Compress-Archive -Path ${tempDir} -DestinationPath ${vsixName} -Force"`, { stdio: 'inherit' });

// Cleanup
fs.rmSync(tempDir, { recursive: true });

console.log('✅ Created:', vsixName);
