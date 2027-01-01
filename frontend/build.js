'use strict';

const fs = require('node:fs');
const path = require('node:path');

const apiBaseUrl = process.env.API_BASE_URL;
if (!apiBaseUrl) {
  throw new Error('API_BASE_URL must be set to the deployed API origin before building the frontend.');
}

let parsedApiUrl;
try {
  parsedApiUrl = new URL(apiBaseUrl);
} catch {
  throw new Error('API_BASE_URL must be a valid HTTP(S) URL.');
}

if (!['http:', 'https:'].includes(parsedApiUrl.protocol)
  || parsedApiUrl.username
  || parsedApiUrl.password
  || parsedApiUrl.pathname !== '/'
  || parsedApiUrl.search
  || parsedApiUrl.hash) {
  throw new Error('API_BASE_URL must be an HTTP(S) origin without credentials, path, query, or fragment.');
}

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

const normalizedApiBaseUrl = parsedApiUrl.origin;
fs.writeFileSync(
  path.join(outputDir, 'config.js'),
  `'use strict';\nwindow.CAMPUS_LIBRARY_API_BASE_URL = ${JSON.stringify(normalizedApiBaseUrl)};\n`,
);

console.log(`Built frontend for ${parsedApiUrl.origin}.`);
