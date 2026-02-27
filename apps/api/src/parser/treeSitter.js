let Parser, JS, TS, MyGrammar;
let parser = null;
let treeSitterAvailable = false;

try {
  Parser = require("tree-sitter");
  JS = require("tree-sitter-javascript");
  TS = require("tree-sitter-typescript").typescript;
  
  // Import your downloaded grammar
  try {
    MyGrammar = require("./grammars/tree-sitter-mygrammar");
  } catch (e) {
    // Grammar file might not exist
    MyGrammar = null;
  }
  
  parser = new Parser();
  treeSitterAvailable = true;
} catch (error) {
  console.warn('Tree-sitter native build not available:', error.message);
  treeSitterAvailable = false;
}

function parse(code, language) {
  if (!treeSitterAvailable) {
    throw new Error('Tree-sitter is not available on this platform. Native build missing.');
  }
  
  try {
    switch (language.toLowerCase()) {
      case "typescript":
        parser.setLanguage(TS);
        break;
      case "mygrammar":
        if (MyGrammar) {
          parser.setLanguage(MyGrammar);
        } else {
          throw new Error('MyGrammar not available');
        }
        break;
      case "javascript":
      default:
        parser.setLanguage(JS);
        break;
    }

    return parser.parse(code);
  } catch (error) {
    throw new Error(`Tree-sitter parsing failed: ${error.message}`);
  }
}

module.exports = { parse, isAvailable: () => treeSitterAvailable };
