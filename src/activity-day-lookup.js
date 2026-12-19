import { readAttendanceStatus, readActivityPartyTotals } from './activity-roster-identity.js';

export const lookupPath = '/activity-attendance-lookup';
const eventId = '38693bdb-8a14-44f3-b48a-2a2ae295df11';
const start = Date.parse('2026-12-19T00:00:00+08:00');
export const cutoff = Date.parse('2026-12-19T18:00:00+08:00');
export const lookupOpen = (now = Date.now()) => now >= start && now < cutoff;

export function isLookupEvent(event, now = Date.now()) {
  return lookupOpen(now) && event?.type === 'message' && event.message?.type === 'text'
    && event.source?.type === 'user' && Boolean(event.source.userId && event.replyToken)
    && String(event.message.text || '').trim().toLowerCase() === 'ss';
}

export function lookupMessage(link) {
  return { type: 'flex', altText: '櫻Joy聖誕夜｜活動出席查詢', contents: {
    type: 'bubble',
    body: { type: 'box', layout: 'vertical', spacing: 'md', contents: [
      { type: 'text', text: '櫻Joy聖誕夜', size: 'xl', weight: 'bold', wrap: true },
      { type: 'text', text: '輸入部分中文姓名、外籍本名或完整工號，即可查詢報名與簽到狀態。今天 18:00 截止。', wrap: true, size: 'sm', color: '#485870' }
    ] },
    footer: { type: 'box', layout: 'vertical', contents: [
      { type: 'button', style: 'primary', action: { type: 'uri', label: '活動出席查詢', uri: link(lookupPath) } }
    ] }
  } };
}

// Best-effort burst limit per verified LINE user in this Worker isolate. No lookup history.
const counters = new Map();
function limited(uid, now) {
  const minute = Math.floor(now / 60000);
  const last = counters.get(uid);
  if (last?.minute === minute) return ++last.count > 20;
  if (counters.size >= 2048) counters.delete(counters.keys().next().value);
  counters.set(uid, { minute, count: 1 });
  return false;
}

export async function queryAttendance(request, env, verifyLine, clock = Date.now) {
  const send = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
  const expired = () => send({ message: '活動出席查詢已結束。' }, 410);
  if (!lookupOpen(clock())) return expired();
  if (request.method !== 'POST') return send({ message: '請從 LINE 開啟查詢。' }, 405);
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return send({ message: '來源不符。' }, 403);
  const token = request.headers.get('X-Line-Id-Token');
  if (!token || token.length > 8192) return send({ message: '請從 LINE 重新開啟查詢。' }, 401);
  const body = await request.json().catch(() => null);
  const summary = body?.action === 'summary';
  const keyword = typeof body?.keyword === 'string' ? body.keyword.trim() : '';
  if (!summary && (!keyword || keyword.length > 100 || /[\u0000-\u001f]/.test(keyword)))
    return send({ message: '請輸入部分姓名或完整工號，最多 100 字。' }, 400);
  try {
    const user = await verifyLine(env, token);
    if (!user?.lineUserId) return send({ message: '無法確認 LINE 身分，請從聊天室重新開啟。' }, 401);
    if (!lookupOpen(clock())) return expired();
    if (limited((summary ? 'summary:' : 'search:') + user.lineUserId, clock())) return send({ message: '查詢次數過多，請稍後再試。' }, 429);
    const event = await env.DB.prepare("SELECT id FROM welfare_activity_events WHERE id=? AND status='active' AND substr(start_at,1,10)='2026-12-19'").bind(eventId).first();
    if (!event) return send({ message: '目前未開放查詢。' }, 404);
    const result = summary ? await readActivityPartyTotals(env.DB, event.id) : await readAttendanceStatus(env.DB, event.id, keyword);
    return lookupOpen(clock()) ? send(result) : expired();
  } catch {
    return send({ message: '暫時無法查詢，請稍後再試。' }, 503);
  }
}
