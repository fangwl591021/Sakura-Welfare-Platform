import { activityEmployeeWriteGuard, canRegisterForActivity, isRestrictedActivity, readActivityEmployeeNo } from './activity-audience.js';
export { canRegisterForActivity } from './activity-audience.js';
import { generateActivityForm, normalizeActivityForm, validateActivityAnswers } from "./activity-form-schema.js";
import { ACTIVITY_IMPORT_BODY_LIMIT, validateActivityImportFile, extractActivityImport } from "./activity-import.js";
import { extractActivityPdf } from "./activity-pdf-upload.js";
import { localizeActivityData } from "./activity-translation.js";
import { exportActivityRoster } from "./activity-roster-export.js";
import { readActivityPartyTotals, readActivityRosterPage } from "./activity-roster-identity.js";
import { registrationWindowState, REGISTRATION_WINDOW_MESSAGES } from "./activity-registration-window.js";
import { cancelActivityRegistrations, readRegistrationCancellationRevision } from "./activity-registration-cancellation.js";
import { clubRegistrationPolicy } from "./club-activity-policy.js";
import { EmployeeBindingAccessError } from "./employee-binding-auto-sync.js";
import { registrationEditState, updateOwnActivityRegistration } from "./activity-registration-edit.js";
import {editorRole,editorCanReadEvent} from './editor-access.js';
import { readActivityRosterPrefill, applyActivityRosterPrefill } from './activity-roster-prefill.js';
import { handleMyActivityRegistrations } from './activity-self-service.js';
import { manualRosterProof } from './activity-manual-roster.js';
import { readActivityAttendanceCandidate, commitActivityAttendance, registeredPartyCount, MAX_ACTIVITY_ATTENDANCE } from './activity-attendance-service.js';

const latestFormSql = `SELECT * FROM welfare_activity_forms WHERE event_id = ? ORDER BY revision DESC LIMIT 1`;
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json;charset=UTF-8", "Cache-Control": "no-store" }
});
const denied = () => json({ success: false, message: "無權限，請使用已授權帳號登入。" }, 403);
const bearer = request => (request.headers.get("Authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1].trim() || "";

export async function authorizeActivityFormAdmin(request, db, env, deps) {
  const path=new URL(request.url).pathname;
  const clubDomain=path==='/admin-api/clubs'||path==='/admin-api/club-media'||path.startsWith('/club-media/');
  const editorActor=(role,id)=>editorRole(role)&&role!=='welfare_editor'&&(!clubDomain||role==='club_editor')?'editor:'+role+':'+id:null;
  const token = bearer(request);
  if (token) {
    const auth = await deps.requireAdmin({ sessionToken: token }, db);
    if (auth?.ok && auth.user?.role === "admin") return "admin:" + auth.user.id;
    if(auth?.ok&&editorRole(auth.user?.role))return editorActor(auth.user.role,auth.user.id);
  }
  const identity = await deps.verifyLine(env, request.headers.get("X-Line-Id-Token"));
  if (!identity?.lineUserId) return null;
  const row = await deps.findAdmin(db, identity.lineUserId);
  if (!row || Number(row.active) !== 1) return null;
  if(editorRole(row.role))return editorActor(row.role,identity.lineUserId);
  // Existing whitelist rules treat an empty module list as full access.
  const modules = (String(row.allowed_modules || "").trim() || "*").split(",").map(v => v.trim());
  if (!modules.some(v => ["*","activity-calendar","activity-checkin","activities",...(clubDomain?["clubs"]:[])].includes(v))) return null;
  return "line:" + identity.lineUserId;
}

function publicEvent(row) {
  return { id: row.id, title: row.title, description: row.description, location: row.location,
    start_at: row.start_at, end_at: row.end_at, cover_image_url: row.cover_image_url || "",
    ...(isRestrictedActivity(row.audience_scope) && row.cover_image_key?.startsWith("workspace/activity/") ? { private_cover: true } : {}),
    registration_start_at: row.registration_start_at || "", registration_end_at: row.registration_end_at || "" };
}

function ownRegistration(row) {
  if (!row) return null;
  return { id: row.id, form_revision: row.form_revision, schema: JSON.parse(row.schema_json),
    answers: JSON.parse(row.answers_json), created_at: row.created_at };
}

function attendanceCountFromPayload(payload) {
  try { const n=JSON.parse(payload||'{}').attendance_count; return Number.isSafeInteger(n)&&n>=1&&n<=10000?n:null; } catch { return null; }
}

async function readBody(request, limit = 65000) {
  if (Number(request.headers.get("Content-Length") || 0) > limit) throw new Error("資料超過大小限制。");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("缺少資料。");
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new Error("資料超過大小限制。"); }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.length; }
  try {
    const data = JSON.parse(new TextDecoder().decode(all));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid body");
    return data;
  }
  catch { throw new Error("資料格式不正確。"); }
}

