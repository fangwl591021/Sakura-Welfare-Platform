import { activityScopeSql, readBoundedAdminJson } from './editor-access.js';
import { normalizeActivityForm, validateActivityAnswers } from './activity-form-schema.js';
import { MAX_ACTIVITY_ATTENDANCE, registeredPartyCount } from './activity-attendance-service.js';
import { previewActivityRoster, buildActivityRosterCsv, buildActivityRosterXlsx } from './activity-roster-export.js';
import qrcode from './vendor/qrcode-generator.mjs';

const headers = { 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' };
const fail = (message, status=400) => Response.json({success:false,message},{headers,status});
const defaultTitle = '櫻Joy聖誕夜｜愛麗絲怪獸飛龍夢遊仙境聖誕派對';

// The QR identifies a template, never an attendee, a login or a live check-in token.
function practiceQr(liffId, id) {
  const code=qrcode(0,'M');
  code.addData('https://liff.line.me/'+encodeURIComponent(liffId)+'/activity-checkin-admin?view=practice&event_id='+encodeURIComponent(id),'Byte');
  code.make();
  return code.createDataURL(5,20);
}

function simulate(entry, index, schema, allowOver) {
  const answers=validateActivityAnswers(schema,entry?.answers);
  const checked=entry.actual !== null;
  const stamp=value=>{
    if (typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)||!Number.isFinite(Date.parse(value))) throw Error('測試時間無效。');
    return value;
  };
  const row={
    display_name:'測試帳號 '+(index+1), employee_name:'測試員工 '+(index+1), nationality:'台灣',
    schema_json:JSON.stringify(schema), answers_json:JSON.stringify(answers),
    created_at:stamp(entry.created), checkin_id:checked?'test-'+index:null,
    checked_at:checked?stamp(entry.checked):'', checkin_payload:''
  };
  const party=registeredPartyCount(row,allowOver);
  const count=party.kind==='count'?party.count:null;
  const limit=allowOver?MAX_ACTIVITY_ATTENDANCE:count;
  if (checked) {
    if (!allowOver && ['ambiguous','invalid'].includes(party.kind)) throw Error('報名人數無法確認，請檢查總人數欄位。');
    if (limit!==null && (!Number.isSafeInteger(entry.actual)||entry.actual<1||entry.actual>limit)) {
      throw Error('實到人數須為 1 至 '+limit+' 人，請確認後再送出。');
    }
    if (limit!==null) row.checkin_payload=JSON.stringify({attendance_count:entry.actual});
  }
  return {row,count,limit,actual:checked && limit!==null?entry.actual:null};
}

// Only this SELECT sees D1. Simulated records are supplied by the current tab on
// every request. No member, registration, check-in, audit or notification adapter.
export async function handleActivityPractice(request,db,actor,liffId) {
  if (!['GET','POST'].includes(request.method)) return fail('不支援的測試操作。',405);
  const id=new URL(request.url).searchParams.get('event_id');
  if (id!==null && (!id || id.length>100)) return fail('範本代碼無效。');
  const scope=activityScopeSql(actor);
  const event=await db.prepare(`
    SELECT e.id,e.title,e.location,e.start_at,e.end_at,e.registration_start_at,e.registration_end_at,
      e.checkin_start_at,e.checkin_end_at,e.allow_attendance_over_registration,f.revision,f.schema_json
    FROM welfare_activity_events e
    LEFT JOIN welfare_activity_forms f ON f.event_id=e.id
      AND f.revision=(SELECT MAX(revision) FROM welfare_activity_forms WHERE event_id=e.id)
    WHERE e.status<>'archived' AND ${id?'e.id=?':"substr(e.start_at,1,10)='2026-12-19' AND e.title=?"}
      ${scope?'AND '+scope:''} ORDER BY e.created_at,e.id LIMIT 1
  `).bind(id||defaultTitle).first();
  if (!event) return fail('找不到可使用的範本，請從活動列表總覽選擇有權限的活動。',404);
  if (!event.schema_json) return fail('此活動尚未設定報名表，請先儲存報名欄位。',409);
  let schema;
  try { schema=normalizeActivityForm(JSON.parse(event.schema_json)); }
  catch { return fail('無法讀取此活動的報名欄位，請先檢查表單。',409); }
  delete event.schema_json;
  const allowOver=event.allow_attendance_over_registration===1;
  if (request.method==='GET') {
    return Response.json({success:true,event,schema,qr:practiceQr(liffId,event.id)},{headers});
  }
  let input;
  try { input=await readBoundedAdminJson(request,64000); }
  catch { return fail('測試資料格式錯誤或過大，請減少筆數或文字。'); }
  if (!id || !['preview','csv','xlsx'].includes(input?.format) || !Array.isArray(input.entries) ||
      !input.entries.length || input.entries.length>20) return fail('請提供 1 至 20 筆測試資料。');
  if (input.revision!==event.revision || input.allowOver!==allowOver) return fail('範本設定已更新，請重新載入後再測試。',409);
  let samples;
  try { samples=input.entries.map((entry,i)=>simulate(entry,i,schema,allowOver)); }
  catch (error) { return fail(error.message); }
  const rows=samples.map(item=>item.row);
  if (input.format==='preview') {
    return Response.json({success:true,...previewActivityRoster(rows),counts:samples.map(({count,limit,actual})=>({count,limit,actual}))},{headers});
  }
  const excel=input.format==='xlsx';
  return new Response(excel?buildActivityRosterXlsx(rows):buildActivityRosterCsv(rows),{headers:{...headers,
    'Content-Type':excel?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'text/csv;charset=utf-8',
    'Content-Disposition':'attachment; filename="test-roster.'+input.format+'"'}});
}
