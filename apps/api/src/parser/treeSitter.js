const Parser = require("tree-sitter");
const JS = require("tree-sitter-javascript");
const TS = require("tree-sitter-typescript").typescript;

// Import your downloaded grammar
const MyGrammar = require("./grammars/tree-sitter-mygrammar");

const parser = new Parser();

function parse(code, language) {
  switch (language.toLowerCase()) {
    case "typescript":
      parser.setLanguage(TS);
      break;
    case "mygrammar":
      parser.setLanguage(MyGrammar);
      break;
    case "javascript":
    default:
      parser.setLanguage(JS);
      break;
  }

  return parser.parse(code);
}

module.exports = { parse };
