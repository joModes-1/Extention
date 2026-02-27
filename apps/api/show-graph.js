const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const REASONER_DIR = path.join(__dirname, 'src', 'reasoner');

// Parse TypeScript and extract nodes/edges
function parseFile(filePath, fileName) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const sourceFile = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true);

  const nodes = [];
  const edges = [];
  let idCounter = 0;

  function getLine(node) {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    return line + 1;
  }

  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name) {
      nodes.push({
        id: `func_${node.name.text}_${idCounter++}`,
        name: node.name.text,
        kind: 'function',
        line: getLine(node)
      });
    }

    if (ts.isClassDeclaration(node) && node.name) {
      const classId = `class_${node.name.text}_${idCounter++}`;
      nodes.push({
        id: classId,
        name: node.name.text,
        kind: 'class',
        line: getLine(node)
      });

      node.members.forEach((member, idx) => {
        if (ts.isMethodDeclaration(member) && member.name) {
          const methodName = member.name.getText(sourceFile);
          const methodId = `${classId}_method_${methodName}_${idx}`;
          nodes.push({
            id: methodId,
            name: methodName,
            kind: 'method',
            parentClass: node.name.text,
            line: getLine(member)
          });
          edges.push({ from: classId, to: methodId, kind: 'contains' });
        }
      });
    }

    if (ts.isInterfaceDeclaration(node) && node.name) {
      nodes.push({
        id: `interface_${node.name.text}_${idCounter++}`,
        name: node.name.text,
        kind: 'interface',
        line: getLine(node)
      });
    }

    if (ts.isImportDeclaration(node) && node.moduleSpecifier) {
      const importPath = node.moduleSpecifier.getText(sourceFile).replace(/['"]/g, '');
      const importNames = [];
      if (node.importClause?.name) importNames.push(node.importClause.name.text);
      if (node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) {
        node.importClause.namedBindings.elements.forEach(el => importNames.push(el.name.text));
      }
      edges.push({ from: fileName, to: importPath, kind: 'import', importedNames: importNames, line: getLine(node) });
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return { content, nodes, edges, lineCount: content.split('\n').length };
}

console.log('\n🔍 REASONER FOLDER - PROGRAM GRAPH ANALYSIS');
console.log('='.repeat(70));

const files = [
  { name: 'index.ts', path: path.join(REASONER_DIR, 'index.ts') },
  { name: 'aiReasoningService.ts', path: path.join(REASONER_DIR, 'aiReasoningService.ts') },
  { name: 'normalizationService.ts', path: path.join(REASONER_DIR, 'normalizationService.ts') }
];

let totalNodes = 0;
let totalEdges = 0;
let totalLines = 0;

files.forEach(file => {
  const result = parseFile(file.path, file.name);
  totalNodes += result.nodes.length;
  totalEdges += result.edges.length;
  totalLines += result.lineCount;

  console.log(`\n📄 ${file.name} (${result.lineCount} lines, ${result.nodes.length} nodes, ${result.edges.length} edges)`);

  // Group by type
  const byType = {};
  result.nodes.forEach(n => {
    byType[n.kind] = byType[n.kind] || [];
    byType[n.kind].push(n);
  });

  Object.entries(byType).forEach(([type, items]) => {
    console.log(`   ${type}s: ${items.length}`);
    items.slice(0, 5).forEach(n => {
      const parent = n.parentClass ? ` (in ${n.parentClass})` : '';
      console.log(`      • ${n.name}${parent} [line ${n.line}]`);
    });
    if (items.length > 5) console.log(`      ... and ${items.length - 5} more`);
  });

  // Show imports
  const imports = result.edges.filter(e => e.kind === 'import');
  if (imports.length > 0) {
    console.log(`   imports:`);
    imports.forEach(e => {
      const names = e.importedNames?.length > 0 ? ` → ${e.importedNames.join(', ')}` : '';
      console.log(`      📦 ${e.to}${names}`);
    });
  }
});

console.log('\n' + '='.repeat(70));
console.log(`📊 TOTAL: ${files.length} files, ${totalLines} lines, ${totalNodes} nodes, ${totalEdges} edges`);
console.log('='.repeat(70) + '\n');
