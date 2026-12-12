/**
 * The trading client is parked.
 *
 * The user's GUI-driving client (`D:\Projects\quant\trader`) is unreliable right
 * now: it pops a verification dialog it does not handle, and every attempt costs
 * ~a minute of the user's desktop while it clicks around their screen. So the desk
 * treats it as unavailable and says so, everywhere, once — rather than retrying.
 *
 * One switch brings it back: `client.enabled = true` in the plugin config, after
 * the user has fixed the client. Until then:
 *
 *   - no read, no sync, no write, ever
 *   - the desk keeps trading on its own paper book (`mode: simulated`)
 *   - the UI shows 已停用 rather than a spinner that never ends
 *
 * This module owns that decision, so no other file can accidentally bypass it.
 */

/** Why the client is off. Shown to the user verbatim. */
export const PARKED_REASON = '交易客户端暂时停用：它有未处理的验证码弹窗，每次读取都在驱动桌面。修好后把 client.enabled 打开即可。';

export const PARKED = Object.freeze({
  ok: false,
  code: 'E_CLIENT_PARKED',
  message: PARKED_REASON,
});

/** Every entry point asks this first. `enabled` defaults to false, on purpose. */
export function clientEnabled(config) {
  return config?.enabled === true;
}

/**
 * Wrap a client function so a parked client short-circuits before touching
 * anything: no subprocess, no window activation, no wait.
 */
export function whenEnabled(config, fn) {
  return async (...args) => {
    if (!clientEnabled(config)) return { ...PARKED };
    return fn(...args);
  };
}
