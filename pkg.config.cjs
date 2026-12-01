const entry = process.env.FARMING_PKG_ENTRY || 'backend/farming-code-cli.js';
const workerEntry = process.env.FARMING_PKG_WORKER_ENTRY || '';
const documentWorkerEntry = process.env.FARMING_PKG_DOCUMENT_WORKER_ENTRY || '';
const usageWorkerEntry = process.env.FARMING_PKG_USAGE_WORKER_ENTRY || '';
const workspaceWorkerEntry = process.env.FARMING_PKG_WORKSPACE_WORKER_ENTRY || '';
const agyTaskReaderEntry = process.env.FARMING_PKG_AGY_TASK_READER_ENTRY || '';

module.exports = {
  name: 'farming-code',
  bin: entry,
  pkg: {
    scripts: [
      ...(process.env.FARMING_PKG_ENTRY ? [entry] : ['backend/*.js']),
      ...(documentWorkerEntry ? [documentWorkerEntry] : []),
      ...(workerEntry ? [workerEntry] : []),
      ...(usageWorkerEntry ? [usageWorkerEntry] : []),
      ...(workspaceWorkerEntry ? [workspaceWorkerEntry] : []),
      ...(agyTaskReaderEntry ? [agyTaskReaderEntry] : []),
      'extensions/browser/backend/openclaw-relay/*.cjs',
    ],
    assets: [
      'dist/**/*',
      'backend/cua-tools.json',
      'backend/data/**/*',
      'backend/farming-agent-bootstrap.md',
      'backend/vendor/usage-parsers/**/*',
      'extensions/browser/chrome-extension/**/*',
      'frontend/*.js',
      'frontend/skins/**/*',
      'frontend/vendor/**/*',
      'frontend/themes/**/*',
      'node_modules/material-icon-theme/icons/**/*.svg',
      'node_modules/@xterm/xterm/lib/xterm.js',
      'node_modules/@xterm/xterm/css/xterm.css',
      'node_modules/@xterm/addon-fit/lib/addon-fit.js',
      'node_modules/@xterm/addon-webgl/lib/addon-webgl.js',
      'node_modules/node-pty/lib/**/*.js',
      'node_modules/node-pty/package.json',
      'node_modules/node-pty/prebuilds/**/*',
    ],
    bytecode: true,
    fallbackToSource: false,
  },
};
