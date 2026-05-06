"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.NormalizationService = void 0;
const ts = __importStar(require("typescript"));
// A placeholder for the project graph. In a real implementation, this would be a more complex, persistent data structure.
const projectGraph = {};
class NormalizationService {
    constructor() { }
    buildProgramGraphSummary(programGraph) {
        const pg = programGraph ?? {};
        const edges = Array.isArray(pg.edges) ? pg.edges : [];
        const nodes = Array.isArray(pg.nodes) ? pg.nodes : [];
        // Get just the counts and basic info, not all the details
        const edgeKinds = [...new Set(edges.slice(0, 100).map((e) => e.kind).filter(Boolean))].sort();
        const cfgTypes = [...new Set(edges.slice(0, 100).filter((e) => e.kind === 'cfg').map((e) => e.cfgType).filter(Boolean))].sort();
        return {
            version: pg.version,
            kind: pg.kind,
            fileName: pg.fileName,
            language: pg.language,
            lineCount: pg.lineCount,
            nodeCount: Math.min(nodes.length, 100), // Cap the count
            edgeCount: Math.min(edges.length, 100), // Cap the count
            edgeKinds: edgeKinds.slice(0, 10), // Limit to 10 kinds
            cfgTypes: cfgTypes.slice(0, 10) // Limit to 10 types
        };
    }
    buildProgramGraphSlicesForIssues(programGraph, issues, options) {
        const pg = programGraph ?? {};
        const nodes = Array.isArray(pg.nodes) ? pg.nodes : [];
        const edges = Array.isArray(pg.edges) ? pg.edges : [];
        const opts = {
            maxSlices: 5, // Reduced from 25 - fewer slices
            maxHops: 1, // Reduced from 2 - less graph traversal
            maxNodes: 20, // Reduced from 80 - smaller slices
            maxEdges: 40, // Reduced from 160 - fewer edges
            ...(options ?? {})
        };
        const nodeIdSet = new Set(nodes.map((n) => n.id).filter(Boolean));
        const sortedEdges = edges.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
        const adj = new Map();
        const pushAdj = (id, e) => {
            const arr = adj.get(id);
            if (arr)
                arr.push(e);
            else
                adj.set(id, [e]);
        };
        for (const e of sortedEdges) {
            if (!e || typeof e.from !== 'string' || typeof e.to !== 'string')
                continue;
            if (!nodeIdSet.has(e.from) || !nodeIdSet.has(e.to))
                continue;
            pushAdj(e.from, e);
            pushAdj(e.to, e);
        }
        for (const [k, v] of adj.entries()) {
            v.sort((a, b) => String(a.id).localeCompare(String(b.id)));
            adj.set(k, v);
        }
        const normalizedIssues = (Array.isArray(issues) ? issues : [])
            .filter((issue) => issue?.range?.startLine || issue?.line) // Only issues with line numbers
            .slice(0, opts.maxSlices);
        const getIssueRange = (issue) => {
            const r = issue?.range ?? {};
            const startLine = Number(r.startLine ?? r.start?.line ?? 0) || 0;
            const endLine = Number(r.endLine ?? r.end?.line ?? startLine) || startLine;
            const startCol = Number(r.startColumn ?? r.startCol ?? r.start?.column ?? 0) || 0;
            const endCol = Number(r.endColumn ?? r.endCol ?? r.end?.column ?? startCol) || startCol;
            return { startLine, endLine, startCol, endCol };
        };
        const canonicalIssueId = (issue, ir) => {
            const existing = issue?.id;
            if (typeof existing === 'string' && existing.length > 0)
                return existing;
            const src = String(issue?.source ?? issue?.engine ?? 'issue');
            const rule = String(issue?.ruleId ?? issue?.type ?? 'unknown');
            return `issue:${src}:${rule}:${ir.startLine}:${ir.startCol}-${ir.endLine}:${ir.endCol}`;
        };
        const canonicalIssueType = (issue) => {
            return String(issue?.type ?? issue?.ruleId ?? 'unknown');
        };
        const canonicalSliceId = (issueId) => {
            return `slice:${issueId}`;
        };
        const nodeOverlaps = (n, ir) => {
            const nr = n?.range;
            if (!nr)
                return false;
            const nsl = Number(nr.startLine ?? 0) || 0;
            const nel = Number(nr.endLine ?? 0) || 0;
            if (!nsl || !nel)
                return false;
            return !(nel < ir.startLine || nsl > ir.endLine);
        };
        const pickNode = (n) => {
            const out = { id: n.id, kind: n.kind };
            if (n.name != null)
                out.name = n.name;
            if (n.fnId != null)
                out.fnId = n.fnId;
            if (n.isAsync != null)
                out.isAsync = n.isAsync;
            if (n.exported != null)
                out.exported = n.exported;
            if (n.syntaxKind != null)
                out.syntaxKind = n.syntaxKind;
            if (n.range != null)
                out.range = n.range;
            return out;
        };
        const pickEdge = (e, strict) => {
            const out = { id: e.id, kind: e.kind, from: e.from };
            if (e.to != null)
                out.to = e.to;
            if (e.cfgType != null)
                out.cfgType = e.cfgType;
            if (e.op != null)
                out.op = e.op;
            if (e.event != null)
                out.event = e.event;
            if (e.state != null)
                out.state = e.state;
            if (e.member != null)
                out.member = e.member;
            if (e.line != null)
                out.line = e.line;
            if (e.range != null)
                out.range = e.range;
            if (strict) {
                return out;
            }
            return out;
        };
        const allowedKinds = new Set([
            'cfg',
            'dfg',
            'defines',
            'uses',
            'call',
            'await',
            'event',
            'state_read',
            'state_write',
            'contains'
        ]);
        const buildSlice = (issue) => {
            const ir = getIssueRange(issue);
            const issueId = canonicalIssueId(issue, ir);
            const sliceId = canonicalSliceId(issueId);
            const issueType = canonicalIssueType(issue);
            const authoritativeRange = {
                startLine: ir.startLine || 1,
                startCol: ir.startCol || 1,
                endLine: ir.endLine || (ir.startLine || 1),
                endCol: ir.endCol || (ir.startCol || 1)
            };
            if (!ir.startLine) {
                return {
                    sliceId,
                    issueId,
                    issueType,
                    authoritativeRange,
                    issue: {
                        id: issueId,
                        source: issue?.source,
                        ruleId: issue?.ruleId,
                        message: issue?.message,
                        severity: issue?.severity,
                        range: issue?.range
                    },
                    context: {
                        enclosingFunction: null,
                        sliceNodeCount: 0,
                        sliceEdgeCount: 0
                    },
                    graph: {
                        nodes: [],
                        edges: []
                    },
                    programGraphSummary: this.buildProgramGraphSummary(pg)
                };
            }
            const anchors = nodes.filter((n) => nodeOverlaps(n, ir)).map((n) => n.id).filter(Boolean);
            anchors.sort();
            const fallbackRadius = 5;
            const fallbackAnchors = anchors.length > 0
                ? anchors
                : nodes
                    .filter((n) => n?.range?.startLine && Math.abs(Number(n.range.startLine) - ir.startLine) <= fallbackRadius)
                    .map((n) => n.id)
                    .filter(Boolean)
                    .sort();
            if (fallbackAnchors.length === 0) {
                return {
                    sliceId,
                    issueId,
                    issueType,
                    authoritativeRange,
                    issue: {
                        id: issueId,
                        source: issue?.source,
                        ruleId: issue?.ruleId,
                        message: issue?.message,
                        severity: issue?.severity,
                        range: issue?.range
                    },
                    context: {
                        enclosingFunction: null,
                        sliceNodeCount: 0,
                        sliceEdgeCount: 0
                    },
                    graph: {
                        nodes: [],
                        edges: []
                    },
                    programGraphSummary: this.buildProgramGraphSummary(pg)
                };
            }
            const selected = new Set();
            const dist = new Map();
            const queue = [];
            for (const a of fallbackAnchors) {
                if (selected.size >= opts.maxNodes)
                    break;
                if (!selected.has(a)) {
                    selected.add(a);
                    dist.set(a, 0);
                    queue.push(a);
                }
            }
            while (queue.length > 0 && selected.size < opts.maxNodes) {
                const cur = queue.shift();
                const d = dist.get(cur) ?? 0;
                if (d >= opts.maxHops)
                    continue;
                const es = adj.get(cur) ?? [];
                for (const e of es) {
                    const other = e.from === cur ? e.to : e.from;
                    if (typeof other !== 'string' || !nodeIdSet.has(other))
                        continue;
                    if (selected.has(other))
                        continue;
                    if (selected.size >= opts.maxNodes)
                        break;
                    selected.add(other);
                    dist.set(other, d + 1);
                    queue.push(other);
                }
            }
            const selectedArr = Array.from(selected).sort();
            const selectedSet = new Set(selectedArr);
            const sliceNodes = selectedArr
                .map(id => nodes.find((n) => n.id === id))
                .filter(Boolean)
                .map(pickNode);
            const strictKinds = new Set(['contains', 'cfg', 'dfg', 'defines', 'uses']);
            const looseTargetKinds = new Set(['call', 'await']);
            const sliceEdges = [];
            for (const e of sortedEdges) {
                if (!e || !allowedKinds.has(e.kind))
                    continue;
                if (typeof e.from !== 'string' || !selectedSet.has(e.from))
                    continue;
                if (strictKinds.has(e.kind)) {
                    if (typeof e.to !== 'string' || !selectedSet.has(e.to))
                        continue;
                    sliceEdges.push(pickEdge(e, true));
                    if (sliceEdges.length >= opts.maxEdges)
                        break;
                    continue;
                }
                if (looseTargetKinds.has(e.kind)) {
                    if (typeof e.to !== 'string' || e.to.length === 0)
                        continue;
                    sliceEdges.push(pickEdge(e, false));
                    if (sliceEdges.length >= opts.maxEdges)
                        break;
                    continue;
                }
                sliceEdges.push(pickEdge(e, false));
                if (sliceEdges.length >= opts.maxEdges)
                    break;
            }
            const enclosingFunction = sliceNodes.find((n) => n.kind === 'function' && nodeOverlaps(n, ir)) ?? null;
            // Create a minimal context, NOT the full program graph summary
            const minimalContext = {
                fileName: pg.fileName,
                lineCount: pg.lineCount,
                totalNodes: Math.min(nodes.length, 100),
                totalEdges: Math.min(edges.length, 100)
            };
            return {
                sliceId,
                issueId,
                issueType,
                authoritativeRange,
                issue: {
                    id: issueId,
                    source: issue?.source,
                    ruleId: issue?.ruleId,
                    message: issue?.message,
                    severity: issue?.severity,
                    range: issue?.range
                },
                context: {
                    enclosingFunction,
                    sliceNodeCount: sliceNodes.length,
                    sliceEdgeCount: sliceEdges.length,
                    fileContext: minimalContext // Minimal context instead of full summary
                },
                graph: {
                    nodes: sliceNodes,
                    edges: sliceEdges
                }
                // REMOVED: programGraphSummary - was causing massive duplication
            };
        };
        const slices = [];
        console.log(`[Graph Slicer] Building issue-based slices from ${normalizedIssues.length} issues`);
        for (const issue of normalizedIssues) {
            const slice = buildSlice(issue);
            if (slice) {
                slices.push(slice);
                const graph = slice.graph || {};
                const enclosingFn = slice.context?.enclosingFunction;
                console.log(`[Graph Slicer] Issue slice: ${slice.issueType} - ${(graph.nodes || []).length} nodes, ${(graph.edges || []).length} edges, function: ${enclosingFn?.name || 'N/A'}`);
            }
        }
        console.log(`[Graph Slicer] Created ${slices.length} issue-based slices`);
        return slices;
    }
    /**
     * Build line-range based slices to cover entire file from line 1 to last line.
     * This ensures the AI validators see ALL code, not just functions.
     * @param pg - The program graph
     * @param linesPerSlice - Number of lines per slice (default 30)
     * @returns Array of slices covering the entire file
     */
    buildLineRangeSlices(pg, linesPerSlice = 30) {
        if (!pg || typeof pg !== 'object')
            return [];
        const nodes = Array.isArray(pg.nodes) ? pg.nodes : [];
        const edges = Array.isArray(pg.edges) ? pg.edges : [];
        const lineCount = pg.lineCount || 1;
        const fileName = pg.fileName || 'file';
        console.log(`[Graph Slicer] Building line-range slices: ${lineCount} total lines, ${linesPerSlice} lines per slice`);
        const slices = [];
        let sliceIndex = 0;
        // Calculate number of slices needed
        const numSlices = Math.ceil(lineCount / linesPerSlice);
        const batchId = `${fileName}-${Date.now()}`;
        for (let i = 0; i < numSlices; i++) {
            const startLine = i * linesPerSlice + 1;
            const endLine = Math.min((i + 1) * linesPerSlice, lineCount);
            // Find all nodes within this line range
            const relevantNodes = nodes.filter((n) => {
                if (!n.range)
                    return false;
                // Include nodes that overlap with this slice's line range
                return (n.range.startLine >= startLine && n.range.startLine <= endLine) ||
                    (n.range.endLine >= startLine && n.range.endLine <= endLine) ||
                    (n.range.startLine <= startLine && n.range.endLine >= endLine);
            });
            // Find edges connecting these nodes
            const nodeIds = new Set(relevantNodes.map((n) => n.id));
            const relevantEdges = edges.filter((e) => {
                return nodeIds.has(e.from) || nodeIds.has(e.to);
            }).slice(0, 50); // Limit edges per slice
            // Create minimal context
            const minimalContext = {
                fileName: fileName,
                lineCount: lineCount,
                sliceStartLine: startLine,
                sliceEndLine: endLine,
                totalNodes: Math.min(nodes.length, 100),
                totalEdges: Math.min(edges.length, 100)
            };
            // Add batch labeling so AI knows this is part of a sequence
            const batchPosition = {
                batchId,
                position: i + 1,
                totalSlices: numSlices,
                isFirst: i === 0,
                isLast: i === numSlices - 1,
                fileStartLine: 1,
                fileEndLine: lineCount
            };
            const sliceId = `line-range:${startLine}-${endLine}:${sliceIndex++}`;
            slices.push({
                sliceId,
                issueId: `line-range-analysis:${startLine}-${endLine}`,
                issueType: 'line-range-analysis',
                authoritativeRange: { startLine, startCol: 1, endLine, endCol: 1 },
                issue: {
                    id: `line-range:${startLine}-${endLine}`,
                    source: 'graph-analysis',
                    ruleId: 'line-range-slice',
                    message: `Line range analysis: lines ${startLine}-${endLine}`,
                    severity: 'info',
                    range: { startLine, startCol: 1, endLine, endCol: 1 }
                },
                context: {
                    enclosingFunction: null,
                    sliceNodeCount: relevantNodes.length,
                    sliceEdgeCount: relevantEdges.length,
                    fileContext: minimalContext,
                    rangeMetadata: {
                        startLine,
                        endLine,
                        linesPerSlice
                    },
                    batchPosition // ← AI now knows: "slice 3 of 10, not first, not last"
                },
                graph: {
                    nodes: relevantNodes.map((n) => ({
                        id: n.id,
                        kind: n.kind,
                        range: n.range,
                        name: n.name,
                        fnId: n.fnId
                    })),
                    edges: relevantEdges.map((e) => ({
                        id: e.id,
                        kind: e.kind,
                        from: e.from,
                        to: e.to,
                        cfgType: e.cfgType
                    }))
                }
            });
            console.log(`[Graph Slicer] Line-range slice ${sliceIndex}: lines ${startLine}-${endLine} - ${relevantNodes.length} nodes, ${relevantEdges.length} edges`);
        }
        console.log(`[Graph Slicer] Created ${slices.length} line-range slices covering all ${lineCount} lines`);
        // Second pass: build cross-slice references for perfect tracking
        const nodeToSliceMap = new Map(); // nodeId -> sliceIndex
        const functionNodes = new Map(); // functionName -> info
        // Map which nodes belong to which slices
        slices.forEach((slice, idx) => {
            slice.graph?.nodes?.forEach((n) => {
                if (n.id)
                    nodeToSliceMap.set(n.id, idx);
                if (n.kind === 'function' && n.name) {
                    functionNodes.set(n.name, { name: n.name, sliceIndex: idx, nodeId: n.id });
                }
            });
        });
        // For each slice, find which functions it calls that are defined in other slices
        slices.forEach((slice, idx) => {
            const crossSliceRefs = [];
            const externalCalls = [];
            slice.graph?.edges?.forEach((e) => {
                if (e.kind === 'call' || e.kind === 'await') {
                    const targetNodeId = e.to;
                    const targetSliceIdx = nodeToSliceMap.get(targetNodeId);
                    if (targetSliceIdx !== undefined && targetSliceIdx !== idx) {
                        const targetSlice = slices[targetSliceIdx];
                        const targetFunction = targetSlice.graph?.nodes?.find((n) => n.id === targetNodeId);
                        if (targetFunction) {
                            crossSliceRefs.push({
                                targetSliceIndex: targetSliceIdx,
                                targetSliceId: targetSlice.sliceId,
                                targetFunction: targetFunction.name,
                                relation: e.kind,
                                targetLines: `${targetSlice.context?.rangeMetadata?.startLine}-${targetSlice.context?.rangeMetadata?.endLine}`
                            });
                        }
                    }
                    else if (targetSliceIdx === undefined) {
                        // External function not in any slice
                        const funcName = typeof e.to === 'string' ? e.to.split(':')[1] || e.to : 'unknown';
                        if (funcName && !externalCalls.includes(funcName)) {
                            externalCalls.push(funcName);
                        }
                    }
                }
            });
            // Add cross-slice refs to context
            slice.context.crossSliceRefs = crossSliceRefs.slice(0, 10); // Limit
            slice.context.externalCalls = externalCalls.slice(0, 10);
            slice.context.hasCrossSliceDeps = crossSliceRefs.length > 0;
        });
        return slices;
    }
    /**
     * Build semantic compressed slices with actual code snippets.
     * This replaces raw graph data with meaningful semantic summaries.
     */
    buildSemanticSlices(pg, maxSlices = 10) {
        try {
            if (!pg || typeof pg !== 'object')
                return [];
            const nodes = Array.isArray(pg.nodes) ? pg.nodes : [];
            const edges = Array.isArray(pg.edges) ? pg.edges : [];
            const sourceText = pg.sourceText || '';
            const lines = sourceText.split('\n');
            // Get all function nodes
            const functionNodes = nodes.filter((n) => n.kind === 'function');
            console.log(`[Semantic Slicer] Building compressed slices: ${functionNodes.length} functions, max ${maxSlices}`);
            // Sort: exported first, then by line number
            const sortedFunctions = functionNodes.sort((a, b) => {
                if (a.exported && !b.exported)
                    return -1;
                if (!a.exported && b.exported)
                    return 1;
                return (a.range?.startLine || 0) - (b.range?.startLine || 0);
            });
            const selectedFunctions = sortedFunctions.slice(0, maxSlices);
            const slices = [];
            for (const fn of selectedFunctions) {
                if (!fn || !fn.id || !fn.range)
                    continue;
                const startLine = fn.range.startLine;
                const endLine = fn.range.endLine;
                const lineCount = endLine - startLine + 1;
                // Skip trivial functions (< 3 lines, simple getters)
                if (lineCount < 3 && !fn.isAsync && !fn.exported) {
                    continue;
                }
                // Extract actual code snippet
                const codeLines = lines.slice(startLine - 1, endLine);
                const signature = codeLines[0]?.trim() || `${fn.name}()`;
                const body = codeLines.slice(1).join('\n').substring(0, 1500); // Cap body
                // Find edges for this function
                const fnEdges = edges.filter((e) => e.from === fn.id || e.to === fn.id);
                // Build semantic summary from edges (compressed, no raw IDs)
                const calls = [];
                const mutations = [];
                let hasAsync = false;
                let hasErrorHandling = false;
                let hasLoops = false;
                let hasConditionals = false;
                for (const edge of fnEdges) {
                    if (edge.kind === 'call') {
                        const callee = typeof edge.to === 'string' ? edge.to.split(':')[1] || edge.to : String(edge.to);
                        if (callee && !calls.includes(callee))
                            calls.push(callee);
                    }
                    if (edge.kind === 'await')
                        hasAsync = true;
                    if (edge.kind === 'state_write') {
                        const state = edge.state || edge.to;
                        if (state && !mutations.includes(state))
                            mutations.push(state);
                    }
                    if (edge.kind === 'cfg' && edge.cfgType === 'try')
                        hasErrorHandling = true;
                }
                // Check for control flow in code
                const bodyLower = body.toLowerCase();
                hasLoops = /\b(for|while|do\s*\()/.test(body);
                hasConditionals = /\b(if\s*\(|switch\s*\()/.test(body);
                // Calculate complexity
                let complexity = 'low';
                if (hasAsync && (calls.length > 3 || mutations.length > 0))
                    complexity = 'high';
                else if (calls.length > 2 || mutations.length > 0 || hasLoops)
                    complexity = 'medium';
                else if (lineCount > 20 || hasConditionals)
                    complexity = 'medium';
                // Skip if too simple and not exported
                if (complexity === 'low' && !fn.exported && calls.length === 0 && !hasAsync) {
                    continue;
                }
                slices.push({
                    function: fn.name,
                    signature: signature.substring(0, 200),
                    lines: `${startLine}-${endLine}`,
                    lineCount,
                    exported: fn.exported || false,
                    isAsync: fn.isAsync || false,
                    complexity,
                    semantics: {
                        calls: calls.slice(0, 8), // Limit
                        callCount: calls.length,
                        mutations: mutations.slice(0, 5),
                        hasAsync,
                        hasErrorHandling,
                        hasLoops,
                        hasConditionals
                    },
                    codeSnippet: body.substring(0, 1200), // Actual code, compressed
                    fileName: pg.fileName
                });
            }
            console.log(`[Semantic Slicer] Created ${slices.length} compressed slices (filtered ${functionNodes.length - slices.length} trivial functions)`);
            // Log token estimate
            const totalChars = JSON.stringify(slices).length;
            const estimatedTokens = Math.ceil(totalChars / 4);
            console.log(`[Semantic Slicer] Estimated tokens: ~${estimatedTokens} (${totalChars} chars)`);
            return slices;
        }
        catch (error) {
            console.error('[buildSemanticSlices] Error:', error);
            return [];
        }
    }
    async buildProgramGraphFromContent(content, fileName, language) {
        try {
            const text = String(content ?? '');
            const safeFileName = fileName ?? 'file';
            const safeLanguage = language ?? '';
            // Validate inputs
            if (text.length > 10_000_000) {
                throw new Error('File content too large (>10MB)');
            }
            if (!safeFileName || safeFileName.includes('..')) {
                throw new Error('Invalid file name');
            }
            const sourceFile = ts.createSourceFile(safeFileName, text, ts.ScriptTarget.Latest, true, this.inferScriptKind(safeFileName, safeLanguage));
            const nodes = [];
            const edges = [];
            const fileNodeId = this.makeStableId('file', safeFileName, 1, 1, 1, 1);
            nodes.push({
                id: fileNodeId,
                kind: 'file',
                fileName: safeFileName,
                language: safeLanguage,
                range: { startLine: 1, startCol: 1, endLine: this.lineCount(sourceFile), endCol: 1 }
            });
            const functionByName = new Map();
            const globalDecls = new Set();
            const exportedNames = this.extractExportedNamesFromAst(sourceFile);
            const addNode = (node) => {
                if (nodes.length >= 500)
                    return null; // Limit total nodes - return null when not added
                nodes.push(node);
                return node.id;
            };
            const addEdge = (edge) => {
                if (edges.length >= 1000)
                    return null; // Limit total edges - return null when not added
                edges.push(edge);
                return edge.id;
            };
            for (const stmt of sourceFile.statements) {
                if (ts.isVariableStatement(stmt)) {
                    for (const decl of stmt.declarationList.declarations) {
                        if (ts.isIdentifier(decl.name)) {
                            globalDecls.add(decl.name.text);
                        }
                    }
                }
                const fnInfo = this.extractTopLevelFunction(stmt, sourceFile);
                if (!fnInfo)
                    continue;
                const fnId = this.makeStableId('fn', fnInfo.name, fnInfo.range.startLine, fnInfo.range.startCol, fnInfo.range.endLine, fnInfo.range.endCol);
                const fnNode = {
                    id: fnId,
                    kind: 'function',
                    name: fnInfo.name,
                    isAsync: fnInfo.isAsync,
                    exported: exportedNames.has(fnInfo.name),
                    range: fnInfo.range
                };
                const addedId = addNode(fnNode);
                // Only create edge and store reference if node was actually added
                if (addedId) {
                    addEdge({ id: `${fileNodeId}->${fnId}:contains`, kind: 'contains', from: fileNodeId, to: fnId });
                    functionByName.set(fnInfo.name, fnNode);
                }
            }
            const stateGlobals = new Set([
                ...globalDecls,
                'memoryCache',
                'locks',
                'retryTracker',
                'auditLog',
                'CONFIG',
                'bus'
            ]);
            const entryPoints = [];
            for (const fn of functionByName.values()) {
                if (fn.exported)
                    entryPoints.push({ kind: 'export', name: fn.name, line: fn.range.startLine });
            }
            const graphIndex = {
                functions: Array.from(functionByName.values()).map(f => ({ id: f.id, name: f.name, startLine: f.range.startLine, endLine: f.range.endLine, isAsync: f.isAsync, exported: f.exported })),
                globals: Array.from(globalDecls)
            };
            for (const fn of functionByName.values()) {
                // Skip functions beyond limit to control graph size
                if (nodes.length >= 400)
                    break;
                const fnAst = this.findFunctionAstForName(sourceFile, fn.name);
                if (!fnAst)
                    continue;
                const body = fnAst.body;
                if (!body || !ts.isBlock(body))
                    continue;
                const cfg = this.buildCfgForBlock(body, sourceFile, fn.id);
                for (const n of cfg.nodes) {
                    if (addNode(n)) {
                        // Only add edges for successfully added nodes
                        const nodeEdges = cfg.edges.filter((e) => e.from === n.id || e.to === n.id);
                        for (const e of nodeEdges)
                            addEdge(e);
                    }
                }
                const dfg = this.buildDfgForFunction(body, sourceFile, fn.id);
                for (const n of dfg.nodes) {
                    if (addNode(n)) {
                        // Only add edges for successfully added nodes
                        const nodeEdges = dfg.edges.filter((e) => e.from === n.id || e.to === n.id);
                        for (const e of nodeEdges)
                            addEdge(e);
                    }
                }
                const calls = this.extractCallAndAsyncEdges(body, sourceFile, fn.id, functionByName);
                for (const e of calls.edges)
                    addEdge(e);
                for (const ep of calls.entryPoints)
                    entryPoints.push(ep);
                const state = this.extractStateEdges(body, sourceFile, fn.id, stateGlobals);
                for (const e of state.edges)
                    addEdge(e);
            }
            return {
                version: 2,
                kind: 'program_graph',
                fileName: safeFileName,
                language: safeLanguage,
                lineCount: this.lineCount(sourceFile),
                index: graphIndex,
                entryPoints,
                nodes,
                edges,
                sourceText: text.substring(0, 50000) // Store first 50K chars for code extraction
            };
        }
        catch (error) {
            console.error('[buildProgramGraphFromContent] Error:', error);
            // Return minimal valid graph on error
            return {
                version: 2,
                kind: 'program_graph',
                fileName: fileName ?? 'error',
                language: language ?? '',
                lineCount: 0,
                index: { functions: [], globals: [] },
                entryPoints: [],
                nodes: [],
                edges: [],
                error: String(error)
            };
        }
    }
    inferScriptKind(fileName, language) {
        const lower = String(fileName ?? '').toLowerCase();
        if (lower.endsWith('.tsx'))
            return ts.ScriptKind.TSX;
        if (lower.endsWith('.ts'))
            return ts.ScriptKind.TS;
        if (lower.endsWith('.jsx'))
            return ts.ScriptKind.JSX;
        if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs'))
            return ts.ScriptKind.JS;
        const lang = String(language ?? '').toLowerCase();
        if (lang.includes('typescript'))
            return ts.ScriptKind.TS;
        if (lang.includes('tsx'))
            return ts.ScriptKind.TSX;
        if (lang.includes('jsx'))
            return ts.ScriptKind.JSX;
        return ts.ScriptKind.TS;
    }
    lineCount(sf) {
        const lc = sf.getLineAndCharacterOfPosition(sf.getEnd()).line + 1;
        return lc > 0 ? lc : 1;
    }
    toRange(sf, node) {
        const start = sf.getLineAndCharacterOfPosition(node.getStart(sf, false));
        const end = sf.getLineAndCharacterOfPosition(node.getEnd());
        return {
            startLine: start.line + 1,
            startCol: start.character + 1,
            endLine: end.line + 1,
            endCol: end.character + 1
        };
    }
    makeStableId(kind, name, sl, sc, el, ec) {
        return `${kind}:${name}:${sl}:${sc}-${el}:${ec}`;
    }
    extractExportedNamesFromAst(sf) {
        const exported = new Set();
        for (const stmt of sf.statements) {
            if (ts.isExportDeclaration(stmt) && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
                for (const el of stmt.exportClause.elements) {
                    exported.add((el.propertyName ?? el.name).text);
                }
            }
            if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
                exported.add(stmt.name.text);
            }
            if (ts.isVariableStatement(stmt) && stmt.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
                for (const decl of stmt.declarationList.declarations) {
                    if (ts.isIdentifier(decl.name))
                        exported.add(decl.name.text);
                }
            }
        }
        return exported;
    }
    extractTopLevelFunction(stmt, sf) {
        if (ts.isFunctionDeclaration(stmt) && stmt.name) {
            const isAsync = stmt.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
            return { name: stmt.name.text, isAsync, range: this.toRange(sf, stmt) };
        }
        if (ts.isVariableStatement(stmt)) {
            for (const decl of stmt.declarationList.declarations) {
                if (!ts.isIdentifier(decl.name))
                    continue;
                const init = decl.initializer;
                if (!init)
                    continue;
                if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
                    const isAsync = init.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
                    return { name: decl.name.text, isAsync, range: this.toRange(sf, stmt) };
                }
            }
        }
        return null;
    }
    findFunctionAstForName(sf, name) {
        for (const stmt of sf.statements) {
            if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === name)
                return stmt;
            if (ts.isVariableStatement(stmt)) {
                for (const decl of stmt.declarationList.declarations) {
                    if (!ts.isIdentifier(decl.name) || decl.name.text !== name)
                        continue;
                    const init = decl.initializer;
                    if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)))
                        return init;
                }
            }
        }
        return null;
    }
    buildCfgForBlock(block, sf, fnId) {
        const nodes = [];
        const edges = [];
        const mkNode = (node, nodeKind) => {
            if (nodes.length >= 100)
                return null; // Limit nodes per function CFG - return null when not added
            const r = this.toRange(sf, node);
            const id = this.makeStableId(nodeKind, fnId, r.startLine, r.startCol, r.endLine, r.endCol);
            nodes.push({ id, kind: nodeKind, fnId, syntaxKind: ts.SyntaxKind[node.kind], range: r });
            return id;
        };
        const addCfgEdge = (from, to, cfgType) => {
            if (edges.length >= 200 || !from || !to)
                return; // Limit edges per function CFG - skip if no valid IDs
            edges.push({ id: `${from}->${to}:cfg:${cfgType}`, kind: 'cfg', from, to, cfgType });
        };
        const buildStmt = (stmt, ctx) => {
            if (ts.isBlock(stmt)) {
                return buildSeq(stmt.statements, ctx);
            }
            if (ts.isReturnStatement(stmt) || ts.isThrowStatement(stmt)) {
                const id = mkNode(stmt, 'cfg_node');
                return { entry: id, exits: [] };
            }
            if (ts.isBreakStatement(stmt)) {
                const id = mkNode(stmt, 'cfg_node');
                if (ctx?.breakTarget) {
                    addCfgEdge(id, ctx.breakTarget, 'break');
                }
                return { entry: id, exits: [] };
            }
            if (ts.isContinueStatement(stmt)) {
                const id = mkNode(stmt, 'cfg_node');
                if (ctx?.continueTarget) {
                    addCfgEdge(id, ctx.continueTarget, 'continue');
                }
                return { entry: id, exits: [] };
            }
            if (ts.isIfStatement(stmt)) {
                const condId = mkNode(stmt, 'cfg_if');
                const joinId = mkNode(stmt, 'cfg_join');
                const thenRes = buildStmt(stmt.thenStatement, ctx);
                if (thenRes.entry) {
                    addCfgEdge(condId, thenRes.entry, 'true');
                    for (const e of thenRes.exits)
                        if (e)
                            addCfgEdge(e, joinId, 'join');
                }
                else {
                    addCfgEdge(condId, joinId, 'true_empty');
                }
                if (stmt.elseStatement) {
                    const elseRes = buildStmt(stmt.elseStatement, ctx);
                    if (elseRes.entry) {
                        addCfgEdge(condId, elseRes.entry, 'false');
                        for (const e of elseRes.exits)
                            if (e)
                                addCfgEdge(e, joinId, 'join');
                    }
                    else {
                        addCfgEdge(condId, joinId, 'false_empty');
                    }
                }
                else {
                    addCfgEdge(condId, joinId, 'false');
                }
                return { entry: condId, exits: [joinId].filter(Boolean) };
            }
            if (ts.isSwitchStatement(stmt)) {
                const switchId = mkNode(stmt, 'cfg_switch');
                const joinId = mkNode(stmt, 'cfg_join');
                const clauses = Array.from(stmt.caseBlock.clauses);
                const caseIds = clauses.map(clause => mkNode(clause, 'cfg_case'));
                for (let i = 0; i < caseIds.length; i++) {
                    addCfgEdge(switchId, caseIds[i], `case_${i}`);
                }
                for (let i = 0; i < clauses.length; i++) {
                    const clause = clauses[i];
                    const caseId = caseIds[i];
                    const nextCaseId = i + 1 < caseIds.length ? caseIds[i + 1] : joinId;
                    const clauseCtx = {
                        ...ctx,
                        breakTarget: joinId ?? undefined,
                    };
                    const bodyRes = buildSeq(clause.statements, clauseCtx);
                    if (bodyRes.entry) {
                        addCfgEdge(caseId, bodyRes.entry, 'case_body');
                        for (const e of bodyRes.exits)
                            if (e)
                                addCfgEdge(e, nextCaseId, 'fallthrough');
                    }
                    else {
                        addCfgEdge(caseId, nextCaseId, 'fallthrough');
                    }
                }
                return { entry: switchId, exits: [joinId].filter(Boolean) };
            }
            if (ts.isTryStatement(stmt)) {
                const tryId = mkNode(stmt, 'cfg_try');
                const joinId = mkNode(stmt, 'cfg_join');
                const tryRes = buildSeq(stmt.tryBlock.statements, ctx);
                if (tryRes.entry) {
                    addCfgEdge(tryId, tryRes.entry, 'try');
                }
                else {
                    addCfgEdge(tryId, joinId, 'try_empty');
                }
                const catchBlock = stmt.catchClause?.block;
                const catchRes = catchBlock ? buildSeq(catchBlock.statements, ctx) : { entry: null, exits: [] };
                if (catchRes.entry) {
                    addCfgEdge(tryId, catchRes.entry, 'catch');
                }
                const finallyBlock = stmt.finallyBlock;
                const finallyRes = finallyBlock ? buildSeq(finallyBlock.statements, ctx) : { entry: null, exits: [] };
                if (finallyRes.entry) {
                    for (const e of tryRes.exits)
                        if (e)
                            addCfgEdge(e, finallyRes.entry, 'finally');
                    for (const e of catchRes.exits)
                        if (e)
                            addCfgEdge(e, finallyRes.entry, 'finally');
                    for (const e of finallyRes.exits)
                        if (e)
                            addCfgEdge(e, joinId, 'join');
                }
                else {
                    for (const e of tryRes.exits)
                        if (e)
                            addCfgEdge(e, joinId, 'join');
                    for (const e of catchRes.exits)
                        if (e)
                            addCfgEdge(e, joinId, 'join');
                }
                return { entry: tryId, exits: [joinId].filter(Boolean) };
            }
            if (ts.isWhileStatement(stmt) || ts.isForStatement(stmt) || ts.isDoStatement(stmt)) {
                const headerId = mkNode(stmt, 'cfg_loop');
                const exitId = mkNode(stmt, 'cfg_join');
                const bodyStmt = ts.isDoStatement(stmt) ? stmt.statement : stmt.statement;
                const bodyRes = buildStmt(bodyStmt, { ...ctx, breakTarget: exitId ?? undefined, continueTarget: headerId ?? undefined });
                if (bodyRes.entry) {
                    addCfgEdge(headerId, bodyRes.entry, 'loop');
                    for (const e of bodyRes.exits)
                        if (e)
                            addCfgEdge(e, headerId, 'back');
                }
                else {
                    addCfgEdge(headerId, headerId, 'back');
                }
                addCfgEdge(headerId, exitId, 'exit');
                return { entry: headerId, exits: [exitId].filter(Boolean) };
            }
            const id = mkNode(stmt, 'cfg_node');
            return { entry: id, exits: [id].filter(Boolean) };
        };
        const buildSeq = (stmts, ctx) => {
            let entry = null;
            let openExits = [];
            for (const stmt of stmts) {
                const res = buildStmt(stmt, ctx);
                if (!entry && res.entry)
                    entry = res.entry;
                for (const e of openExits) {
                    if (res.entry && e)
                        addCfgEdge(e, res.entry, 'next');
                }
                openExits = res.exits;
            }
            return { entry, exits: openExits };
        };
        buildSeq(block.statements);
        return { nodes, edges };
    }
    buildDfgForFunction(block, sf, fnId) {
        const nodes = [];
        const edges = [];
        const defByName = new Map();
        const mkVarNode = (role, name, r) => {
            if (nodes.length >= 50)
                return null; // Limit nodes per function DFG - return null when not added
            const nodeKind = role === 'def' ? 'var_def' : 'var_use';
            const id = this.makeStableId(nodeKind, `${fnId}:${name}`, r.startLine, r.startCol, r.endLine, r.endCol);
            nodes.push({ id, kind: nodeKind, fnId, name, range: r });
            return id;
        };
        const recordDef = (name, node) => {
            const r = this.toRange(sf, node);
            const defId = mkVarNode('def', name, r);
            if (defId) {
                defByName.set(name, defId);
                edges.push({ id: `${fnId}->${defId}:defines`, kind: 'defines', from: fnId, to: defId });
            }
        };
        const recordUse = (name, node) => {
            const r = this.toRange(sf, node);
            const useId = mkVarNode('use', name, r);
            if (useId) {
                edges.push({ id: `${fnId}->${useId}:uses`, kind: 'uses', from: fnId, to: useId });
                const defId = defByName.get(name);
                if (defId) {
                    edges.push({ id: `${defId}->${useId}:dfg`, kind: 'dfg', from: defId, to: useId });
                }
            }
        };
        const visit = (node) => {
            if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
                recordDef(node.name.text, node.name);
            }
            if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
                if (ts.isIdentifier(node.left)) {
                    recordDef(node.left.text, node.left);
                }
            }
            if (ts.isIdentifier(node)) {
                const parent = node.parent;
                const isDeclarationName = (ts.isVariableDeclaration(parent) && parent.name === node) ||
                    (ts.isFunctionDeclaration(parent) && parent.name === node) ||
                    (ts.isParameter(parent) && parent.name === node) ||
                    (ts.isPropertyAccessExpression(parent) && parent.name === node);
                if (!isDeclarationName) {
                    recordUse(node.text, node);
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(block);
        return { nodes, edges };
    }
    extractCallAndAsyncEdges(block, sf, fnId, functionByName) {
        const edges = [];
        const entryPoints = [];
        const add = (edge) => edges.push(edge);
        const visit = (node) => {
            if (ts.isAwaitExpression(node) && ts.isCallExpression(node.expression)) {
                const callee = this.calleeName(node.expression.expression);
                const r = this.toRange(sf, node);
                if (callee) {
                    const to = functionByName.get(callee)?.id;
                    // Only create edge if target function exists in the graph
                    if (to) {
                        add({ id: `${fnId}->${to}:${r.startLine}:${r.startCol}:await`, kind: 'await', from: fnId, to, line: r.startLine, range: r });
                    }
                }
            }
            if (ts.isCallExpression(node)) {
                const callee = this.calleeName(node.expression);
                const r = this.toRange(sf, node);
                if (callee) {
                    const to = functionByName.get(callee)?.id;
                    // Only create edge if target function exists in the graph
                    if (to) {
                        add({ id: `${fnId}->${to}:${r.startLine}:${r.startCol}:call`, kind: 'call', from: fnId, to, line: r.startLine, range: r });
                    }
                }
                if (ts.isIdentifier(node.expression) && (node.expression.text === 'setTimeout' || node.expression.text === 'setInterval')) {
                    entryPoints.push({ kind: 'timer', name: node.expression.text, line: r.startLine });
                }
            }
            if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
                const op = node.expression.name.text;
                if (op === 'on' || op === 'emit') {
                    const r = this.toRange(sf, node);
                    const arg0 = node.arguments[0];
                    const evt = arg0 && ts.isStringLiteralLike(arg0) ? arg0.text : undefined;
                    add({ id: `${fnId}:${op}:${evt ?? 'unknown'}:${r.startLine}:${r.startCol}`, kind: 'event', from: fnId, op, event: evt, line: r.startLine, range: r });
                    if (op === 'on') {
                        entryPoints.push({ kind: 'event_listener', name: 'on', event: evt, line: r.startLine });
                    }
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(block);
        return { edges, entryPoints };
    }
    extractStateEdges(block, sf, fnId, globals) {
        const edges = [];
        const add = (edge) => edges.push(edge);
        const visit = (node) => {
            if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
                const base = node.expression.text;
                if (globals.has(base)) {
                    const r = this.toRange(sf, node);
                    add({ id: `${fnId}:${base}:${node.name.text}:${r.startLine}:${r.startCol}:state_read`, kind: 'state_read', from: fnId, state: base, member: node.name.text, line: r.startLine, range: r });
                }
            }
            if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
                if (ts.isIdentifier(node.left) && globals.has(node.left.text)) {
                    const r = this.toRange(sf, node.left);
                    add({ id: `${fnId}:${node.left.text}:${r.startLine}:${r.startCol}:state_write`, kind: 'state_write', from: fnId, state: node.left.text, line: r.startLine, range: r });
                }
                if (ts.isPropertyAccessExpression(node.left) && ts.isIdentifier(node.left.expression) && globals.has(node.left.expression.text)) {
                    const r = this.toRange(sf, node.left);
                    add({ id: `${fnId}:${node.left.expression.text}:${node.left.name.text}:${r.startLine}:${r.startCol}:state_write`, kind: 'state_write', from: fnId, state: node.left.expression.text, member: node.left.name.text, line: r.startLine, range: r });
                }
            }
            if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression)) {
                const base = node.expression.expression.text;
                const method = node.expression.name.text;
                if (globals.has(base) && (method === 'set' || method === 'delete' || method === 'push' || method === 'add' || method === 'splice')) {
                    const r = this.toRange(sf, node);
                    add({ id: `${fnId}:${base}.${method}:${r.startLine}:${r.startCol}:state_write`, kind: 'state_write', from: fnId, state: base, op: method, line: r.startLine, range: r });
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(block);
        return { edges };
    }
    calleeName(expr) {
        if (ts.isIdentifier(expr))
            return expr.text;
        if (ts.isPropertyAccessExpression(expr))
            return expr.name.text;
        return null;
    }
    /**
     * Normalizes raw results from multiple validators and updates the project graph.
     * @param validatorResults - The raw output from the static analysis validators.
     * @returns A list of normalized issues and the updated project graph.
     */
    async normalizeAndBuildGraph(validatorResults) {
        console.log('🧠 [Normalizer] Normalizing issues and building project graph...');
        const normalizedIssues = this.normalizeIssues(validatorResults);
        const graph = this.updateProjectGraph(normalizedIssues);
        console.log(`   📊 Normalized ${normalizedIssues.length} issues`);
        console.log('   ✅ Project graph updated');
        return { normalizedIssues, graph };
    }
    normalizeIssues(validatorResults) {
        // This is where you would convert each validator's unique output format
        // into a single, consistent schema for the AI Reasoner.
        const allIssues = validatorResults
            .flatMap(r => r.issues || []) // Handle undefined issues array
            .filter(issue => issue != null); // Filter out any null/undefined issues
        return allIssues.map(issue => ({
            id: issue.id || `${issue.source}-${Date.now()}`,
            engine: issue.source,
            message: issue.message,
            severity: issue.severity,
            range: issue.range,
            // In a real implementation, you would extract the symbol from the code using the range
            symbol: 'placeholder_symbol',
        }));
    }
    updateProjectGraph(normalizedIssues) {
        // This is where you would process the issues and file content to build a knowledge graph.
        // For this example, we'll just return a placeholder.
        // A real implementation would use tools like ts-morph to extract symbols, types, and connections.
        return {
            ...projectGraph,
            lastUpdated: new Date().toISOString(),
            symbols: {
                // Example symbol entry
                placeholder_symbol: {
                    type: 'string',
                    definedIn: 'some/file.ts:10',
                    usages: [],
                },
            },
        };
    }
}
exports.NormalizationService = NormalizationService;
//# sourceMappingURL=normalizationService.js.map