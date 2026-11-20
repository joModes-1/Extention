"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/hosts/host-provider-standalone.ts
var host_provider_standalone_exports = {};
__export(host_provider_standalone_exports, {
  HostProvider: () => HostProvider
});
module.exports = __toCommonJS(host_provider_standalone_exports);
var HostProvider = class _HostProvider {
  static instance = null;
  static overriddenWorkspacePaths = null;
  extensionFsPath = process.cwd();
  globalStorageFsPath = `${process.cwd()}/.cline-data`;
  static initialize(..._args) {
    if (!_HostProvider.instance) {
      _HostProvider.instance = new _HostProvider();
    }
    return _HostProvider.instance;
  }
  static get() {
    if (!_HostProvider.instance) _HostProvider.initialize();
    return _HostProvider.instance;
  }
  static isInitialized() {
    return !!_HostProvider.instance;
  }
  static reset() {
    _HostProvider.instance = null;
  }
  static overrideWorkspacePaths(paths) {
    _HostProvider.overriddenWorkspacePaths = paths;
  }
  static get workspace() {
    return {
      getWorkspacePaths: async (_) => ({
        paths: _HostProvider.overriddenWorkspacePaths ?? [process.cwd()]
      }),
      openClineSidebarPanel: async (_) => ({}),
      saveOpenDocumentIfDirty: async (_) => ({}),
      getDiagnostics: async (_) => ({ fileDiagnostics: [] }),
      openProblemsPanel: async (_) => ({}),
      openInFileExplorerPanel: async (_) => ({}),
      openTerminalPanel: async (_) => ({}),
      executeCommandInTerminal: async (_) => ({ success: true }),
      openFolder: async (_) => ({ success: true })
    };
  }
  static get env() {
    return {
      debugLog: ({ value }) => console.log(value),
      getHostVersion: async (_) => ({
        version: "1.0.0",
        platform: "node",
        clineType: "cli",
        clineVersion: "unknown"
      }),
      clipboardWriteText: async (_) => ({}),
      clipboardReadText: async (_) => ({ value: "" }),
      getIdeRedirectUri: async (_) => ({ value: "http://localhost:3000" }),
      getTelemetrySettings: async (_) => ({ isEnabled: 0, errorLevel: "off" }),
      subscribeToTelemetrySettings: async (_, callbacks) => {
        try {
          callbacks?.onResponse?.({ isEnabled: 0, errorLevel: "off" });
          callbacks?.onMessage?.({ isEnabled: 0, errorLevel: "off" });
        } finally {
          callbacks?.onComplete?.();
        }
      },
      shutdown: async (_) => ({}),
      openExternal: async (_) => ({})
    };
  }
  static get window() {
    return {
      showMessage: async ({ type, message }) => {
        console.log(`[${type}] ${message}`);
        return { selectedOption: void 0 };
      },
      openFile: async (_) => ({}),
      showTextDocument: async (_) => ({}),
      showOpenDialogue: async (_) => ({ selectedPaths: [] }),
      showInputBox: async (_) => ({ value: "" }),
      showSaveDialog: async (_) => ({ path: "" }),
      openSettings: async (_) => ({}),
      getOpenTabs: async (_) => ({ paths: [] }),
      getVisibleTabs: async (_) => ({ paths: [] }),
      getActiveEditor: async (_) => ({ editor: void 0, filePath: void 0 })
    };
  }
  static get diff() {
    return {
      showDiff: async () => {
      },
      openDiff: async (_) => ({ diffId: "1" }),
      replaceText: async (_) => ({}),
      truncateDocument: async (_) => ({}),
      saveDocument: async (_) => ({}),
      scrollDiff: async (_) => ({}),
      getDocumentText: async (_) => ({ content: "" }),
      closeAllDiffs: async (_) => ({}),
      openMultiFileDiff: async (_) => ({})
    };
  }
  logToChannel = (message) => console.log(message);
  getCallbackUrl = async (p) => `http://localhost:3000${p}`;
  getBinaryLocation = async (name) => name;
  // Stub factory methods — no real providers needed in headless mode
  createCommentReviewController() {
    return {
      showComments: async () => {
      },
      hideComments: async () => {
      },
      dispose: () => {
      }
    };
  }
  createTerminalManager() {
    try {
      const { StandaloneTerminalManager } = require("./../../integrations/terminal/standalone/StandaloneTerminalManager");
      return new StandaloneTerminalManager();
    } catch {
      return new Proxy(
        {},
        {
          get(_target, prop) {
            if (prop === "then") return void 0;
            return (..._args) => {
              return Promise.resolve(void 0);
            };
          }
        }
      );
    }
  }
  createDiffViewProvider() {
    try {
      const { FileEditProvider } = require("./../../integrations/editor/FileEditProvider");
      return new FileEditProvider();
    } catch {
      return { applyDiff: async () => {
      }, open: async () => {
      }, update: async () => {
      }, revertAndFinalizeIfOpen: async () => {
      }, dispose: () => {
      } };
    }
  }
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  HostProvider
});
//# sourceMappingURL=host-provider-standalone.cjs.map
