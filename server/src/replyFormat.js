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

function stripCredits(text, intent) {
  if (intent === 'credits') return String(text || '');
  return String(text || '')
    .replace(/[^\n]*\b(\d+\s+credits?|credit packs?|starter pack|\$19\b|\$49\b|\$99\b)\b[^\n]*/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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

/** Job cards already list the postings. The bubble stays a one-line intro. */
function preferStructuredReply(modelText, toolResult) {
  const fallback = toolResult && toolResult.reply ? String(toolResult.reply) : '';
  const hasJobs = !!(toolResult && Array.isArray(toolResult.jobs) && toolResult.jobs.length);
  const intent = toolResult && toolResult.intent;
  const cards = hasJobs && fallback && (!intent || intent === 'search' || intent === 'show_results' || intent === 'refine');
  if (cards || (hasJobs && fallback && replyLooksJammed(modelText))) return tidyAgentReply(fallback);
  return tidyAgentReply(stripCredits(modelText || fallback, intent));
}

module.exports = {
  closeUnbalancedBold,
  tidyAgentReply,
  stripCredits,
  replyLooksJammed,
  preferStructuredReply,
};