const invalid = message => json({ success: false, message }, 400);
const conflict = () => json({ success: false, message: "欄位版本已更新，請重新載入後再確認。" }, 409);

async function activityImportRequest(request, env, deps) {
  if (!await authorizeActivityFormAdmin(request, env.DB, env, deps)) return denied();
  const isPdf = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() === "application/pdf";
  let file;
  try { if (!isPdf) file = validateActivityImportFile((await readBody(request, ACTIVITY_IMPORT_BODY_LIMIT)).file); }
  catch (error) { return invalid(error.message); }
  try {
    const result = isPdf ? await extractActivityPdf(request, env, deps.callAiContent, deps.fetchAiFile)
      : await extractActivityImport(env, file, deps.callAiContent);
    return json({ success: true, ...result });
  } catch (error) {
    if (isPdf && [400, 413].includes(error.status)) return json({ success: false, message: error.message }, error.status);
    const timeout = ["TimeoutError", "AbortError"].includes(error.name);
    return json({ success: false, message: timeout ? "AI 辨識逾時，原表單未變更，請稍後重試。"
      : "無法辨識活動資料，請提供清晰的單一活動 DM／PDF，或稍後重試。原表單未變更。" }, 502);
  }
}

async function adminRequest(request, env, deps) {
  const db = env.DB;
  const url = new URL(request.url);
  const actor = await authorizeActivityFormAdmin(request, db, env, deps);
  if (!actor) return denied();
  let body = {};
  if (request.method === "POST") {
    try { body = await readBody(request); } catch (error) { return invalid(error.message); }
  }
  const eventId = request.method === "GET" ? new URL(request.url).searchParams.get("event_id") : body.event_id;
  if (typeof eventId !== "string" || !eventId || eventId.length > 100) return invalid("請先儲存並選取活動。");
  if(!await editorCanReadEvent(db,actor,eventId))return denied();
  const event = await db.prepare("SELECT id, title, start_at, end_at, location FROM welfare_activity_events WHERE id = ?").bind(eventId).first();
  if (!event) return json({ success: false, message: "找不到活動。" }, 404);
  const canManuallyCheckIn = async () => !actor.startsWith("line:") || (await deps.findAdmin(db, actor.slice(5)))?.role === "admin";
  if (request.method === "POST" && body.action === "manual_checkin") {
    if ((request.headers.has("Origin") && request.headers.get("Origin") !== url.origin) || request.headers.get("Sec-Fetch-Site") === "cross-site") return denied();
    if (!await canManuallyCheckIn()) return denied();
    if (body.confirmed !== true || typeof body.registration_id !== "string" || !body.registration_id || body.registration_id.length > 100) return invalid("請先核對報名資料並確認簽到。");
    const target = await db.prepare("SELECT line_user_id FROM welfare_activity_registrations WHERE event_id=? AND id=?").bind(eventId, body.registration_id).first();
    if (!target) return json({ success: false, message: "找不到此活動的報名紀錄，請重新整理名單。" }, 404);
    const candidate = await readActivityAttendanceCandidate(db, eventId, target.line_user_id, Date.now(), manualRosterProof);
    if (candidate.code === "denied") {
      const member = await db.prepare("SELECT member_type, status, bind_status FROM welfare_members WHERE line_user_id=?").bind(target.line_user_id).first();
      const bound = member?.status === 'active' && member?.bind_status === 'bound';
      return json({ success:false, code:candidate.code, message: bound
        ? "已找到報名紀錄，但此帳號的身分或工號不符合活動的對象設定。請核對活動可見對象與員工名冊。"
        : "此 LINE 帳號尚無有效員工綁定，報名資料也未通過員工名冊核對。請核對報名姓名、工號與綁定狀態。" }, 409);
    }
    if (!candidate.success) return json(candidate, 409);
    if (candidate.registration.id !== body.registration_id) return invalid("報名資料已更新，請重新整理名單。");
    if (candidate.cardProof && body.employee_card_checked === true &&
      (candidate.cardProof.no !== body.card_employee_no || candidate.cardProof.name !== body.card_employee_name))
      return invalid("畫面上的姓名或工號與報名名冊不一致，請重新整理名單。");
    const count = body.attendance_count;
    if (!candidate.previous) {
      const party = registeredPartyCount(candidate.registration, true);
      const allowOver = candidate.event.allow_attendance_over_registration === 1;
      if (!allowOver && ["ambiguous", "invalid"].includes(party.kind)) return invalid("無法確認報名人數，請先核對報名表。");
      const limit = allowOver ? MAX_ACTIVITY_ATTENDANCE : party.count ?? 1;
      if (!Number.isSafeInteger(count) || count < 1 || count > limit) return invalid("實到人數須為 1 至 " + limit + " 人。");
    }
    const result = await commitActivityAttendance(db, candidate, { actor, source: "activity_admin_manual", attendanceCount: count, cardChecked:body.employee_card_checked===true });
    return json(result, result.success ? 200 : 409);
  }
  if (request.method === "POST" && ["cancel_registration", "cancel_all_registrations"].includes(body.action)) {
    if (request.headers.get("Origin") && request.headers.get("Origin") !== url.origin) return denied();
    return cancelActivityRegistrations(db, event, actor, body);
  }
  if (request.method === "GET" && url.searchParams.has("export")) {
    const format = url.searchParams.get("export");
    if (!["xlsx", "csv", "print", "preview"].includes(format)) return json({ success: false, message: "不支援的名冊格式。" }, 400);
    return exportActivityRoster(db, event, format);
  }
  if (request.method === "POST" && body.action === "generate") {
    try {
      return json({ success: true, ...await generateActivityForm(env, body.requirements, deps.callAi) });
    } catch (error) {
      const message = error.name === "TimeoutError" || error.name === "AbortError"
        ? "AI 生成逾時，請稍後重試；目前草稿已保留。"
        : "AI 暫時無法產生有效欄位，請確認需求或使用手動新增。";
      return json({ success: false, message }, 502);
    }
  }
  const current = await db.prepare(latestFormSql).bind(eventId).first();
  if (request.method === "GET") {
    const requestedPage = Number(url.searchParams.get('roster_page') || 1);
    if (!Number.isSafeInteger(requestedPage) || requestedPage < 1) return invalid('報名名單頁碼無效。');
    const keyword = (url.searchParams.get('roster_keyword') || '').trim();
    if (keyword.length > 100) return invalid('姓名或工號搜尋最多 100 字。');
    const partyTotals = await readActivityPartyTotals(db, eventId);
    const total = partyTotals.registrations, checkedIn = partyTotals.checkedIn;
    const roster = await readActivityRosterPage(db, eventId, keyword, requestedPage, total);
    return json({ success: true, event, revision: current?.revision || 0, can_manual_checkin: await canManuallyCheckIn(),
      schema: current ? JSON.parse(current.schema_json) : { version: 1, fields: [], rules: [] },
      registration_count: total, checked_in_count: checkedIn, not_checked_in_count: total - checkedIn,
      attendance_people: partyTotals.total.arrived, attendance_unknown: partyTotals.missingArrived, party_totals:partyTotals,
      roster_page: roster.page, roster_pages: roster.pages, roster_page_size: roster.pageSize, roster_match_count: roster.matchCount,
      roster_revision: await readRegistrationCancellationRevision(db, eventId),
      registrations: roster.rows.map(row => ({ ...ownRegistration(row), display_name: row.display_name,
        registered_count: registeredPartyCount(row, true).count ?? null,
        ...(row.employee_name !== undefined ? { employee_name: row.employee_name, nationality: row.nationality } : {}),
        ...(row.employee_no ? { employee_no: row.employee_no } : {}),
        ...(row.recorded_employee_name ? { recorded_employee_name: row.recorded_employee_name } : {}),
        checked_in: Boolean(row.checkin_id), checked_at: row.checkin_id ? row.checked_at || '' : '', attendance_count: row.checkin_id ? attendanceCountFromPayload(row.checkin_payload) : null })) });
  }
  if (body.action !== "save" || body.confirmed !== true) return invalid("請預覽並確認儲存報名欄位。");
  let schema;
  try { schema = normalizeActivityForm(body.schema); } catch (error) { return invalid(error.message); }
  if (!schema.fields.length) return invalid("至少需要一個報名欄位。");
  if (!Number.isSafeInteger(body.revision) || body.revision !== (current?.revision || 0)) return conflict();
  const revision = body.revision + 1;
  // The conditional INSERT makes revision checks atomic across concurrent editors.
  const saved = await db.prepare(`INSERT INTO welfare_activity_forms(event_id, revision, schema_json, created_by, created_at)
    SELECT ?, ?, ?, ?, ? WHERE EXISTS(SELECT 1 FROM welfare_activity_events WHERE id = ?)
    AND COALESCE((SELECT MAX(revision) FROM welfare_activity_forms WHERE event_id = ?), 0) = ?
    ON CONFLICT(event_id, revision) DO NOTHING`).bind(eventId, revision, JSON.stringify(schema), actor,
    new Date().toISOString(), eventId, eventId, body.revision).run();
  if (!saved.meta?.changes) return conflict();
  return json({ success: true, schema, revision, message: "報名欄位已儲存。" });
}

