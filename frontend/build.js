'use strict';

const fs = require('node:fs');
const path = require('node:path');

const frontendDir = __dirname;
const outputDir = path.resolve(frontendDir, '..', 'dist');

fs.rmSync(outputDir, { recursive: true, force: true });
fs.mkdirSync(outputDir, { recursive: true });

for (const entry of fs.readdirSync(frontendDir, { withFileTypes: true })) {
  if (entry.name === 'build.js' || entry.name === 'config.js') {
    continue;
  }
  fs.cpSync(
    path.join(frontendDir, entry.name),
    path.join(outputDir, entry.name),
    { recursive: true },
  );
}

fs.writeFileSync(
  path.join(outputDir, 'config.js'),
  `'use strict';\nwindow.CAMPUS_LIBRARY_API_BASE_URL = '/api';\n`,
);

console.log('Built frontend with same-origin /api routing.');
