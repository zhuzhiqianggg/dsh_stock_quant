import { textFromSettled } from './text.js';

/**
 * After `activation.result` settles, the copy of that value the activation object
 * still holds may not be the settled one (the shipped helper re-inspects
 * `activation.result`, which then still looks pending). Callers pass the settled
 * value back in so the fast path can finish instead of falling through to the
 * 180-second event poll.
 */
export function settledText(activation, settled) {
  for (const source of [settled, activation?.result, activation]) {
    if (source === null || source === undefined) continue;
    // Strings pass straight through; objects go through the block extractor,
    // because the measured shape is { output: [{ type: 'text', text }] }.
    const text = typeof source === 'string' ? source : textFromSettled(source);
    if (text !== '') return text;
  }
  return '';
}
