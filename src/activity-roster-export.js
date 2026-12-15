import { buildRosterWorkbook } from './activity-roster-xlsx.js';
import { readActivityRosterIdentities } from './activity-roster-identity.js';
import { resolveTicket, summarize } from './activity-lottery-tickets.js';

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const answerText = value => Array.isArray(value) ? value.join("、") : String(value ?? "");
const dateValue = value => value ? new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(String(value)) ? String(value) : String(value).replace(' ', 'T') + '+08:00') : null;
const timestamp = value => {
  if (!value) return "";
  // Legacy event timestamps are Taipei wall time; registrations use ISO UTC.
  const text = String(value);
  const date = dateValue(text);
  return Number.isNaN(date.getTime()) ? text : date.toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hourCycle: 'h23' });
};
const fieldKey = field => JSON.stringify([field.id, field.label, field.type]);

function actualAttendance(row) {
  if (!row.checkin_id) return '';
  try {
    const count = JSON.parse(row.checkin_payload || '{}')?.attendance_count;
    return Number.isSafeInteger(count) && count >= 1 && count <= 10000 ? count : '';
  } catch { return ''; }
}

function entriesFrom(rows) {
  return rows.map(row => {
    const schema = JSON.parse(row.schema_json), answers = JSON.parse(row.answers_json);
    if (!Array.isArray(schema?.fields) || !answers || typeof answers !== "object" || Array.isArray(answers)) throw new Error("Invalid saved registration");
    return { name: row.display_name || "LINE 會員", employeeName: row.employee_name || "", nationality: row.nationality || "",
      time: timestamp(row.created_at), createdAt: row.created_at,
      attendance: row.checkin_id ? '已簽到' : '未簽到', checkedAt: row.checkin_id ? row.checked_at || '' : '', actualCount: actualAttendance(row), fields: schema.fields,
      values: new Map(schema.fields.map(field => [fieldKey(field), Object.hasOwn(answers, field.id) ? answerText(answers[field.id]) : ""])) };
  });
}

