/**
 * Safe markdown subset for agent chat: bold, italics, lists, paragraphs,
 * line breaks, and links. The result is a data tree. Callers render it as
 * React elements. This module never produces HTML and never accepts a
 * javascript: or data: URL.
 */

const BLOCK_TYPES = new Set(['doc', 'paragraph', 'ul', 'ol', 'li']);
const INLINE_TYPES = new Set(['text', 'strong', 'em', 'link', 'br']);

export function safeHref(url) {
  const raw = String(url || '').trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^mailto:/i.test(raw)) return raw;
  return null;
}

function mergeText(nodes) {
  const out = [];
  for (const node of nodes) {
    if (!node) continue;
    const prev = out[out.length - 1];
    if (node.type === 'text' && prev && prev.type === 'text') prev.text += node.text;
    else out.push(node);
  }
  return out;
}

function parseInline(text) {
  const nodes = [];
  const s = String(text || '');
  let i = 0;
  while (i < s.length) {
    if (s[i] === '\n') {
      nodes.push({ type: 'br' });
      i += 1;
      continue;
    }
    if (s.startsWith('**', i)) {
      const end = s.indexOf('**', i + 2);
      if (end === -1) {
        nodes.push({ type: 'text', text: s.slice(i) });
        break;
      }
      nodes.push({ type: 'strong', children: parseInline(s.slice(i + 2, end)) });
      i = end + 2;
      continue;
    }
    if (s[i] === '*' && s[i + 1] !== '*') {
      const end = s.indexOf('*', i + 1);
      if (end > i + 1 && !s.slice(i + 1, end).includes('\n')) {
        nodes.push({ type: 'em', children: parseInline(s.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    if (s[i] === '[') {
      const m = s.slice(i).match(/^\[([^\]\n]+)\]\(([^)\s]+)\)/);
      if (m) {
        const href = safeHref(m[2]);
        if (href) nodes.push({ type: 'link', href, children: parseInline(m[1]) });
        else nodes.push({ type: 'text', text: m[0] });
        i += m[0].length;
        continue;
      }
    }
    if ((i === 0 || /\s/.test(s[i - 1])) && /^https?:\/\//i.test(s.slice(i))) {
      const m = s.slice(i).match(/^https?:\/\/[^\s<>]+/i);
      if (m) {
        const href = m[0].replace(/[),.;]+$/, '');
        if (safeHref(href)) {
          nodes.push({ type: 'link', href, children: [{ type: 'text', text: href }] });
          i += href.length;
          continue;
        }
      }
    }
    let end = i + 1;
    while (end < s.length) {
      const ch = s[end];
      if (ch === '\n' || ch === '*' || ch === '[') break;
      if ((end === 0 || /\s/.test(s[end - 1])) && /^https?:\/\//i.test(s.slice(end))) break;
      end += 1;
    }
    nodes.push({ type: 'text', text: s.slice(i, end) });
    i = end;
  }
  return mergeText(nodes);
}

export function parseMarkdown(input) {
  const text = String(input || '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const blocks = [];
  let para = [];
  const flushPara = () => {
    if (!para.length) return;
    blocks.push({ type: 'paragraph', children: parseInline(para.join('\n')) });
    para = [];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      flushPara();
      i += 1;
      continue;
    }
    const ul = line.match(/^\s*[-*]\s+(.+)$/);
    const ol = line.match(/^\s*\d+\.\s+(.+)$/);
    if (ul || ol) {
      flushPara();
      const type = ul ? 'ul' : 'ol';
      const items = [];
      while (i < lines.length) {
        const asUl = lines[i].match(/^\s*[-*]\s+(.+)$/);
        const asOl = lines[i].match(/^\s*\d+\.\s+(.+)$/);
        if (type === 'ul' && asUl) {
          items.push({ type: 'li', children: parseInline(asUl[1]) });
          i += 1;
          continue;
        }
        if (type === 'ol' && asOl) {
          items.push({ type: 'li', children: parseInline(asOl[1]) });
          i += 1;
          continue;
        }
        break;
      }
      blocks.push({ type, children: items });
      continue;
    }
    para.push(line);
    i += 1;
  }
  flushPara();
  return { type: 'doc', children: blocks };
}

export function walkMarkdown(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  const kids = node.children;
  if (Array.isArray(kids)) {
    for (const child of kids) walkMarkdown(child, visit);
  }
}

export function markdownNodeTypes() {
  return { blocks: BLOCK_TYPES, inline: INLINE_TYPES };
}
