const vscode = require("vscode");

function activate() {
  console.log("Villa AI listener active");

  const dirtyFiles = new Set();
  let debounceTimer = null;
  let inFlight = false;

  vscode.workspace.onDidSaveTextDocument(async (doc) => {

    if (doc.uri.scheme !== "file") return;
    if (doc.uri.fsPath.includes("node_modules")) return;

    // Since pnpm install is failing, require dependencies from the monorepo's root.
    const axios = require('../../../node_modules/axios');

    dirtyFiles.add(doc.uri.fsPath);

    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }

    debounceTimer = setTimeout(async () => {
      if (inFlight) {
        return;
      }
      inFlight = true;

      const filePath = doc.uri.fsPath;
      dirtyFiles.clear();

      console.log("File saved:", filePath);

      try {
        // 1. Call Validator API
        console.log("Calling validation API...");
        const validationData = {
          content: doc.getText(),
          fileName: filePath,
          language: doc.languageId,
          userId: 'vscode-listener-user',
          userPlan: 'pro',
          mode: 'sync',
          source: 'human',
          preferences: {
            maxIssues: 100,
            privacyMode: 'local-only'
          }
        };
        const response = await axios.post('http://localhost:3000/api/v1/validate/sync', validationData, {
          headers: { 'X-API-Key': 'test-api-key' }
        });
        const result = response.data.data || response.data;
        console.log('Validation complete. Issues found:', result.issues.length);
        if (result.issues.length > 0) {
          console.log('Sample issue:', result.issues[0]);
        }
      } catch (error) {
        if (error.response) {
          console.error('API Error:', error.response.status, error.response.data);
        } else if (error.request) {
          console.error('API Error: No response received. Is the API server running at http://localhost:3000?');
        } else {
          console.error('Error during analysis:', error.message);
        }
      } finally {
        inFlight = false;
      }
    }, 750);
  });
}

module.exports = { activate };