export function csvCell(value) {
  let text = String(value ?? "");
  // Quote CSV delimiters, and neutralize spreadsheet formulas and leading-zero IDs.
  if (/^[\s\uFEFF]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text) || /^0\d/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

// Draws use the order and family sizes frozen at the first official draw.
// A current roster's row number, LINE name or updated headcount is not a ticket key.
async function attachAwards(db, eventId, rows) {
  let record;
  try {
    record = await db.prepare('SELECT state_json FROM welfare_activity_lotteries WHERE event_id=?').bind(eventId).first();
  } catch (error) {
    // Older installations without the lottery migration still have normal registrations.
    if (/no such table:\s*(?:main\.)?welfare_activity_lotteries\b/i.test(error.message)) return;
    throw error;
  }
  if (!record) return;
  const state = JSON.parse(record.state_json);
  if (!Array.isArray(state.winners)) throw new Error('Missing draw results');
  if (!state.winners.length) return;
  const { roster, mode, includeOverAttendance } = state;
  if (!Array.isArray(roster) || !['employee_only','with_family'].includes(mode)) throw new Error('Invalid draw roster');
  const { ends, people } = summarize(roster, mode, includeOverAttendance);
  const registrations = new Map(rows.map(row => [row.registration_id, row]));
  const prizes = new Map(state.prizes.map(prize => [prize.id, prize.name]));
  for (const winner of state.winners) {
    if (winner.status === 'absent') continue;
    if (!['drawn','claimed'].includes(winner.status) || !Number.isSafeInteger(winner.ticket) ||
        winner.ticket < 0 || winner.ticket >= people || !prizes.has(winner.prizeId)) throw new Error('Invalid award');
    const { registrationId, ordinal, code } = resolveTicket(roster, ends, winner.ticket);
    const row = registrations.get(registrationId);
    if (!row) throw new Error('Missing winner registration');
    (row.awards ??= []).push({
      ordinal, code, prize: prizes.get(winner.prizeId), status: winner.status === 'claimed' ? '已領獎' : '待領獎'
    });
  }
}

function awardColumns(awards = []) {
  const self = [], family = [];
  for (const award of awards) {
    const text = award.prize + '（' + award.status + '，' + award.code + '）';
    if (award.ordinal) family.push('眷屬 ' + award.ordinal + '｜' + text);
    else self.push(text);
  }
  return [self.join('、'), family.join('、')];
}

function rosterTable(rows, limit = rows.length) {
  const entries = entriesFrom(rows), columns = new Map();
  for (const entry of entries) for (const field of entry.fields) columns.set(fieldKey(field), field.label);
  const labels = [...columns.values()];
  const fixedHeaders = ["序號", "LINE 顯示名稱", "報名時間（台北）", "出席狀況", "簽到時間（臺北）", "實到人數", "名冊姓名", "國籍別"];
  const awards = rows.some(row => row.awards?.length);
  if (awards) fixedHeaders.push('本人中獎', '眷屬中獎');
  const used = new Set([...fixedHeaders, "簽到／簽名"]);
  const answerHeaders = labels.map((label, i) => {
    let unique = String(label), suffix = i + 1;
    while (used.has(unique)) unique = String(label) + '（欄位 ' + suffix++ + '）';
    used.add(unique); return unique;
  });
  const headers = [...fixedHeaders, ...answerHeaders, "簽到／簽名"];
  const lines = entries.slice(0, limit).map((entry, i) => [i + 1, entry.name, entry.time, entry.attendance, timestamp(entry.checkedAt),
    entry.actualCount, entry.employeeName, entry.nationality, ...(awards ? awardColumns(rows[i].awards) : []),
    ...[...columns.keys()].map(key => entry.values.get(key) ?? ""), ""]);
  return { headers, lines, entries };
}

export function previewActivityRoster(rows) {
  const { headers, lines } = rosterTable(rows, 20);
  return { headers, lines, total: rows.length };
}

export function buildActivityRosterCsv(rows) {
  const { headers, lines: values } = rosterTable(rows);
  const lines = [headers, ...values];
  return "\uFEFF" + lines.map(line => line.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function buildActivityRosterXlsx(rows) {
  const { headers, lines, entries } = rosterTable(rows);
  const serial = value => {
    const date = dateValue(value);
    return date && Number.isFinite(date.getTime()) ? { number: (date.getTime() + 8 * 3600000) / 86400000 + 25569, date: true } : timestamp(value);
  };
  for (let i = 0; i < lines.length; i++) {
    lines[i][0] = { number: i + 1 };
    lines[i][2] = serial(entries[i].createdAt);
    lines[i][4] = serial(entries[i].checkedAt);
    if (entries[i].actualCount !== '') lines[i][5] = { number: entries[i].actualCount };
  }
  const columnWidths = [8, 26, 26, 14, 26, 26, 36, 14];
  const winners = [];
  rows.forEach((row, i) => {
    for (const award of row.awards || []) {
      winners.push([{number:i+1}, entries[i].employeeName || entries[i].name, entries[i].name,
        award.ordinal ? '眷屬 ' + award.ordinal : '員工本人', award.prize, award.code, award.status]);
    }
  });
  const extraSheets = [];
  if (winners.length) {
    columnWidths.push(38, 60);
    extraSheets.push({ sheetName:'中獎名單', headers:['報名表序號','所屬員工','LINE 顯示名稱','中獎身分','獎項','抽獎編號','領獎狀態'],
      rows:winners, columnWidths:[16,36,26,16,36,18,16] });
  }
  return buildRosterWorkbook(headers, lines, { columnWidths, extraSheets });
}

export function buildActivityRosterPrint(event, rows) {
  const entries = entriesFrom(rows), e = escapeHtml;
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${e(event.title)}｜報名簽到表</title>
<style>
*{box-sizing:border-box}body{margin:24px auto;padding:0 16px;max-width:1000px;color:#111;background:#fff;font:14px/1.5 system-ui,sans-serif;letter-spacing:0}h1{font-size:22px;margin:0 0 8px;overflow-wrap:anywhere}p{margin:4px 0;overflow-wrap:anywhere}.toolbar{display:flex;justify-content:flex-end;margin-bottom:16px}button{font:inherit;padding:8px 16px;border:1px solid #555;border-radius:4px;background:white;cursor:pointer}.table-wrap{overflow-x:auto}table{border-collapse:collapse;width:100%;min-width:650px;table-layout:fixed;margin-top:16px}th,td{border:1px solid #555;padding:8px;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap}th{text-align:left;background:#eee}td{height:72px}.number{width:8%}.name{width:19%}.signature{width:25%}.answer{margin:0 0 4px}.time{font-size:12px;color:#444}.empty{text-align:center;height:72px}thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}
@page{size:A4 portrait;margin:12mm}@media print{body{margin:0;padding:0;max-width:none;font-size:11px}.toolbar{display:none}.table-wrap{overflow:visible}table{min-width:0}th,td{padding:6px}td{height:20mm}h1{font-size:18px}.time{font-size:10px}}
</style></head><body><div class="toolbar"><button id="print" type="button">列印／另存 PDF</button></div><h1>${e(event.title)}｜報名簽到表</h1>
<p>活動時間：${e(timestamp(event.start_at))}${event.end_at ? " ～ " + e(timestamp(event.end_at)) : ""}</p><p>地點：${e(event.location || "未設定")}</p><p>共 ${entries.length} 筆報名（每筆報名一列，含尚未核銷者）</p><p>匯出時間：${e(timestamp(new Date().toISOString()))}（台北）</p>
<div class="table-wrap"><table><thead><tr><th class="number" scope="col">序號</th><th class="name" scope="col">LINE 顯示名稱</th><th scope="col">報名自填資料</th><th scope="col">出席狀況／簽到時間（臺北）</th><th class="signature" scope="col">簽到／簽名</th></tr></thead><tbody>
${entries.map((entry, i) => `<tr><td>${i + 1}</td><td>${e(entry.name)}<div class="time">${e(entry.time)}</div></td><td>${entry.fields.filter(field => entry.values.get(fieldKey(field)) !== "").map(field => `<div class="answer"><strong>${e(field.label)}：</strong>${e(entry.values.get(fieldKey(field)))}</div>`).join("")}</td><td>${e(entry.attendance)}<div class="time">${e(timestamp(entry.checkedAt))}</div></td><td class="signature"></td></tr>`).join("") || '<tr><td class="empty" colspan="5">目前沒有報名資料</td></tr>'}
</tbody></table></div><script>document.getElementById("print").addEventListener("click",function(){window.print();});</script></body></html>`;
}

// Called only after the existing activity administrator authorization and event lookup.
export async function exportActivityRoster(db, event, format) {
  const rows = await db.prepare(`SELECT r.id AS registration_id, r.line_user_id, r.display_name, r.schema_json, r.answers_json, r.created_at, c.id AS checkin_id, c.checked_at, c.raw_payload AS checkin_payload
    FROM welfare_activity_registrations r LEFT JOIN welfare_activity_checkins c ON c.event_id=r.event_id AND c.line_user_id=r.line_user_id
    WHERE r.event_id = ? ORDER BY r.created_at ASC, r.id ASC LIMIT 10001`).bind(event.id).all();
  if (rows.results.length > 10000) return new Response(JSON.stringify({ success: false, message: "報名名冊超過 10,000 筆，請聯絡管理員分批匯出，未下載不完整名冊。" }), { status: 413, headers: { "Content-Type": "application/json;charset=UTF-8", "Cache-Control": "no-store" } });
  if (format !== 'print') {
    try { await attachAwards(db, event.id, rows.results); }
    catch {
      return Response.json({success:false, message:'無法核對此活動的中獎名單，請重新載入並確認抽獎結果。'},
        {status:503,headers:{'Cache-Control':'no-store'}});
    }
  }
  const extension = format === 'xlsx' ? 'xlsx' : format === 'csv' ? 'csv' : 'html';
  const suffix = rows.results.some(row => row.awards?.length) ? '-報名簽到表與中獎名單.' : '-報名簽到表.';
  const filename = (String(event.title).replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_").slice(0, 70) || "activity") + suffix + extension;
  let body;
  try {
    if (format === 'print') body = buildActivityRosterPrint(event, rows.results);
    else {
      const identities = await readActivityRosterIdentities(db, format === 'preview' ? rows.results.slice(0,20) : rows.results);
      const entries = rows.results.map(row => ({ ...row, ...identities.get(row.line_user_id) }));
      if (format === 'preview') return Response.json({success:true,...previewActivityRoster(entries)}, {headers:{'Cache-Control':'no-store'}});
      body = format === 'xlsx' ? buildActivityRosterXlsx(entries) : buildActivityRosterCsv(entries);
    }
  }
  catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return Response.json({ success: false, message: error.message }, { status: 413, headers: { 'Cache-Control': 'no-store' } });
  }
  return new Response(body, {
    headers: { "Content-Type": format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : format === "csv" ? "text/csv;charset=UTF-8" : "text/html;charset=UTF-8",
      "Content-Disposition": `attachment; filename="activity-roster.${extension}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
  });
}
