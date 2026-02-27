const { runValidators } = require('../dist/orchestrator/runner');

describe('Runner Layer 3 passes programGraph to AI validators', () => {
  test('AI validator receives context.programGraph (graph-first input)', async () => {
    let receivedContext;

    const localValidator = {
      priority: 1,
      manifest: {
        id: 'local-test',
        name: 'LocalTest',
        version: '0.0.0',
        capabilities: { requiresNetwork: false }
      },
      validate: async () => ({
        issues: [
          {
            id: 'l1-issue-1',
            type: 'no-cond-assign',
            source: 'local-test',
            ruleId: 'no-cond-assign',
            message: 'Assignment in conditional',
            severity: 'major',
            range: { startLine: 4, startCol: 3, endLine: 4, endCol: 20 }
          }
        ],
        metadata: {}
      })
    };

    const aiValidator = {
      priority: 1,
      manifest: {
        id: 'ai-test',
        name: 'AITest',
        version: '0.0.0',
        capabilities: { requiresNetwork: true }
      },
      validate: async (_input, ctx) => {
        receivedContext = ctx;
        return { issues: [], metadata: {} };
      }
    };

    const input = {
      content: `
export async function entry(bus, memoryCache) {
  if (memoryCache) {
    memoryCache.set('k', 1);
  }
  bus.on('evt', () => 1);
  bus.emit('evt');
  return await helperAsync();
}

async function helperAsync() {
  return 1;
}
`,
      fileName: 'runnerSample.ts',
      language: 'typescript'
    };

    const context = {
      privacyMode: 'standard'
    };

    const results = await runValidators([localValidator, aiValidator], input, context, {
      layeredMode: true,
      userPlan: 'pro'
    });

    expect(Array.isArray(results)).toBe(true);
    expect(receivedContext).toBeTruthy();
    expect(receivedContext.programGraph).toBeTruthy();
    expect(receivedContext.programGraph.kind).toBe('program_graph');
    expect(Array.isArray(receivedContext.programGraph.nodes)).toBe(true);
    expect(Array.isArray(receivedContext.programGraph.edges)).toBe(true);

    expect(receivedContext.programGraphSummary).toBeTruthy();
    expect(receivedContext.programGraphSummary.kind).toBe('program_graph');
    expect(typeof receivedContext.programGraphSummary.nodeCount).toBe('number');
    expect(typeof receivedContext.programGraphSummary.edgeCount).toBe('number');

    expect(Array.isArray(receivedContext.programGraphSlices)).toBe(true);
    expect(receivedContext.programGraphSlices.length).toBeGreaterThanOrEqual(1);
    // First slice should be the issue-based slice
    expect(receivedContext.programGraphSlices[0].sliceId).toBeTruthy();
    expect(receivedContext.programGraphSlices[0].issueId).toBe('l1-issue-1');
    expect(receivedContext.programGraphSlices[0].issueType).toBeTruthy();
    expect(receivedContext.programGraphSlices[0].authoritativeRange).toBeTruthy();
    expect(receivedContext.programGraphSlices[0].authoritativeRange.startLine).toBe(4);

    if (process.env.DEBUG_PROGRAM_GRAPH) {
      console.log('[DEBUG_PROGRAM_GRAPH] runner programGraph summary', {
        nodes: receivedContext.programGraph.nodes.length,
        edges: receivedContext.programGraph.edges.length,
        entryPoints: receivedContext.programGraph.entryPoints?.length,
        slices: receivedContext.programGraphSlices.length
      });
    }
  });
});