async function registrationRequest(request, env, deps) {
  const identity = await deps.verifyLine(env, bearer(request));
  if (!identity?.lineUserId) return denied();
  await deps.ensureEmployeeBinding?.(identity.lineUserId);
  const db = env.DB;
  const member = await db.prepare("SELECT member_type, status, bind_status, employee_no, line_user_id FROM welfare_members WHERE line_user_id = ? LIMIT 1")
    .bind(identity.lineUserId).first();
  const clubPolicy = await clubRegistrationPolicy(db);
  let body = {};
  if (request.method === "POST") {
    try { body = await readBody(request); } catch (error) { return invalid(error.message); }
  }
  const eventId = request.method === "GET" ? new URL(request.url).searchParams.get("event_id") : body.event_id;
  if (!eventId && request.method === "GET") {
    const rows = await db.prepare(`SELECT e.* FROM welfare_activity_events e WHERE status = 'active'
      AND EXISTS(SELECT 1 FROM welfare_activity_forms f WHERE f.event_id = e.id) ORDER BY start_at LIMIT 100`).all();
    const employeeNo = rows.results?.some(event => isRestrictedActivity(event.audience_scope)) ? await readActivityEmployeeNo(db, identity.lineUserId) : null;
    const events = (rows.results || []).flatMap(event => {
      const state = registrationWindowState(event);
      if (!["open", "not_started"].includes(state) || !canRegisterForActivity(event, member, employeeNo) || clubPolicy.announcements.has(event.id)) return [];
      return [{ ...publicEvent(event), registration_state: state }];
    });
    return json({ success: true, events });
  }
  if (typeof eventId !== "string" || !eventId || eventId.length > 100) return invalid("請選取活動。");
  const event = await db.prepare("SELECT * FROM welfare_activity_events WHERE id = ?").bind(eventId).first();
  if (!event) return denied();
  const employeeNo = isRestrictedActivity(event.audience_scope) ? await readActivityEmployeeNo(db, identity.lineUserId) : null;
  if (!canRegisterForActivity(event, member, employeeNo)) return denied();
  const ownSql = "SELECT * FROM welfare_activity_registrations WHERE event_id = ? AND line_user_id = ?";
  const existing = await db.prepare(ownSql).bind(eventId, identity.lineUserId).first();
  if (existing) {
    const edit=await registrationEditState(db,event,existing,clubPolicy);
    if(request.method==='POST' && body.action==='update_registration') {
      if(request.headers.get('Origin') && request.headers.get('Origin')!==new URL(request.url).origin)return denied();
      const result=await updateOwnActivityRegistration(db,event,member,existing,body,clubPolicy,edit,employeeNo);
      if(!result.success)return json({success:false,message:result.message},result.status);
      const updated=await registrationEditState(db,event,result.row,clubPolicy);
      return json({success:true,event:publicEvent(event),registration:ownRegistration(result.row),can_edit:updated.can_edit,
        edit_revision:updated.edit_revision,updated:true,replayed:!!result.replayed,message:'報名修改已儲存。'});
    }
    return json({ success:true,event:publicEvent(event),registration:ownRegistration(existing),can_edit:edit.can_edit,
      edit_revision:edit.edit_revision,edit_block_reason:edit.edit_block_reason,message:'您已完成報名。' });
  }
  if(request.method==='POST' && body.action==='update_registration')return json({success:false,message:'此報名已取消或不存在，請重新載入。'},409);
  if (clubPolicy.announcements.has(eventId)) {
    return request.method === "GET" ? json({ success: true, event: publicEvent(event), registrationState: "not_started" }) : invalid(REGISTRATION_WINDOW_MESSAGES.unavailable);
  }
  const windowState = registrationWindowState(event);
  if (windowState !== "open") {
    if (request.method === "GET" && ["not_started", "closed"].includes(windowState)) {
      return json({ success: true, event: publicEvent(event), registrationState: windowState });
    }
    return invalid(REGISTRATION_WINDOW_MESSAGES[windowState]);
  }
  const form = await db.prepare(latestFormSql).bind(eventId).first();
  if (!form) return invalid("此活動尚未設定報名欄位。");
  const schema = JSON.parse(form.schema_json);
  if (request.method === "GET") {
    const prefill = await readActivityRosterPrefill(db, member, schema);
    return json({ success: true, event: publicEvent(event), schema, revision: form.revision, prefill });
  }
  if (body.revision !== form.revision) return conflict();
  const prefill = await readActivityRosterPrefill(db, member, schema);
  let answers;
  try { answers = validateActivityAnswers(schema, applyActivityRosterPrefill(body.answers, prefill)); } catch (error) { return invalid(error.message); }
  const guard = activityEmployeeWriteGuard(event, identity.lineUserId, employeeNo);
  await db.prepare(`INSERT INTO welfare_activity_registrations
    (id, event_id, line_user_id, display_name, form_revision, schema_json, answers_json, created_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?
    WHERE (SELECT MAX(revision) FROM welfare_activity_forms WHERE event_id = ?) = ?
    AND EXISTS(SELECT 1 FROM welfare_activity_events WHERE id = ? AND status = 'active' AND audience_scope IS ? AND end_at IS ?
      AND registration_start_at IS ? AND registration_end_at IS ?
      AND (registration_start_at = '' OR julianday(registration_start_at, '-8 hours') <= julianday('now'))
      AND (registration_end_at = '' OR julianday(registration_end_at, '-8 hours') > julianday('now')))${clubPolicy.sql}${guard.sql}
    ON CONFLICT(event_id, line_user_id) DO NOTHING`).bind(crypto.randomUUID(), eventId, identity.lineUserId,
    identity.displayName || "", form.revision, JSON.stringify(schema), JSON.stringify(answers),
    new Date().toISOString(), eventId, form.revision, eventId, event.audience_scope, event.end_at,
    event.registration_start_at, event.registration_end_at, ...(clubPolicy.sql ? [eventId] : []), ...guard.params).run();
  const saved = await db.prepare(ownSql).bind(eventId, identity.lineUserId).first();
  if (!saved) {
    const current = await db.prepare("SELECT * FROM welfare_activity_events WHERE id = ?").bind(eventId).first();
    if (!current || !canRegisterForActivity(current, member, isRestrictedActivity(current.audience_scope) ? await readActivityEmployeeNo(db, identity.lineUserId) : null)) return denied();
    const state = registrationWindowState(current);
    return state !== "open" ? invalid(REGISTRATION_WINDOW_MESSAGES[state]) : conflict();
  }
  const edit=await registrationEditState(db,event,saved,clubPolicy);
  return json({ success:true,event:publicEvent(event),registration:ownRegistration(saved),can_edit:edit.can_edit,edit_revision:edit.edit_revision,message:'報名完成。' });
}

