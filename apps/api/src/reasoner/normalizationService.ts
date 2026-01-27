import { ValidationResult, Issue } from '@ai-validator/shared/types';
import * as ts from 'typescript';

// A placeholder for the project graph. In a real implementation, this would be a more complex, persistent data structure.
const projectGraph = {};

export class NormalizationService {
  constructor() {}

  buildProgramGraphSummary(programGraph: any): any {
    const pg = programGraph ?? {};
    const edges = Array.isArray(pg.edges) ? pg.edges : [];
    return {
      version: pg.version,
      kind: pg.kind,
      fileName: pg.fileName,
      language: pg.language,
      lineCount: pg.lineCount,
      entryPoints: pg.entryPoints,
      nodeCount: Array.isArray(pg.nodes) ? pg.nodes.length : 0,
      edgeCount: edges.length,
      edgeKinds: [...new Set(edges.map((e: any) => e.kind).filter(Boolean))].sort(),
      cfgTypes: [...new Set(edges.filter((e: any) => e.kind === 'cfg').map((e: any) => e.cfgType).filter(Boolean))].sort()
    };
  }

  buildProgramGraphSlicesForIssues(programGraph: any, issues: any[], options?: any): any[] {
    const pg = programGraph ?? {};
    const nodes = Array.isArray(pg.nodes) ? pg.nodes : [];
    const edges = Array.isArray(pg.edges) ? pg.edges : [];

    const opts = {
      maxSlices: 25,
      maxHops: 2,
      maxNodes: 80,
      maxEdges: 160,
      ...(options ?? {})
    };

    const nodeIdSet = new Set(nodes.map((n: any) => n.id).filter(Boolean));
    const sortedEdges = edges.slice().sort((a: any, b: any) => String(a.id).localeCompare(String(b.id)));

    const adj = new Map<string, any[]>();
    const pushAdj = (id: string, e: any) => {
      const arr = adj.get(id);
      if (arr) arr.push(e);
      else adj.set(id, [e]);
    };

    for (const e of sortedEdges) {
      if (!e || typeof e.from !== 'string' || typeof e.to !== 'string') continue;
      if (!nodeIdSet.has(e.from) || !nodeIdSet.has(e.to)) continue;
      pushAdj(e.from, e);
      pushAdj(e.to, e);
    }

    for (const [k, v] of adj.entries()) {
      v.sort((a: any, b: any) => String(a.id).localeCompare(String(b.id)));
      adj.set(k, v);
    }

    const normalizedIssues = (Array.isArray(issues) ? issues : []).slice(0, opts.maxSlices);

    const getIssueRange = (issue: any) => {
      const r = issue?.range ?? {};
      const startLine = Number(r.startLine ?? r.start?.line ?? 0) || 0;
      const endLine = Number(r.endLine ?? r.end?.line ?? startLine) || startLine;
      const startCol = Number(r.startColumn ?? r.startCol ?? r.start?.column ?? 0) || 0;
      const endCol = Number(r.endColumn ?? r.endCol ?? r.end?.column ?? startCol) || startCol;
      return { startLine, endLine, startCol, endCol };
    };

    const canonicalIssueId = (issue: any, ir: any) => {
      const existing = issue?.id;
      if (typeof existing === 'string' && existing.length > 0) return existing;
      const src = String(issue?.source ?? issue?.engine ?? 'issue');
      const rule = String(issue?.ruleId ?? issue?.type ?? 'unknown');
      return `issue:${src}:${rule}:${ir.startLine}:${ir.startCol}-${ir.endLine}:${ir.endCol}`;
    };

    const canonicalIssueType = (issue: any) => {
      return String(issue?.type ?? issue?.ruleId ?? 'unknown');
    };

    const canonicalSliceId = (issueId: string) => {
      return `slice:${issueId}`;
    };

    const nodeOverlaps = (n: any, ir: any) => {
      const nr = n?.range;
      if (!nr) return false;
      const nsl = Number(nr.startLine ?? 0) || 0;
      const nel = Number(nr.endLine ?? 0) || 0;
      if (!nsl || !nel) return false;
      return !(nel < ir.startLine || nsl > ir.endLine);
    };

    const pickNode = (n: any) => {
      const out: any = { id: n.id, kind: n.kind };
      if (n.name != null) out.name = n.name;
      if (n.fnId != null) out.fnId = n.fnId;
      if (n.isAsync != null) out.isAsync = n.isAsync;
      if (n.exported != null) out.exported = n.exported;
      if (n.syntaxKind != null) out.syntaxKind = n.syntaxKind;
      if (n.range != null) out.range = n.range;
      return out;
    };

    const pickEdge = (e: any, strict: boolean) => {
      const out: any = { id: e.id, kind: e.kind, from: e.from };
      if (e.to != null) out.to = e.to;
      if (e.cfgType != null) out.cfgType = e.cfgType;
      if (e.op != null) out.op = e.op;
      if (e.event != null) out.event = e.event;
      if (e.state != null) out.state = e.state;
      if (e.member != null) out.member = e.member;
      if (e.line != null) out.line = e.line;
      if (e.range != null) out.range = e.range;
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

    const buildSlice = (issue: any) => {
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

      const anchors = nodes.filter((n: any) => nodeOverlaps(n, ir)).map((n: any) => n.id).filter(Boolean);
      anchors.sort();
      const fallbackRadius = 5;
      const fallbackAnchors = anchors.length > 0
        ? anchors
        : nodes
            .filter((n: any) => n?.range?.startLine && Math.abs(Number(n.range.startLine) - ir.startLine) <= fallbackRadius)
            .map((n: any) => n.id)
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

      const selected = new Set<string>();
      const dist = new Map<string, number>();
      const queue: string[] = [];

      for (const a of fallbackAnchors) {
        if (selected.size >= opts.maxNodes) break;
        if (!selected.has(a)) {
          selected.add(a);
          dist.set(a, 0);
          queue.push(a);
        }
      }

      while (queue.length > 0 && selected.size < opts.maxNodes) {
        const cur = queue.shift() as string;
        const d = dist.get(cur) ?? 0;
        if (d >= opts.maxHops) continue;

        const es = adj.get(cur) ?? [];
        for (const e of es) {
          const other = e.from === cur ? e.to : e.from;
          if (typeof other !== 'string' || !nodeIdSet.has(other)) continue;
          if (selected.has(other)) continue;
          if (selected.size >= opts.maxNodes) break;
          selected.add(other);
          dist.set(other, d + 1);
          queue.push(other);
        }
      }

      const selectedArr = Array.from(selected).sort();
      const selectedSet = new Set(selectedArr);

      const sliceNodes = selectedArr
        .map(id => nodes.find((n: any) => n.id === id))
        .filter(Boolean)
        .map(pickNode);

      const strictKinds = new Set(['contains', 'cfg', 'dfg', 'defines', 'uses']);
      const looseTargetKinds = new Set(['call', 'await']);

      const sliceEdges: any[] = [];
      for (const e of sortedEdges) {
        if (!e || !allowedKinds.has(e.kind)) continue;
        if (typeof e.from !== 'string' || !selectedSet.has(e.from)) continue;

        if (strictKinds.has(e.kind)) {
          if (typeof e.to !== 'string' || !selectedSet.has(e.to)) continue;
          sliceEdges.push(pickEdge(e, true));
          if (sliceEdges.length >= opts.maxEdges) break;
          continue;
        }

        if (looseTargetKinds.has(e.kind)) {
          if (typeof e.to !== 'string' || e.to.length === 0) continue;
          sliceEdges.push(pickEdge(e, false));
          if (sliceEdges.length >= opts.maxEdges) break;
          continue;
        }

        sliceEdges.push(pickEdge(e, false));
        if (sliceEdges.length >= opts.maxEdges) break;
      }

      const enclosingFunction = sliceNodes.find((n: any) => n.kind === 'function' && nodeOverlaps(n, ir)) ?? null;
      const summary = this.buildProgramGraphSummary(pg);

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
          sliceEdgeCount: sliceEdges.length
        },
        graph: {
          nodes: sliceNodes,
          edges: sliceEdges
        },
        programGraphSummary: summary
      };
    };

