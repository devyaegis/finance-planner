// Read a receipt photo with Claude. Optional: only used when ANTHROPIC_API_KEY is set.
const Anthropic = require('@anthropic-ai/sdk');

const MEDIA = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
let client = null;

function available() {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

// Accept a JSON object even if the model wraps it in a sentence or a code fence.
function parseJsonLoose(text) {
  const t = String(text || '').trim();
  try { return JSON.parse(t); } catch (e) { /* keep looking */ }
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) { try { return JSON.parse(fence[1]); } catch (e) { /* keep looking */ } }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error('no JSON in reply');
}

class ReceiptError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/**
 * @param {{data: string, mediaType: string, prompt: string}} input  base64 image
 * @returns {Promise<{merchant, date, total, currency, expenseId, items}>}
 */
async function readReceipt({ data, mediaType, prompt }) {
  if (!available()) throw new ReceiptError('no_key', 'Receipt reading needs ANTHROPIC_API_KEY on the bot.');
  if (!MEDIA.includes(mediaType)) throw new ReceiptError('bad_type', 'Send a JPEG, PNG, WebP or GIF photo.');
  client = client || new Anthropic();
  try {
    const res = await client.beta.messages.create({
      model: process.env.CLAUDE_MODEL || 'claude-opus-5-5',
      max_tokens: 16000,
      output_config: { effort: 'low' },          // reading a receipt needs little deliberation
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',                      // if a safety check declines, retry on a fallback model
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data } },
          { type: 'text', text: prompt }
        ]
      }]
    });
    if (res.stop_reason === 'refusal') throw new ReceiptError('refused', 'Claude declined to read this image.');
    const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
    const out = parseJsonLoose(text);
    if (out && out.total != null) out.total = Math.round(parseFloat(out.total) * 100) / 100;
    return out;
  } catch (e) {
    if (e instanceof ReceiptError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new ReceiptError('auth', 'The bot\'s ANTHROPIC_API_KEY was rejected.');
    if (e instanceof Anthropic.RateLimitError) throw new ReceiptError('rate_limited', 'Too many receipts at once; try again in a minute.');
    if (e instanceof Anthropic.BadRequestError) throw new ReceiptError('bad_request', 'Claude could not use that image.');
    if (e instanceof Anthropic.APIError) throw new ReceiptError('api', `Claude API error ${e.status}.`);
    if (e instanceof SyntaxError || /JSON/.test(e.message)) throw new ReceiptError('unreadable', 'Could not read a total from that photo.');
    throw new ReceiptError('network', 'Could not reach the Claude API.');
  }
}

module.exports = { readReceipt, available, parseJsonLoose, ReceiptError, MEDIA };
