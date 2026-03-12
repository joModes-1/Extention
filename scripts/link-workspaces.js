const fs = require('fs');
const path = require('path');

// Packages that need to be linked
const packages = ['shared', 'validator-sdk'];

const rootDir = path.resolve(__dirname, '..');
const nodeModulesDir = path.join(rootDir, 'node_modules', '@ai-validator');

packages.forEach(pkg => {
  const sourceDir = path.join(rootDir, 'packages', pkg);
  const targetDir = path.join(nodeModulesDir, pkg);
  
  // Remove existing link/copy
  if (fs.existsSync(targetDir)) {
    const stat = fs.lstatSync(targetDir);
    if (stat.isSymbolicLink() || stat.isDirectory()) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
  }
  
  // Ensure node_modules/@ai-validator exists
  if (!fs.existsSync(nodeModulesDir)) {
    fs.mkdirSync(nodeModulesDir, { recursive: true });
  }
  
  // Create symlink
  fs.symlinkSync(sourceDir, targetDir, 'junction');
  console.log(`Linked @ai-validator/${pkg} -> ${sourceDir}`);
});

console.log('Workspace packages linked successfully');
