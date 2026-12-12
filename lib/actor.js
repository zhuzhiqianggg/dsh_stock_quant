/**
 * Who is asking?
 *
 * The human signature is the one decision an agent must never be able to make,
 * but the guard must still let the desk UI through. The host's trust fence
 * already authenticated the browser (the route is `auth: 'required'`), so the
 * question is only which caller is on the other end of an authenticated request.
 *
 *   - the desk UI sends `x-quant-desk: ui` (a custom header, which a browser will
 *     not attach cross-origin without a preflight, and a fetch from another page
 *     cannot set on a simple request)
 *   - everything else — the agent tool, a script, any other plugin — is not UI
 *
 * This is not a security boundary against a hostile same-origin script, and it
 * is not meant to be: it is a boundary against an agent quietly signing for the
 * human, which is the failure mode that matters here.
 */
export const UI_HEADER = 'x-quant-desk';

export function resolveActor(headers) {
  const raw = headers?.[UI_HEADER] ?? headers?.[UI_HEADER.toUpperCase()];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value === 'string' && value.toLowerCase() === 'ui') return 'human';
  return 'ui';
}
