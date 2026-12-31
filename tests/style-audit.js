'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

assert.match(css, /TDTU HUB 1\.6\.6 — refreshed design system/, 'The refreshed design layer must be present.');
assert.match(css, /--blue:\s*#2468d7/i, 'The refreshed primary palette must be present.');
assert.match(css, /:root\[data-theme="dark"\]/, 'Dark mode tokens must remain supported.');
assert.match(css, /:focus-visible/, 'Keyboard focus indicators must be visible.');
assert.match(css, /prefers-reduced-motion:\s*reduce/, 'Reduced-motion preferences must be respected.');
assert.match(css, /max-width:\s*650px/, 'A mobile layout must be defined.');
assert.match(css, /safe-area-inset-bottom/, 'Mobile safe areas must be respected.');
assert.match(css, /\.admin-session-login/, 'Admin session layout must be styled.');
assert.match(css, /\.collection-source-result/, 'Collection diagnostics must be styled.');
assert.match(css, /\.intel-queue-item/, 'AI review queue must be styled.');
assert.match(html, /mobile-nav/, 'The mobile navigation must remain in the document.');
assert.match(html, /themeToggle/, 'Theme switching must remain available.');

const ids = [...html.matchAll(/\bid\s*=\s*['"]([^'"]+)['"]/g)].map(match => match[1]);
assert.equal(ids.length, new Set(ids).size, 'The redesign must not introduce duplicate HTML IDs.');

console.log(`TDTU HUB style audit: PASS (${css.length} CSS characters, ${ids.length} unique HTML IDs).`);
