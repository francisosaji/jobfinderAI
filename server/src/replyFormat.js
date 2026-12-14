'use strict';
/**
 * Keep agent replies short and balanced. Job cards render the listings;
 * a model that pastes them into one line is replaced by the tool reply.
 */

function closeUnbalancedBold(text) {
  let open = false;
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '*' && text[i + 1] === '*') {
      open = !open;
      out += '**';
      i += 1;
      continue;
    }
    out += text[i];
  }
  if (open) out += '**';
  return out;
}

function tidyAgentReply(text) {
  let s = String(text || '').replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
  s = s.replace(/\n*want me to:[\s\S]*$/i, '').trim();
  if (!s) return '';
  return closeUnbalancedBold(s);
}

function replyLooksJammed(text) {
  const s = String(text || '');
  if (!s.trim()) return false;
  const markers = s.match(/\*\*/g) || [];
  if (markers.length % 2 === 1) return true;
  if (/want me to\b/i.test(s)) return true;
  if (/postings found/i.test(s)) return true;
  if (s.length > 280 && !/\n/.test(s)) return true;
  return false;
}

/** Prefer the short tool reply when the model crammed listings into prose. */
function preferStructuredReply(modelText, toolResult) {
  const fallback = toolResult && toolResult.reply ? String(toolResult.reply) : '';
  const hasJobs = !!(toolResult && Array.isArray(toolResult.jobs) && toolResult.jobs.length);
  if (hasJobs && fallback && replyLooksJammed(modelText)) return tidyAgentReply(fallback);
  return tidyAgentReply(modelText || fallback);
}

module.exports = {
  closeUnbalancedBold,
  tidyAgentReply,
  replyLooksJammed,
  preferStructuredReply,
};
