/**
 * Graph Visualizer - Creates interactive visualization of workspace graph
 * Run with: node visualize-graph.js
 * 
 * Generates: workspace-graph-visualization.html
 * Open the HTML file in browser to see interactive graph
 */

const fs = require('fs/promises');
const path = require('path');
const ts = require('typescript');

class GraphBuilder {
  constructor() {
    this.nodes = [];
    this.edges = [];
    this.files = new Set();
  }

  async buildFromFile(filePath, content) {
    const sourceFile = ts.createSourceFile(
      filePath,
      content,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS
    );

    const relativePath = path.basename(filePath);
    this.files.add(relativePath);

    // File node
    const fileId = `file:${relativePath}`;
    this.nodes.push({
      id: fileId,
      type: 'file',
      label: relativePath,
      color: '#4A90D9',
      size: 30
    });

    // Extract functions
    const visit = (node) => {
      if (ts.isFunctionDeclaration(node) && node.name) {
        const name = node.name.text;
        const fnId = `fn:${relativePath}:${name}`;
        const isExported = !!(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export);
        
        this.nodes.push({
          id: fnId,
          type: 'function',
          label: name,
          color: isExported ? '#F5A623' : '#7ED321',
          size: 20,
          file: relativePath,
          exported: isExported
        });

        this.edges.push({
          from: fileId,
          to: fnId,
          type: 'contains'
        });

        // Extract calls inside function
        this.extractCalls(node, fnId, relativePath, sourceFile);
      }

      if (ts.isImportDeclaration(node)) {
        const moduleNode = node.moduleSpecifier;
        if (ts.isStringLiteral(moduleNode)) {
          const importPath = moduleNode.text;
          if (importPath.startsWith('.')) {
            // Local import
            this.edges.push({
              from: fileId,
              to: `file:${importPath}`,
              type: 'imports',
              label: importPath
            });
          }
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
  }

  extractCalls(node, fnId, filePath, sourceFile) {
    const visit = (n) => {
      if (ts.isCallExpression(n)) {
        let callee = null;
        if (ts.isIdentifier(n.expression)) {
          callee = n.expression.text;
        } else if (ts.isPropertyAccessExpression(n.expression)) {
          callee = n.expression.name.text;
        }

        if (callee) {
          this.edges.push({
            from: fnId,
            to: `fn:${filePath}:${callee}`,
            type: 'calls',
            dashed: true
          });
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
  }
}

async function findTypeScriptFiles(dir) {
  const files = [];
  async function scan(currentDir) {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== 'dist') {
        await scan(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.ts')) {
        files.push(fullPath);
      }
    }
  }
  await scan(dir);
  return files;
}

function generateHTML(nodes, edges) {
  const nodesJson = JSON.stringify(nodes);
  const edgesJson = JSON.stringify(edges);

  return `<!DOCTYPE html>
<html>
<head>
  <title>Workspace Graph Visualization</title>
  <script src="https://d3js.org/d3.v7.min.js"></script>
  <style>
    body { margin: 0; font-family: Arial, sans-serif; background: #1a1a2e; }
    #graph { width: 100vw; height: 100vh; }
    .node { cursor: pointer; }
    .node circle { stroke: #fff; stroke-width: 2px; }
    .node text { fill: #fff; font-size: 12px; pointer-events: none; }
    .link { stroke: #999; stroke-opacity: 0.6; }
    .link.calls { stroke: #F5A623; stroke-dasharray: 5,5; }
    .link.imports { stroke: #D0021B; stroke-width: 2px; }
    #legend {
      position: fixed; top: 20px; right: 20px;
      background: rgba(255,255,255,0.1);
      padding: 15px; border-radius: 8px;
      color: #fff;
    }
    .legend-item { display: flex; align-items: center; margin: 5px 0; }
    .legend-color { width: 20px; height: 20px; border-radius: 50%; margin-right: 10px; }
    #stats {
      position: fixed; bottom: 20px; left: 20px;
      background: rgba(255,255,255,0.1);
      padding: 15px; border-radius: 8px;
      color: #fff;
    }
  </style>
</head>
<body>
  <svg id="graph"></svg>
  
  <div id="legend">
    <h3>Graph Legend</h3>
    <div class="legend-item">
      <div class="legend-color" style="background:#4A90D9"></div>
      <span>File</span>
    </div>
    <div class="legend-item">
      <div class="legend-color" style="background:#7ED321"></div>
      <span>Function (internal)</span>
    </div>
    <div class="legend-item">
      <div class="legend-color" style="background:#F5A623"></div>
      <span>Function (exported)</span>
    </div>
    <div class="legend-item">
      <div style="width:30px;height:2px;background:#999;margin-right:10px"></div>
      <span>Contains</span>
    </div>
    <div class="legend-item">
      <div style="width:30px;height:2px;background:#F5A623;margin-right:10px;border-top:2px dashed #F5A623"></div>
      <span>Calls</span>
    </div>
    <div class="legend-item">
      <div style="width:30px;height:3px;background:#D0021B;margin-right:10px"></div>
      <span>Imports</span>
    </div>
  </div>

  <div id="stats">
    <h3>Graph Statistics</h3>
    <p>Total Files: ${nodes.filter(n => n.type === 'file').length}</p>
    <p>Total Functions: ${nodes.filter(n => n.type === 'function').length}</p>
    <p>Total Nodes: ${nodes.length}</p>
    <p>Total Edges: ${edges.length}</p>
  </div>

  <script>
    const nodes = ${nodesJson};
    const edges = ${edgesJson};

    const width = window.innerWidth;
    const height = window.innerHeight;

    const svg = d3.select("#graph")
      .attr("width", width)
      .attr("height", height);

    // Add zoom behavior
    const g = svg.append("g");
    svg.call(d3.zoom()
      .extent([[0, 0], [width, height]])
      .scaleExtent([0.1, 4])
      .on("zoom", (event) => g.attr("transform", event.transform)));

    const simulation = d3.forceSimulation(nodes)
      .force("link", d3.forceLink(edges).id(d => d.id).distance(100))
      .force("charge", d3.forceManyBody().strength(-300))
      .force("center", d3.forceCenter(width / 2, height / 2))
      .force("collision", d3.forceCollide().radius(d => d.size + 10));

    // Draw edges
    const link = g.append("g")
      .selectAll("line")
      .data(edges)
      .enter().append("line")
      .attr("class", d => "link " + d.type)
      .attr("stroke-width", d => d.type === 'imports' ? 3 : 2)
      .attr("stroke-dasharray", d => d.dashed ? "5,5" : null);

    // Draw nodes
    const node = g.append("g")
      .selectAll(".node")
      .data(nodes)
      .enter().append("g")
      .attr("class", "node")
      .call(d3.drag()
        .on("start", dragstarted)
        .on("drag", dragged)
        .on("end", dragended));

    node.append("circle")
      .attr("r", d => d.size)
      .attr("fill", d => d.color);

    node.append("text")
      .attr("dx", d => d.size + 5)
      .attr("dy", 4)
      .text(d => d.label);

    // Tooltip on hover
    node.append("title")
      .text(d => \`\${d.type}: \${d.label}\`);

    simulation.on("tick", () => {
      link
        .attr("x1", d => d.source.x)
        .attr("y1", d => d.source.y)
        .attr("x2", d => d.target.x)
        .attr("y2", d => d.target.y);

      node
        .attr("transform", d => \`translate(\${d.x},\${d.y})\`);
    });

    function dragstarted(event, d) {
      if (!event.active) simulation.alphaTarget(0.3).restart();
      d.fx = d.x;
      d.fy = d.y;
    }

    function dragged(event, d) {
      d.fx = event.x;
      d.fy = event.y;
    }

    function dragended(event, d) {
      if (!event.active) simulation.alphaTarget(0);
      d.fx = null;
      d.fy = null;
    }
  </script>
</body>
</html>`;
}

async function main() {
  const workspaceRoot = path.join(__dirname, 'apps', 'api');
  console.log('Building workspace graph for visualization...\n');

  const graphBuilder = new GraphBuilder();
  const tsFiles = await findTypeScriptFiles(workspaceRoot);

  console.log(`Found ${tsFiles.length} TypeScript files`);

  let processed = 0;
  for (const filePath of tsFiles) {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      await graphBuilder.buildFromFile(filePath, content);
      processed++;
      if (processed % 10 === 0) {
        console.log(`Processed ${processed}/${tsFiles.length} files...`);
      }
    } catch (err) {
      console.error(`Error: ${path.basename(filePath)}:`, err.message);
    }
  }

  console.log(`\n✅ Graph built: ${graphBuilder.nodes.length} nodes, ${graphBuilder.edges.length} edges`);

  // Generate HTML visualization
  const html = generateHTML(graphBuilder.nodes, graphBuilder.edges);
  const outputFile = 'workspace-graph-visualization.html';
  await fs.writeFile(outputFile, html);

  console.log(`\n📊 Visualization saved to: ${outputFile}`);
  console.log('Open this file in your browser to see the interactive graph!');
  console.log('\nFeatures:');
  console.log('  - Drag nodes to rearrange');
  console.log('  - Scroll to zoom');
  console.log('  - Click and drag background to pan');
  console.log('  - Hover over nodes for details');
}

main().catch(console.error);
