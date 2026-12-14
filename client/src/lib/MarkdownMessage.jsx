import React from 'react';
import { parseMarkdown } from './markdown.js';

/**
 * Renders the safe markdown tree as React elements.
 * Text is always a React child, never HTML. Unknown node types are skipped.
 */
function renderNodes(nodes, keyPrefix) {
  if (!Array.isArray(nodes)) return null;
  return nodes.map((node, i) => renderNode(node, `${keyPrefix}-${i}`));
}

function renderNode(node, key) {
  if (!node || typeof node !== 'object') return null;
  switch (node.type) {
    case 'text':
      return <React.Fragment key={key}>{node.text}</React.Fragment>;
    case 'br':
      return <br key={key} />;
    case 'strong':
      return <strong key={key}>{renderNodes(node.children, key)}</strong>;
    case 'em':
      return <em key={key}>{renderNodes(node.children, key)}</em>;
    case 'link':
      return (
        <a key={key} href={node.href} target="_blank" rel="noopener noreferrer">
          {renderNodes(node.children, key)}
        </a>
      );
    case 'paragraph':
      return <p key={key} className="md-p">{renderNodes(node.children, key)}</p>;
    case 'ul':
      return <ul key={key} className="md-list">{renderNodes(node.children, key)}</ul>;
    case 'ol':
      return <ol key={key} className="md-list">{renderNodes(node.children, key)}</ol>;
    case 'li':
      return <li key={key}>{renderNodes(node.children, key)}</li>;
    default:
      return null;
  }
}

export default function MarkdownMessage({ text }) {
  const doc = parseMarkdown(text);
  return <div className="md-body">{renderNodes(doc.children, 'md')}</div>;
}
