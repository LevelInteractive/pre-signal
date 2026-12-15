// Dependency-free behavior tests for custom resolvers. Run: npm test
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as esbuild from 'esbuild';

const dir = mkdtempSync(join(tmpdir(), 'pre-signal-test-'));
const outfile = join(dir, 'bundle.js');
await esbuild.build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  format: 'iife',
  outfile,
  define: { __VERSION__: '"test"' },
  logLevel: 'silent',
});
const bundle = readFileSync(outfile, 'utf8');

// Minimal browser stubs. Page host matches the links so built-in "outbound" resolution doesn't pre-empt custom resolvers.
let jar = '';
globalThis.window = globalThis;
globalThis.location = new URL('https://partners.example.com/');
globalThis.CustomEvent = class { constructor(n, o) { this.type = n; this.detail = o?.detail; } };
globalThis.dispatchEvent = () => true;
globalThis.document = {
  get cookie() { return jar; },
  set cookie(v) { jar = v.split(';')[0]; },
};

// PreSignal is a singleton; re-evaluating the bundle gives each test a fresh class and instance.
function setup(resolvers) {
  jar = '';
  globalThis.dataLayer = [];
  (0, eval)(bundle);
  const instance = new globalThis.PreSignal({
    cookieDomain: false,
    resolvers,
    events: {
      partner_click: { score: 5 },
      generic_click: { score: 2 },
    },
  });
  return instance;
}

function click(url) {
  globalThis.dataLayer.push({
    event: 'gtm.linkClick',
    'gtm.element': null,
    'gtm.elementUrl': url,
    'gtm.elementClasses': '',
    'gtm.elementText': 'link',
  });
}

const resolvers = {
  'gtm.linkClick': {
    partner_click: {
      url: '^partners\\.example\\.com/',
      unless: { url: '/(logout|unsubscribe)' },
    },
    generic_click: { url: 'example\\.com' },
  },
};

test('resolver matches when url matches and unless does not', () => {
  const ps = setup(resolvers);
  click('https://partners.example.com/pricing');
  assert.equal(ps.score.score, 5);
});

test('unless vetoes the resolver and evaluation falls through to the next one', () => {
  const ps = setup(resolvers);
  click('https://partners.example.com/logout');
  assert.equal(ps.score.score, 2);
});

test('keyword only in the query string does not trigger unless', () => {
  const ps = setup(resolvers);
  click('https://partners.example.com/pricing?next=/logout');
  assert.equal(ps.score.score, 5);
});

test('url criterion ignores protocol, so ^host anchor works for http too', () => {
  const ps = setup(resolvers);
  click('http://partners.example.com/pricing');
  assert.equal(ps.score.score, 5);
});
