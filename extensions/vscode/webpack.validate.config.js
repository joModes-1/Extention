// Bundles the /validate-full orchestrator into ONE dependency-free file for the Claude Code
// plugin: plugins/villa-validate/skills/validate-full/scripts/validate.js
const path = require('path');

module.exports = {
  target: 'node',
  mode: 'production',
  entry: './src/chat/validateMain.ts',
  output: {
    path: path.resolve(__dirname, '../../plugins/villa-validate/skills/validate-full/scripts'),
    filename: 'validate.js',
  },
  resolve: { extensions: ['.ts', '.js'] },
  module: {
    rules: [{
      test: /\.ts$/,
      exclude: /node_modules/,
      use: [{ loader: 'ts-loader', options: { compilerOptions: { module: 'es6' } } }],
    }],
  },
  node: { __dirname: false, __filename: false },
  optimization: { minimize: false },
};
