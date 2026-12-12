/**
 * The assistant text out of a settled `activation.result`.
 *
 * Grounded on what the host actually returns (measured 2026-12-12):
 *   { output: [ { type: 'text', text: '…' } ], stopReason: 'completed' }
 *
 * `output` may also arrive as a bare string, or the whole value may be a string.
 * Everything else is treated as "no text" rather than guessed at.
 */
export function textFromSettled(settled) {
  if (settled === null || settled === undefined) return '';
  if (typeof settled === 'string') return settled;
  if (typeof settled !== 'object') return '';

  const fromBlocks = (value) => {
    if (typeof value === 'string') return value;
    if (!Array.isArray(value)) return '';
    return value
      .map((block) => {
        if (typeof block === 'string') return block;
        if (block !== null && typeof block === 'object' && typeof block.text === 'string') return block.text;
        return '';
      })
      .filter((piece) => piece !== '')
      .join('\n');
  };

  for (const key of ['output', 'content', 'lastAssistantMessage', 'text', 'message']) {
    try {
      const text = fromBlocks(settled[key]);
      if (text !== '') return text;
    } catch {
      // an unreadable field is not text
    }
  }
  return '';
}
