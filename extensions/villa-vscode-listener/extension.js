const vscode = require("vscode");

// MAJOR FIX #53: Load API key from environment or VSCode settings instead of hardcoded value
function getApiConfig() {
  const config = vscode.workspace.getConfiguration('villaValidator');
  return {
    // Try environment variable first, then VSCode settings, then fail
    apiKey: process.env.VILLA_API_KEY || config.get('apiKey'),
    apiUrl: process.env.VILLA_API_URL || config.get('apiUrl') || 'http://localhost:3000/api/v1'
  };
}

// MAJOR FIX #49-52: Improved debounce mechanism that properly handles multiple file saves
function activate() {
  console.log("Villa AI listener active");

  // Store pending file changes with their content (not just paths)
  const pendingFiles = new Map(); // filePath -> { content, language, timestamp }
  let debounceTimer = null;
  let inFlight = false;

  vscode.workspace.onDidSaveTextDocument(async (doc) => {

    if (doc.uri.scheme !== "file") return;
    if (doc.uri.fsPath.includes("node_modules")) return;

    // MAJOR FIX #52: Capture document data immediately to avoid closure issues
    // Store the file content and metadata at save time, not in the debounced callback
    const fileData = {
      content: doc.getText(),
      language: doc.languageId,
      timestamp: Date.now()
    };
    
    // MAJOR FIX #51: Store all dirty files, don't just accumulate paths
    pendingFiles.set(doc.uri.fsPath, fileData);

    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }

    // MAJOR FIX #49/#50: Proper debounce with inFlight handling
    // If inFlight is true, we re-schedule to process after current validation completes
    debounceTimer = setTimeout(async () => {
      await processPendingFiles();
    }, 750);
  });

  // Since pnpm install is failing, require dependencies from the monorepo's root.
  const axios = require('../../../node_modules/axios');

  // MAJOR FIX #53: Get API key from configuration
  const { apiKey, apiUrl } = getApiConfig();
  if (!apiKey) {
    console.error('Villa Validator: API key not configured. Set VILLA_API_KEY environment variable or villaValidator.apiKey setting');
    return;
  }

  // MAJOR FIX #50: Process all pending files, handling inFlight correctly
  async function processPendingFiles() {
    if (inFlight) {
      // Re-schedule if currently processing
      debounceTimer = setTimeout(processPendingFiles, 750);
      return;
    }
    
    if (pendingFiles.size === 0) {
      return;
    }

    inFlight = true;
    
    // Get all pending files and clear the map
    const filesToProcess = Array.from(pendingFiles.entries());
    pendingFiles.clear();
    
    // Process each file
    for (const [filePath, fileData] of filesToProcess) {
      await validateFile(filePath, fileData);
    }
    
    inFlight = false;
    
    // Check if more files were added while we were processing
    if (pendingFiles.size > 0) {
      debounceTimer = setTimeout(processPendingFiles, 100);
    }
  }

  async function validateFile(filePath, fileData) {
    console.log("File saved:", filePath);

    try {
      // 1. Call Validator API
      console.log("Calling validation API...");
      const validationData = {
        content: fileData.content,
        fileName: filePath,
        language: fileData.language,
        userId: 'vscode-listener-user',
        userPlan: 'pro',
        mode: 'sync',
        source: 'human',
        preferences: {
          maxIssues: 100,
          privacyMode: 'local-only'
        }
      };
      // MAJOR FIX #53: Use configurable API URL and key from environment/settings
      const response = await axios.post(`${apiUrl}/validate/sync`, validationData, {
        headers: { 'X-API-Key': apiKey }
      });
      const result = response.data.data || response.data;
      console.log('Validation complete. Issues found:', result.issues?.length || 0);
      if (result.issues && result.issues.length > 0) {
        console.log('Sample issue:', result.issues[0]);
      }
    } catch (error) {
      if (error.response) {
        console.error('API Error:', error.response.status, error.response.data);
      } else if (error.request) {
        console.error('API Error: No response received. Is the API server running?');
      } else {
        console.error('Error during analysis:', error.message);
      }
    }
  }
}

module.exports = { activate };
