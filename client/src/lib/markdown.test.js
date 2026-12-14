import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseMarkdown, walkMarkdown, safeHref, markdownNodeTypes } from './markdown.js';

const ALLOWED = new Set([
  ...markdownNodeTypes().blocks,
  ...markdownNodeTypes().inline,
]);

function assertSafe(tree) {
  walkMarkdown(tree, (node) => {
    assert.ok(ALLOWED.has(node.type), `unexpected node ${node.type}`);
    assert.notStrictEqual(node.type, 'html');
    if (node.type === 'link') {
      assert.match(node.href, /^(https?:\/\/|mailto:)/i);
      assert.doesNotMatch(node.href, /^(javascript:|data:)/i);
    }
  });
}

test('bold, italics, lists, paragraphs, and https links', () => {
  const tree = parseMarkdown([
    'Here are **remote** roles for *cybersecurity*.',
    '',
    '- security analyst',
    '- SOC analyst',
    '',
    '1. Explain job 1',
    '2. Open the posting',
    '',
    'Read more at [Dice](https://www.dice.com/jobs) or https://www.linkedin.com/jobs.',
  ].join('\n'));
  assertSafe(tree);
  const types = [];
  walkMarkdown(tree, (node) => types.push(node.type));
  assert.ok(types.includes('strong'));
  assert.ok(types.includes('em'));
  assert.ok(types.includes('ul'));
  assert.ok(types.includes('ol'));
  assert.ok(types.includes('paragraph'));
  const hrefs = [];
  walkMarkdown(tree, (node) => { if (node.type === 'link') hrefs.push(node.href); });
  assert.deepStrictEqual(hrefs, ['https://www.dice.com/jobs', 'https://www.linkedin.com/jobs']);
});

test('line breaks inside a paragraph become br nodes', () => {
  const tree = parseMarkdown('First line\nSecond line');
  const types = [];
  walkMarkdown(tree, (node) => types.push(node.type));
  assert.ok(types.includes('br'));
  assert.ok(types.includes('paragraph'));
});

test('script, img onerror, and javascript URLs are not elements', () => {
  const raw = [
    'Hello <script>alert(1)</script>',
    '<img src=x onerror="alert(1)">',
    '[click](javascript:alert(1))',
    '[bad](data:text/html,<script>alert(1)</script>)',
    '<a href="https://evil.example" onclick="alert(1)">nope</a>',
  ].join('\n\n');
  const tree = parseMarkdown(raw);
  assertSafe(tree);
  const dumped = JSON.stringify(tree);
  assert.match(dumped, /<script>alert\(1\)<\/script>/);
  assert.match(dumped, /onerror/);
  assert.doesNotMatch(dumped, /"href":"javascript:/);
  assert.doesNotMatch(dumped, /"href":"data:/);
  assert.strictEqual(safeHref('javascript:alert(1)'), null);
  assert.strictEqual(safeHref('data:text/html,hi'), null);
  const hrefs = [];
  walkMarkdown(tree, (node) => { if (node.type === 'link') hrefs.push(node.href); });
  assert.deepStrictEqual(hrefs, []);
  assert.match(dumped, /javascript:alert/);
});

test('unbalanced bold markers stay text and do not throw', () => {
  const tree = parseMarkdown('**IT - remote, $70,000+** : 2 postings found**');
  assertSafe(tree);
  const dumped = JSON.stringify(tree);
  assert.match(dumped, /postings found/);
  assert.doesNotMatch(dumped, /<script/i);
});

test('the React renderer does not use dangerouslySetInnerHTML', () => {
  const src = fs.readFileSync(new URL('./MarkdownMessage.jsx', import.meta.url), 'utf8');
  assert.equal(src.includes('dangerouslySetInnerHTML'), false);
  assert.match(src, /target="_blank"/);
  assert.match(src, /rel="noopener noreferrer"/);
  assert.match(src, /case 'text'/);
  assert.match(src, /case 'link'/);
  assert.doesNotMatch(src, /innerHTML/);
});
