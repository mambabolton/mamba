export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
export const error = (code, status, extra = {}) => json({ error: code, ...extra }, status);

export async function hashCode(code) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code.trim().toUpperCase()));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const bearer = (request) => /^Bearer (.{8,128})$/.exec(request.headers.get('authorization') ?? '')?.[1];

/** 活動以台灣日期計算，整日開放。 */
export const taipeiDate = (date) => new Date(+date + 8 * 3_600_000).toISOString().slice(0, 10);