    const slices: any[] = [];
    for (const issue of normalizedIssues) {
      const slice = buildSlice(issue);
      if (slice) slices.push(slice);
    }

    return slices;
  }

  async buildProgramGraphFromContent(content: string, fileName?: string, language?: string): Promise<any> {
    const text = String(content ?? '');
    const safeFileName = fileName ?? 'file';
    const safeLanguage = language ?? '';

    const sourceFile = ts.createSourceFile(
      safeFileName,
      text,
      ts.ScriptTarget.Latest,
      true,
      this.inferScriptKind(safeFileName, safeLanguage)
    );

    const nodes: any[] = [];
    const edges: any[] = [];

    const fileNodeId = this.makeStableId('file', safeFileName, 1, 1, 1, 1);
    nodes.push({
      id: fileNodeId,
      kind: 'file',
      fileName: safeFileName,
      language: safeLanguage,
      range: { startLine: 1, startCol: 1, endLine: this.lineCount(sourceFile), endCol: 1 }
    });

    const functionByName = new Map<string, any>();
    const globalDecls = new Set<string>();
    const exportedNames = this.extractExportedNamesFromAst(sourceFile);

    const addNode = (node: any) => {
      nodes.push(node);
      return node.id;
    };
    const addEdge = (edge: any) => {
      edges.push(edge);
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
      if (!fnInfo) continue;

      const fnId = this.makeStableId('fn', fnInfo.name, fnInfo.range.startLine, fnInfo.range.startCol, fnInfo.range.endLine, fnInfo.range.endCol);
      const fnNode = {
        id: fnId,
        kind: 'function',
        name: fnInfo.name,
        isAsync: fnInfo.isAsync,
        exported: exportedNames.has(fnInfo.name),
        range: fnInfo.range
      };
      addNode(fnNode);
      addEdge({ id: `${fileNodeId}->${fnId}:contains`, kind: 'contains', from: fileNodeId, to: fnId });
      functionByName.set(fnInfo.name, fnNode);
    }

    const stateGlobals = new Set<string>([
      ...globalDecls,
      'memoryCache',
      'locks',
      'retryTracker',
      'auditLog',
      'CONFIG',
      'bus'
    ]);

    const entryPoints: any[] = [];
    for (const fn of functionByName.values()) {
      if (fn.exported) entryPoints.push({ kind: 'export', name: fn.name, line: fn.range.startLine });
    }

    const graphIndex = {
      functions: Array.from(functionByName.values()).map(f => ({ id: f.id, name: f.name, startLine: f.range.startLine, endLine: f.range.endLine, isAsync: f.isAsync, exported: f.exported })),
      globals: Array.from(globalDecls)
    };

    for (const fn of functionByName.values()) {
      const fnAst = this.findFunctionAstForName(sourceFile, fn.name);
      if (!fnAst) continue;

      const body = (fnAst as any).body;
      if (!body || !ts.isBlock(body)) continue;

      const cfg = this.buildCfgForBlock(body, sourceFile, fn.id);
      for (const n of cfg.nodes) addNode(n);
      for (const e of cfg.edges) addEdge(e);

      const dfg = this.buildDfgForFunction(body, sourceFile, fn.id);
      for (const n of dfg.nodes) addNode(n);
      for (const e of dfg.edges) addEdge(e);

      const calls = this.extractCallAndAsyncEdges(body, sourceFile, fn.id, functionByName);
      for (const e of calls.edges) addEdge(e);
      for (const ep of calls.entryPoints) entryPoints.push(ep);

      const state = this.extractStateEdges(body, sourceFile, fn.id, stateGlobals);
      for (const e of state.edges) addEdge(e);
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
      edges
    };
  }

  private inferScriptKind(fileName: string, language: string): ts.ScriptKind {
    const lower = String(fileName ?? '').toLowerCase();
    if (lower.endsWith('.tsx')) return ts.ScriptKind.TSX;
    if (lower.endsWith('.ts')) return ts.ScriptKind.TS;
    if (lower.endsWith('.jsx')) return ts.ScriptKind.JSX;
    if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return ts.ScriptKind.JS;
    const lang = String(language ?? '').toLowerCase();
    if (lang.includes('typescript')) return ts.ScriptKind.TS;
    if (lang.includes('tsx')) return ts.ScriptKind.TSX;
    if (lang.includes('jsx')) return ts.ScriptKind.JSX;
    return ts.ScriptKind.TS;
  }

  private lineCount(sf: ts.SourceFile): number {
    const lc = sf.getLineAndCharacterOfPosition(sf.getEnd()).line + 1;
    return lc > 0 ? lc : 1;
  }

  private toRange(sf: ts.SourceFile, node: ts.Node): { startLine: number; startCol: number; endLine: number; endCol: number } {
    const start = sf.getLineAndCharacterOfPosition(node.getStart(sf, false));
    const end = sf.getLineAndCharacterOfPosition(node.getEnd());
    return {
      startLine: start.line + 1,
      startCol: start.character + 1,
      endLine: end.line + 1,
      endCol: end.character + 1
    };
  }

  private makeStableId(kind: string, name: string, sl: number, sc: number, el: number, ec: number): string {
    return `${kind}:${name}:${sl}:${sc}-${el}:${ec}`;
  }

  private extractExportedNamesFromAst(sf: ts.SourceFile): Set<string> {
    const exported = new Set<string>();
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
          if (ts.isIdentifier(decl.name)) exported.add(decl.name.text);
        }
      }
    }
    return exported;
  }

  private extractTopLevelFunction(stmt: ts.Statement, sf: ts.SourceFile): { name: string; isAsync: boolean; range: any } | null {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      const isAsync = stmt.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
      return { name: stmt.name.text, isAsync, range: this.toRange(sf, stmt) };
    }

    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) continue;
        const init = decl.initializer;
        if (!init) continue;
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
          const isAsync = init.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
          return { name: decl.name.text, isAsync, range: this.toRange(sf, stmt) };
        }
      }
    }
    return null;
  }

  private findFunctionAstForName(sf: ts.SourceFile, name: string): ts.FunctionLikeDeclarationBase | null {
    for (const stmt of sf.statements) {
      if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === name) return stmt;
      if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          if (!ts.isIdentifier(decl.name) || decl.name.text !== name) continue;
          const init = decl.initializer;
          if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) return init;
        }
      }
    }
    return null;
  }

  private buildCfgForBlock(block: ts.Block, sf: ts.SourceFile, fnId: string): { nodes: any[]; edges: any[] } {
    const nodes: any[] = [];
    const edges: any[] = [];

    const mkNode = (node: ts.Node, nodeKind: string) => {
      const r = this.toRange(sf, node);
      const id = this.makeStableId(nodeKind, fnId, r.startLine, r.startCol, r.endLine, r.endCol);
      nodes.push({ id, kind: nodeKind, fnId, syntaxKind: ts.SyntaxKind[node.kind], range: r });
      return id;
    };

    const addCfgEdge = (from: string, to: string, cfgType: string) => {
      edges.push({ id: `${from}->${to}:cfg:${cfgType}`, kind: 'cfg', from, to, cfgType });
    };

    type BuildResult = { entry: string | null; exits: string[] };

    type FlowCtx = {
      breakTarget?: string;
      continueTarget?: string;
    };

    const buildStmt = (stmt: ts.Statement, ctx?: FlowCtx): BuildResult => {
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
          for (const e of thenRes.exits) addCfgEdge(e, joinId, 'join');
        } else {
          addCfgEdge(condId, joinId, 'true_empty');
        }

        if (stmt.elseStatement) {
          const elseRes = buildStmt(stmt.elseStatement, ctx);
          if (elseRes.entry) {
            addCfgEdge(condId, elseRes.entry, 'false');
            for (const e of elseRes.exits) addCfgEdge(e, joinId, 'join');
          } else {
            addCfgEdge(condId, joinId, 'false_empty');
          }
        } else {
          addCfgEdge(condId, joinId, 'false');
        }

        return { entry: condId, exits: [joinId] };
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

          const clauseCtx: FlowCtx = {
            ...ctx,
            breakTarget: joinId,
          };

          const bodyRes = buildSeq(clause.statements, clauseCtx);
          if (bodyRes.entry) {
            addCfgEdge(caseId, bodyRes.entry, 'case_body');
            for (const e of bodyRes.exits) addCfgEdge(e, nextCaseId, 'fallthrough');
          } else {
            addCfgEdge(caseId, nextCaseId, 'fallthrough');
          }
        }

        return { entry: switchId, exits: [joinId] };
      }

      if (ts.isTryStatement(stmt)) {
        const tryId = mkNode(stmt, 'cfg_try');
        const joinId = mkNode(stmt, 'cfg_join');

        const tryRes = buildSeq(stmt.tryBlock.statements, ctx);
        if (tryRes.entry) {
          addCfgEdge(tryId, tryRes.entry, 'try');
        } else {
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
          for (const e of tryRes.exits) addCfgEdge(e, finallyRes.entry, 'finally');
          for (const e of catchRes.exits) addCfgEdge(e, finallyRes.entry, 'finally');
          for (const e of finallyRes.exits) addCfgEdge(e, joinId, 'join');
        } else {
          for (const e of tryRes.exits) addCfgEdge(e, joinId, 'join');
          for (const e of catchRes.exits) addCfgEdge(e, joinId, 'join');
        }

        return { entry: tryId, exits: [joinId] };
      }

      if (ts.isWhileStatement(stmt) || ts.isForStatement(stmt) || ts.isDoStatement(stmt)) {
        const headerId = mkNode(stmt, 'cfg_loop');
        const exitId = mkNode(stmt, 'cfg_join');

        const bodyStmt = ts.isDoStatement(stmt) ? stmt.statement : (stmt as ts.WhileStatement | ts.ForStatement).statement;

        const bodyRes = buildStmt(bodyStmt, { ...ctx, breakTarget: exitId, continueTarget: headerId });
        if (bodyRes.entry) {
          addCfgEdge(headerId, bodyRes.entry, 'loop');
          for (const e of bodyRes.exits) addCfgEdge(e, headerId, 'back');
        } else {
          addCfgEdge(headerId, headerId, 'back');
        }

        addCfgEdge(headerId, exitId, 'exit');
        return { entry: headerId, exits: [exitId] };
      }

      const id = mkNode(stmt, 'cfg_node');
      return { entry: id, exits: [id] };
    };

    const buildSeq = (stmts: readonly ts.Statement[], ctx?: FlowCtx): BuildResult => {
      let entry: string | null = null;
      let openExits: string[] = [];

      for (const stmt of stmts) {
        const res = buildStmt(stmt, ctx);
        if (!entry && res.entry) entry = res.entry;

        for (const e of openExits) {
          if (res.entry) addCfgEdge(e, res.entry, 'next');
        }

        openExits = res.exits;
      }

      return { entry, exits: openExits };
    };

    buildSeq(block.statements);
    return { nodes, edges };
  }

  private buildDfgForFunction(block: ts.Block, sf: ts.SourceFile, fnId: string): { nodes: any[]; edges: any[] } {
    const nodes: any[] = [];
    const edges: any[] = [];

    const defByName = new Map<string, string>();
    const mkVarNode = (role: 'def' | 'use', name: string, r: any) => {
      const nodeKind = role === 'def' ? 'var_def' : 'var_use';
      const id = this.makeStableId(nodeKind, `${fnId}:${name}`, r.startLine, r.startCol, r.endLine, r.endCol);
      nodes.push({ id, kind: nodeKind, fnId, name, range: r });
      return id;
    };

    const recordDef = (name: string, node: ts.Node) => {
      const r = this.toRange(sf, node);
      const defId = mkVarNode('def', name, r);
      defByName.set(name, defId);
      edges.push({ id: `${fnId}->${defId}:defines`, kind: 'defines', from: fnId, to: defId });
    };

    const recordUse = (name: string, node: ts.Node) => {
      const r = this.toRange(sf, node);
      const useId = mkVarNode('use', name, r);
      edges.push({ id: `${fnId}->${useId}:uses`, kind: 'uses', from: fnId, to: useId });
      const defId = defByName.get(name);
      if (defId) {
        edges.push({ id: `${defId}->${useId}:dfg`, kind: 'dfg', from: defId, to: useId });
      }
    };

    const visit = (node: ts.Node) => {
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
        const isDeclarationName =
          (ts.isVariableDeclaration(parent) && parent.name === node) ||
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

  private extractCallAndAsyncEdges(
    block: ts.Block,
    sf: ts.SourceFile,
    fnId: string,
    functionByName: Map<string, any>
  ): { edges: any[]; entryPoints: any[] } {
    const edges: any[] = [];
    const entryPoints: any[] = [];

    const add = (edge: any) => edges.push(edge);

    const visit = (node: ts.Node) => {
      if (ts.isAwaitExpression(node) && ts.isCallExpression(node.expression)) {
        const callee = this.calleeName(node.expression.expression);
        const r = this.toRange(sf, node);
        if (callee) {
          const to = functionByName.get(callee)?.id;
          add({ id: `${fnId}->${to ?? callee}:${r.startLine}:${r.startCol}:await`, kind: 'await', from: fnId, to: to ?? callee, line: r.startLine, range: r });
        }
      }

      if (ts.isCallExpression(node)) {
        const callee = this.calleeName(node.expression);
        const r = this.toRange(sf, node);
        if (callee) {
          const to = functionByName.get(callee)?.id;
          add({ id: `${fnId}->${to ?? callee}:${r.startLine}:${r.startCol}:call`, kind: 'call', from: fnId, to: to ?? callee, line: r.startLine, range: r });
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

  private extractStateEdges(block: ts.Block, sf: ts.SourceFile, fnId: string, globals: Set<string>): { edges: any[] } {
    const edges: any[] = [];
    const add = (edge: any) => edges.push(edge);

    const visit = (node: ts.Node) => {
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

  private calleeName(expr: ts.Expression): string | null {
    if (ts.isIdentifier(expr)) return expr.text;
    if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
    return null;
  }

  /**
   * Normalizes raw results from multiple validators and updates the project graph.
   * @param validatorResults - The raw output from the static analysis validators.
   * @returns A list of normalized issues and the updated project graph.
   */
  async normalizeAndBuildGraph(validatorResults: any[]): Promise<{ normalizedIssues: any[], graph: any }> {
    console.log('🧠 [Normalizer] Normalizing issues and building project graph...');

    const normalizedIssues = this.normalizeIssues(validatorResults);
    const graph = this.updateProjectGraph(normalizedIssues);

    console.log(`   📊 Normalized ${normalizedIssues.length} issues`);
    console.log('   ✅ Project graph updated');

    return { normalizedIssues, graph };
  }

  private normalizeIssues(validatorResults: any[]): any[] {
    // This is where you would convert each validator's unique output format
    // into a single, consistent schema for the AI Reasoner.
    const allIssues = validatorResults.flatMap(r => r.issues);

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

  private updateProjectGraph(normalizedIssues: any[]): any {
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