export async function handleActivityFormRequest(request, env, deps) {
  if (new URL(request.url).pathname === '/api/my-activity-registrations') return handleMyActivityRegistrations(request, env, deps);
  const path = new URL(request.url).pathname;
  if (!["/admin-api/activity-form", "/api/activity-registration", "/admin-api/activity-import"].includes(path)) return null;
  if (!["GET", "POST"].includes(request.method)) return json({ success: false, message: "不支援的操作。" }, 405);
  if (path === "/admin-api/activity-import" && request.method !== "POST") return json({ success: false, message: "請使用檔案匯入。" }, 405);
  try {
    if (!env.DB) throw new Error("DB unavailable");
    if (path === "/admin-api/activity-import") return await activityImportRequest(request, env, deps);
    const response = await (path === "/admin-api/activity-form" ? adminRequest : registrationRequest)(request, env, deps);
    // Translation only sees the already-authorized GET result. It never affects canonical answers or writes.
    if (path === "/api/activity-registration" && request.method === "GET" && response.ok) {
      const url = new URL(request.url);
      return json(await localizeActivityData(await response.json(), url.searchParams.get("lang"), env, deps.callAi,
        { origin: url.origin, ...(deps.translationCache ? { cache: deps.translationCache } : {}) }));
    }
    return response;
  } catch (error) {
    // Do not return SQL, credentials, identity records or provider errors to clients.
    if (error instanceof EmployeeBindingAccessError) return json({ success:false,code:error.code,message:error.message,retryable:error.status===503 },error.status);
    return json({ success: false, message: "報名欄位服務暫時無法使用，請稍後再試或聯絡管理員。" }, 503);
  }
}
