// Read receipts on the server without AI: Tesseract OCR (WebAssembly, runs locally,
// English data bundled in node_modules), then the app's receipt parser.
// Claude is only asked when OCR can't find a total and ANTHROPIC_API_KEY is set
// (and RECEIPT_AI isn't "off").
const path = require('path');
const os = require('os');
const FP = require('./engine');

let workerPromise = null;
let idleTimer = null;

function langPath() {
  return path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');
}

async function getWorker() {
  if (!workerPromise) {
    const { createWorker } = require('tesseract.js');
    workerPromise = createWorker('eng', 1, {
      langPath: langPath(),
      cachePath: path.join(os.tmpdir(), 'surplus-tessdata'),
      gzip: true,
      logger: () => {}
    }).catch(e => { workerPromise = null; throw e; });
  }
  // Free the ~100 MB worker after 10 idle minutes; the next receipt starts it again.
  clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => {
    const w = await workerPromise.catch(() => null);
    workerPromise = null;
    if (w) w.terminate().catch(() => {});
  }, 10 * 60 * 1000);
  if (idleTimer.unref) idleTimer.unref();
  return workerPromise;
}

async function ocrText(buffer) {
  const worker = await getWorker();
  const { data } = await worker.recognize(buffer);
  return data.text || '';
}

function aiAllowed() {
  return String(process.env.RECEIPT_AI || 'fallback').toLowerCase() !== 'off';
}

/**
 * @param {Buffer} buffer  the image
 * @param {{mediaType: string, expenses: object[], readWithClaude?: Function, ocr?: Function}} opts
 * @returns {{merchant, total, date, expenseId, confidence, via, text}}
 */
async function readReceiptSmart(buffer, { mediaType, expenses = [], readWithClaude, ocr = ocrText } = {}) {
  let local = { merchant: '', total: null, date: null, confidence: 'none' };
  let text = '';
  try {
    text = await ocr(buffer);
    local = FP.parseReceiptText(text, { dayFirst: true });
  } catch (e) {
    local.error = e.message;
  }
  const guess = FP.categorize(`${local.merchant || ''} ${text.slice(0, 600)}`, expenses);
  const result = Object.assign({}, local, { expenseId: guess ? guess.id : null, via: 'ocr', text });

  // Good enough without AI: a total on a TOTAL / AMOUNT DUE line.
  if (local.total && (local.confidence === 'high' || local.confidence === 'medium')) return result;

  if (readWithClaude && aiAllowed()) {
    try {
      const r = await readWithClaude({ data: buffer.toString('base64'), mediaType, prompt: FP.receiptPrompt(expenses, 'PHP') });
      if (r && r.total > 0) {
        return {
          merchant: r.merchant || local.merchant, total: r.total, date: r.date || local.date,
          expenseId: (r.expenseId && expenses.some(e => e.id === r.expenseId)) ? r.expenseId : result.expenseId,
          confidence: 'high', via: 'claude', text
        };
      }
    } catch (e) { /* no key, or Claude couldn't read it: keep the OCR result */ }
  }
  return result;   // may be low confidence or empty; the user confirms or edits before saving
}

// Stop the OCR worker (tests, shutdown).
async function shutdown() {
  clearTimeout(idleTimer);
  const w = workerPromise ? await workerPromise.catch(() => null) : null;
  workerPromise = null;
  if (w) await w.terminate().catch(() => {});
}

module.exports = { readReceiptSmart, ocrText, langPath, shutdown };
