import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, familyForm, validAnswers } from "./activity-form.test.mjs";
import { buildActivityRosterCsv, buildActivityRosterPrint, buildActivityRosterXlsx } from "../src/activity-roster-export.js";

const path = format => "/admin-api/activity-form?event_id=event-1&export=" + format;
const sample = { display_name: "測試會員", created_at: "2026-09-30T01:02:03Z", schema_json: JSON.stringify(familyForm), answers_json: JSON.stringify(validAnswers) };
function insert(f, id, row = sample, eventId = "event-1") {
  f.sqlite.prepare(`INSERT INTO welfare_activity_registrations
    (id,event_id,line_user_id,display_name,form_revision,schema_json,answers_json,created_at) VALUES(?,?,?,?,1,?,?,?)`)
    .run(id, eventId, "synthetic-" + id, row.display_name, row.schema_json, row.answers_json, row.created_at);
}

for (const format of ["xlsx", "csv", "print"]) {
  test("roster " + format + " denies non-admin before querying data", async () => {
    const f = fixture();
    try {
      for (const token of ["", "expired", "test-member"]) {
        assert.equal((await f.call(path(format), null, token, { "X-Line-Id-Token": "test-member" })).status, 403);
      }
      assert.deepEqual(f.queries, []);
    } finally { f.sqlite.close(); }
  });
  test("roster " + format + " exports all registrations, not the UI's latest 50", async () => {
    const f = fixture();
    try {
      for (let i = 0; i < 105; i++) insert(f, String(i).padStart(3, "0"), { ...sample, display_name: "Member-" + i });
      const response = await f.call(path(format));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      assert.match(response.headers.get("Content-Disposition"), /^attachment;.*filename\*=UTF-8''/);
      const text = format === "xlsx" ? new TextDecoder().decode(await response.arrayBuffer()) : await response.text();
      assert.match(text, /Member-0/); assert.match(text, /Member-104/);
      assert.match(text, /簽到／簽名/); assert.match(text, /員工姓名/); assert.match(text, /0900000000/);
      assert.doesNotMatch(text, /synthetic-|test-admin|line_user_id/);
      assert.ok(f.queries.every(q => /^SELECT/i.test(q)));
      if (format === "print") assert.equal((text.match(/<td class="signature"><\/td>/g) || []).length, 105);
      else if (format === "csv") assert.equal(text.trim().split("\r\n").length, 106);
      else assert.match(response.headers.get("Content-Type"), /spreadsheetml.sheet/);
    } finally { f.sqlite.close(); }
  });
}

test("preview is restricted, read-only and shows the first 20 rows with all export columns", async () => {
  const f = fixture();
  try {
    assert.equal((await f.call(path("preview"), null, "test-member", {"X-Line-Id-Token":"test-member"})).status, 403);
    assert.deepEqual(f.queries, []);
    for (let i=0; i<20; i++) insert(f, String(i).padStart(2,"0"));
    insert(f, "zz", {...sample, display_name:"outside-preview",
      schema_json:JSON.stringify({fields:[{id:"later",label:"新版欄位",type:"text"}]}), answers_json:'{"later":"excluded-value"}'});
    const res=await f.call(path("preview"));
    assert.equal(res.status,200);
    assert.equal(res.headers.get("Cache-Control"),"no-store");
    const data=await res.json();
    assert.equal(data.total,21);
    assert.equal(data.lines.length,20);
    assert.ok(data.headers.includes("新版欄位"));
    assert.ok(data.headers.includes("實到人數"));
    assert.equal(data.lines[0].length,data.headers.length);
    assert.doesNotMatch(JSON.stringify(data),/outside-preview|excluded-value|synthetic-|line_user_id/);
    assert.ok(f.queries.every(q=>/^SELECT/i.test(q)));
  } finally { f.sqlite.close(); }
});

test("LINE admin authorization retains activity module permission", async () => {
  const f = fixture();
  try {
    assert.equal((await f.call(path("csv"), null, "", { "X-Line-Id-Token": "line-admin" })).status, 200);
    f.queries.length = 0;
    f.deps.findAdmin = async () => ({ active: 1, allowed_modules: "vendors" });
    assert.equal((await f.call(path("csv"), null, "", { "X-Line-Id-Token": "line-admin" })).status, 403);
    assert.deepEqual(f.queries, []);
  } finally { f.sqlite.close(); }
});

test("empty, missing event and invalid export format are explicit", async () => {
  const f = fixture();
  try {
    assert.match(await (await f.call(path("print"))).text(), /目前沒有報名資料/);
    assert.equal((await f.call(path("csv").replace("event-1", "missing"))).status, 404);
    assert.equal((await f.call(path("pdf"))).status, 400);
    assert.ok(f.queries.every(q => /^SELECT/i.test(q)));
  } finally { f.sqlite.close(); }
});

test("query filters other events and uses deterministic registration order", async () => {
  const f = fixture();
  try {
    f.sqlite.prepare("INSERT INTO welfare_activity_events(id,title) VALUES('event-2','Other')").run();
    insert(f, "other", { ...sample, display_name: "DO-NOT-EXPORT" }, "event-2");
    insert(f, "z", { ...sample, display_name: "Later" }); insert(f, "a", { ...sample, display_name: "First" });
    const csv = await (await f.call(path("csv"))).text();
    assert.doesNotMatch(csv, /DO-NOT-EXPORT/); assert.ok(csv.indexOf("First") < csv.indexOf("Later"));
  } finally { f.sqlite.close(); }
});

test("CSV preserves historical form fields, arrays, zeros, newlines and quotes safely", () => {
  const before = structuredClone(sample);
  const newer = { ...sample, schema_json: JSON.stringify({ fields: [{ id: "name", label: "更名欄位", type: "text" }, { id: "food", label: "餐點", type: "multiselect" }] }),
    answers_json: JSON.stringify({ name: 'A,"B"\nC', food: ["飯", "麵"] }) };
  const csv = buildActivityRosterCsv([sample, newer]);
  assert.ok(csv.startsWith("\uFEFF"));
  for (const text of ["員工姓名", "更名欄位", "餐點", "飯、麵", '"A,""B""\nC"', '"0"', '"\'0001"', '"\'0900000000"']) assert.ok(csv.includes(text), text);
  assert.deepEqual(sample, before);
  assert.ok(csv.split("\r\n").filter(Boolean).every(line => line.endsWith('""') || line.endsWith('"簽到／簽名"')));
});

test("CSV blocks formula injection including labels and leading whitespace", () => {
  for (const text of ["=1+1", "+SUM(1)", "-1+1", "@SUM(1)", " \t=1", "\n=1"]) {
    const row = { ...sample, display_name: text, schema_json: JSON.stringify({ fields: [{ id: "x", label: text, type: "text" }] }), answers_json: JSON.stringify({ x: text }) };
    assert.equal((buildActivityRosterCsv([row]).match(/"'/g) || []).length, 3);
  }
});

test("print sheet escapes all user data, retains multiline answers and blank signatures", () => {
  const unsafe = '<img src=x onerror="alert(1)">';
  const row = { ...sample, display_name: unsafe, schema_json: JSON.stringify({ fields: [{ id: "x", label: unsafe, type: "textarea" }] }), answers_json: JSON.stringify({ x: unsafe + "\n第二行" }) };
  const html = buildActivityRosterPrint({ title: unsafe, location: unsafe, start_at: "2026-09-30 09:00:00" }, [row]);
  assert.doesNotMatch(html, /<img/); assert.match(html, /&lt;img/);
  assert.match(html, /第二行/); assert.match(html, /09:00:00/);
  assert.match(html, /size:A4 portrait/); assert.match(html, /display:table-header-group/);
  assert.match(html, /<td class="signature"><\/td>/);
});

test("roster service fails safely on corrupt saved schema or DB error", async () => {
  const f = fixture();
  try {
    insert(f, "bad", { ...sample, schema_json: "broken" });
    assert.equal((await f.call(path("csv"))).status, 503);
    f.db.prepare = () => { throw new Error("secret-database-detail"); };
    const response = await f.call(path("print"));
    assert.equal(response.status, 503); assert.doesNotMatch(await response.text(), /secret-database-detail/);
  } finally { f.sqlite.close(); }
});

test("over-limit roster is rejected instead of silently downloading a partial list", async () => {
  const f = fixture();
  try {
    f.sqlite.exec(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<10001)
      INSERT INTO welfare_activity_registrations(id,event_id,line_user_id,display_name,form_revision,schema_json,answers_json,created_at)
      SELECT CAST(x AS TEXT),'event-1',CAST(x AS TEXT),'synthetic',1,'{"fields":[]}','{}','2026-09-30T00:00:00Z' FROM n`);
    const response = await f.call(path("csv"));
    assert.equal(response.status, 413); assert.equal(response.headers.has("Content-Disposition"), false);
  } finally { f.sqlite.close(); }
});

function zipParts(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), files = new Map();
  let offset = 0;
  while (view.getUint32(offset, true) === 0x04034b50) {
    assert.equal(view.getUint16(offset + 8, true), 0);
    const size = view.getUint32(offset + 18, true), nameLength = view.getUint16(offset + 26, true), extraLength = view.getUint16(offset + 28, true);
    const filename = new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
    const start = offset + 30 + nameLength + extraLength;
    files.set(filename, new TextDecoder().decode(bytes.subarray(start, start + size)));
    offset = start + size;
  }
  assert.equal(view.getUint32(offset, true), 0x02014b50);
  assert.equal(view.getUint32(bytes.length - 22, true), 0x06054b50);
  return files;
}

test('the frozen registration owns all family prizes across preview, CSV and Excel even with identical LINE names', async t => {
  const f = fixture();
  t.after(() => f.sqlite.close());
  for (const migration of ['0035_employee_roster.sql', '0059_employee_roster_native_name.sql', '0056_activity_lottery.sql']) {
    f.sqlite.exec(readFileSync(new URL('../migrations/' + migration, import.meta.url), 'utf8'));
  }
  for (const [id, number, name, total] of [['first','0001','測試甲',1],['second','0002','測試乙',4],['third','0003','測試丙',1]]) {
    insert(f, id, {...sample, answers_json:JSON.stringify({...validAnswers, name, employee_no:number, total,
      children:total===4?2:0, adults:total===4?1:0, gifts:1})});
    f.sqlite.prepare("INSERT INTO employee_roster(employee_no,employee_name,identity_type) VALUES(?,?,'台灣')").run(number,name);
    f.sqlite.prepare("INSERT INTO welfare_members(line_user_id,employee_no,member_type,status,bind_status) VALUES(?,?,'employee','active','bound')").run('synthetic-'+id,number);
    f.sqlite.prepare("INSERT INTO welfare_activity_checkins(id,event_id,line_user_id,checked_at,raw_payload) VALUES(?,'event-1',?,'2026-12-19 15:30:00',?)")
      .run('attendance-'+id,'synthetic-'+id,JSON.stringify({attendance_count:total}));
  }
  // Draw order intentionally differs from the registration export order.
  const state = {mode:'with_family', includeOverAttendance:false,
    roster:[['second','同名',4,4],['first','同名',1,1],['third','同名',1,1]],
    prizes:[{id:'p1',name:'頭獎'},{id:'p2',name:'二獎'},{id:'p3',name:'三獎'}],
    winners:[{ticket:0,prizeId:'p1',status:'claimed'}, {ticket:1,prizeId:'p2',status:'drawn'},
      {ticket:2,prizeId:'p3',status:'absent',reason:'private-reason'}, {ticket:3,prizeId:'p3',status:'drawn'},
      {ticket:4,prizeId:'p2',status:'claimed'}]};
  f.sqlite.prepare("INSERT INTO welfare_activity_lotteries VALUES('event-1',1,?)").run(JSON.stringify(state));
  f.sqlite.prepare("INSERT INTO welfare_activity_lotteries VALUES('other-event',1,?)").run(JSON.stringify({...state,prizes:[{id:'p1',name:'其他活動'}]}));
  f.sqlite.exec('PRAGMA query_only=ON');
  const preview=await (await f.call(path('preview'))).json();
  assert.equal(preview.total,3);
  assert.deepEqual(preview.headers.slice(8,10),['本人中獎','眷屬中獎']);
  assert.deepEqual(preview.lines.map(line=>line.slice(8,10)),[
    ['二獎（已領獎，0002）',''],
    ['頭獎（已領獎，0001）','眷屬 1｜二獎（待領獎，0001-1）、眷屬 3｜三獎（待領獎，0001-3）'],
    ['','']
  ]);
  assert.equal(preview.lines[1][6],'測試乙');
  assert.equal(preview.lines.reduce((sum,row)=>sum+row[5],0),6);
  const csvResponse=await f.call(path('csv'));
  const csv=await csvResponse.text();
  assert.equal(csv.trim().split('\r\n').length,4);
  assert.ok(csv.split('\r\n')[2].includes(preview.lines[1][9]));
  const response=await f.call(path('xlsx'));
  assert.match(decodeURIComponent(response.headers.get('content-disposition')), /報名簽到表與中獎名單/);
  const bytes=new Uint8Array(await response.arrayBuffer()), sheets=zipParts(bytes);
  assert.match(sheets.get('xl/workbook.xml'),/報名出席名單.*中獎名單/);
  const main=sheets.get('xl/worksheets/sheet1.xml'), winners=sheets.get('xl/worksheets/sheet2.xml');
  assert.ok(main.includes(preview.lines[1][9]));
  assert.equal((main.match(/<row /g)||[]).length,4);
  assert.equal((winners.match(/<row /g)||[]).length,5);
  assert.match(winners,/測試乙.*眷屬 3.*三獎.*0001-3.*待領獎/);
  for(const output of [JSON.stringify(preview),csv,main,winners]){
    assert.doesNotMatch(output,/其他活動|0001-2|private-reason|synthetic-|registration_id|line_user_id/);
  }
  assert.ok(f.queries.every(q=>/^SELECT/i.test(q)));
  if (process.env.LOTTERY_ROSTER_OUTPUT) {
    writeFileSync(join(process.env.LOTTERY_ROSTER_OUTPUT,'activity-winners-demo.xlsx'),bytes);
    writeFileSync(join(process.env.LOTTERY_ROSTER_OUTPUT,'activity-winners-demo.csv'),'\uFEFF'+csv);
  }
});

test('no draw keeps the original layout, employee-only draws ignore family size, invalid awards never guess a registration', async t=>{
  const f=fixture();
  t.after(()=>f.sqlite.close());
  f.sqlite.exec(readFileSync(new URL('../migrations/0056_activity_lottery.sql',import.meta.url),'utf8'));
  insert(f,'one'); insert(f,'two');
  const save=state=>f.sqlite.prepare("INSERT OR REPLACE INTO welfare_activity_lotteries VALUES('event-1',1,?)").run(JSON.stringify(state));
  save({mode:'with_family',roster:null,winners:[],trial:[{ticket:0}]});
  const sheets=zipParts(new Uint8Array(await (await f.call(path('xlsx'))).arrayBuffer()));
  assert.ok(!sheets.has('xl/worksheets/sheet2.xml'));
  assert.doesNotMatch(sheets.get('xl/worksheets/sheet1.xml'),/眷屬中獎/);
  const drawn={mode:'employee_only',roster:[['one','A',6,4],['two','B',1,1]],prizes:[{id:'p',name:'員工獎'}],
    winners:[{ticket:1,prizeId:'p',status:'drawn'}]};
  save(drawn);
  const preview=async()=> (await f.call(path('preview'))).json();
  assert.equal((await preview()).lines[1][8],'員工獎（待領獎，0002）');
  drawn.mode='with_family';drawn.winners[0].ticket=4;save(drawn);
  assert.equal((await preview()).lines[1][8],'員工獎（待領獎，0002）');
  save({...drawn,includeOverAttendance:true});
  assert.equal((await preview()).lines[0][9],'眷屬 4｜員工獎（待領獎，0001-4）');
  drawn.roster[1][0]='missing';save(drawn);
  for (const format of ['preview','xlsx','csv'])assert.equal((await f.call(path(format))).status,503);
});

test('Excel and CSV export recorded actual attendance without inferring or changing legacy records', async () => {
  const f = fixture();
  try {
    for (const id of ['actual', 'legacy', 'bad', 'absent']) insert(f, id, { ...sample, display_name: id });
    const add = f.sqlite.prepare('INSERT INTO welfare_activity_checkins(id,event_id,line_user_id,checked_at,raw_payload) VALUES(?,?,?,?,?)');
    add.run('a', 'event-1', 'synthetic-actual', '2026-10-21 13:04:05', JSON.stringify({ attendance_count: 3, private_note: 'DO-NOT-EXPORT' }));
    add.run('b', 'event-1', 'synthetic-legacy', '2026-10-21 13:04:05', '{}');
    add.run('c', 'event-1', 'synthetic-bad', '2026-10-21 13:04:05', '{bad');
    const before = JSON.stringify(f.sqlite.prepare('SELECT * FROM welfare_activity_checkins ORDER BY id').all());
    const csv = await (await f.call(path('csv'))).text();
    assert.match(csv, /"簽到時間（臺北）","實到人數"/);
    const lines = csv.split('\r\n');
    assert.match(lines.find(line => line.includes('"actual"')), /"已簽到","[^"]+","3"/);
    for (const name of ['legacy', 'bad', 'absent']) assert.match(lines.find(line => line.includes('"' + name + '"')), /"(?:已簽到|未簽到)","[^"]*",""/);
    const response = await f.call(path('xlsx'));
    const sheet = zipParts(new Uint8Array(await response.arrayBuffer())).get('xl/worksheets/sheet1.xml');
    assert.match(sheet, /實到人數/);
    assert.match(sheet, /<c r="F3"[^>]*t="n"><v>3<\/v><\/c>/);
    assert.doesNotMatch(sheet, /DO-NOT-EXPORT/);
    assert.doesNotMatch(csv, /DO-NOT-EXPORT/);
    assert.equal(JSON.stringify(f.sqlite.prepare('SELECT * FROM welfare_activity_checkins ORDER BY id').all()), before);
    assert.ok(f.queries.every(sql => /^SELECT/i.test(sql)));
  } finally { f.sqlite.close(); }
});

test('actual attendance column avoids duplicate form labels and ignores invalid counts', () => {
  const row = { ...sample, checkin_id: 'check', schema_json: JSON.stringify({ fields: [{ id: 'n', label: '實到人數', type: 'text' }] }), answers_json: '{"n":"4"}' };
  for (const value of [0, -1, 1.5, 10001, '3', null]) {
    const csv = buildActivityRosterCsv([{ ...row, checkin_payload: JSON.stringify({ attendance_count: value }) }]);
    assert.match(csv, /"實到人數","名冊姓名","國籍別","實到人數（欄位 1）"/);
    assert.match(csv.split('\r\n')[1], /"已簽到","","","","","4"/);
  }
});

test('scoped roster UI and spreadsheet downloads read an employee’s name and nationality without rewriting records', async () => {
  const f = fixture();
  try {
    for (const migration of ['0035_employee_roster.sql', '0059_employee_roster_native_name.sql']) {
      f.sqlite.exec(readFileSync(new URL('../migrations/' + migration, import.meta.url), 'utf8'));
    }
    f.sqlite.exec(`
      INSERT INTO employee_roster(employee_no,employee_name,native_name,identity_type) VALUES
        ('0002','測試中文姓名','SYNTHETIC NATIVE','印尼'),
        ('0003','其他員工','OTHER NATIVE','泰國'),
        ('0004','重複綁定','DUPLICATE NATIVE','越南');
      INSERT INTO welfare_members(line_user_id,employee_no,member_type,status,bind_status) VALUES
        ('synthetic-known',' 0002 ','foreign_employee','active','bound'),
        ('synthetic-guest','0003','visitor','active','unbound'),
        ('synthetic-duplicate','0004','employee','active','bound'),
        ('outside-event','0004','employee','active','bound');
    `);
    for (const id of ['known', 'guest', 'duplicate']) insert(f, id, {
      ...sample, display_name: 'LINE ' + id,
      answers_json: JSON.stringify({ ...validAnswers, employee_no: '0003' })
    });
    f.sqlite.exec("INSERT INTO welfare_activity_checkins(id,event_id,line_user_id,checked_at) VALUES('checked','event-1','synthetic-known','2026-10-21 13:04:05')");
    const before = f.sqlite.prepare('SELECT total_changes() n').get().n;
    f.sqlite.exec('PRAGMA query_only=ON');
    const response = await f.call('/admin-api/activity-form?event_id=event-1');
    assert.equal(response.status, 200);
    const data = await response.json();
    const known = data.registrations.find(row => row.id === 'known');
    assert.equal(known.employee_name, '測試中文姓名（SYNTHETIC NATIVE）');
    assert.equal(known.nationality, '印尼');
    assert.equal(known.display_name, 'LINE known');
    assert.equal(known.answers.employee_no, '0003');
    assert.equal(known.checked_in, true);
    assert.ok(!Object.hasOwn(known, 'line_user_id'));
    for (const row of data.registrations.filter(row => row.id !== 'known')) {
      assert.equal(row.employee_name, undefined);
      assert.equal(row.nationality, undefined);
    }
    const csv = await (await f.call(path('csv'))).text();
    const xlsx = await f.call(path('xlsx'));
    const sheet = zipParts(new Uint8Array(await xlsx.arrayBuffer())).get('xl/worksheets/sheet1.xml');
    for (const output of [csv, sheet]) {
      assert.match(output, /名冊姓名/);
      assert.match(output, /國籍別/);
      assert.match(output, /測試中文姓名（SYNTHETIC NATIVE）/);
      assert.match(output, /印尼/);
      assert.match(output, /LINE known/);
      assert.doesNotMatch(output, /OTHER NATIVE|DUPLICATE NATIVE|泰國|越南|synthetic-known/);
    }
    assert.match(csv.split('\r\n').find(row => row.includes('"LINE known"')), /"測試中文姓名（SYNTHETIC NATIVE）","印尼"/);
    assert.match(sheet, /<c r="G4"[^>]*>[\s\S]*?測試中文姓名（SYNTHETIC NATIVE）[\s\S]*?<c r="H4"[^>]*>[\s\S]*?印尼/);
    assert.equal(f.sqlite.prepare('SELECT total_changes() n').get().n, before);
  } finally {
    f.sqlite.close();
  }
});

test('attendance joins by activity and verified stored UID, retains every registration and is read-only', async () => {
  const f = fixture();
  try {
    insert(f, 'present'); insert(f, 'absent');
    f.sqlite.exec("INSERT INTO welfare_activity_events(id,title) VALUES('other-event','Other')");
    f.sqlite.exec("INSERT INTO welfare_activity_checkins(id,event_id,line_user_id,checked_at) VALUES('checked','event-1','synthetic-present','2026-10-21 13:04:05'),('other','other-event','synthetic-absent','2026-10-21 14:00:00'),('walk-in','event-1','not-registered','2026-10-21 15:00:00')");
    const before = JSON.stringify(f.sqlite.prepare('SELECT * FROM welfare_activity_checkins ORDER BY id').all());
    const result = await (await f.call('/admin-api/activity-form?event_id=event-1')).json();
    assert.equal(result.registration_count, 2); assert.equal(result.checked_in_count, 1); assert.equal(result.not_checked_in_count, 1);
    assert.equal(result.registrations.find(row => row.display_name === sample.display_name && row.id === 'present').checked_at, '2026-10-21 13:04:05');
    assert.equal(result.registrations.find(row => row.id === 'absent').checked_in, false);
    assert.equal(result.registrations.find(row => row.id === 'absent').checked_at, '');
    for (const format of ['xlsx', 'csv', 'print']) {
      const response = await f.call(path(format)); assert.equal(response.status, 200);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const text = format === 'xlsx' ? zipParts(bytes).get('xl/worksheets/sheet1.xml') : new TextDecoder().decode(bytes);
      assert.match(text, /出席狀況/); assert.match(text, /簽到時間（臺北）/); assert.match(text, /已簽到/); assert.match(text, /未簽到/);
      assert.doesNotMatch(text, /not-registered|synthetic-|14:00:00|15:00:00/);
      if (format !== 'xlsx') assert.match(text, /13:04:05/);
    }
    assert.equal(JSON.stringify(f.sqlite.prepare('SELECT * FROM welfare_activity_checkins ORDER BY id').all()), before);
    assert.ok(f.queries.every(sql => /^SELECT/i.test(sql)));
  } finally { f.sqlite.close(); }
});

test('all roster pages expose attendance totals and current status after a new check-in', async () => {
  const f = fixture();
  try {
    for (let i = 0; i < 105; i++) insert(f, String(i).padStart(3, '0'));
    const first = await (await f.call('/admin-api/activity-form?event_id=event-1')).json();
    const second = await (await f.call('/admin-api/activity-form?event_id=event-1&roster_page=2')).json();
    const third = await (await f.call('/admin-api/activity-form?event_id=event-1&roster_page=3')).json();
    assert.equal(first.roster_pages, 3); assert.equal(first.roster_page, 1); assert.equal(first.registrations.length, 50);
    assert.equal(first.roster_page_size, 50); assert.equal(first.roster_match_count, 105);
    assert.equal(second.roster_page, 2); assert.equal(second.registrations.length, 50);
    assert.equal(third.roster_page, 3); assert.equal(third.registrations.length, 5);
    assert.equal(new Set([...first.registrations, ...second.registrations, ...third.registrations].map(r => r.id)).size, 105);
    f.sqlite.exec("INSERT INTO welfare_activity_checkins(id,event_id,line_user_id,checked_at) VALUES('new','event-1','synthetic-000','2026-10-21 12:34:56')");
    const refreshed = await (await f.call('/admin-api/activity-form?event_id=event-1&roster_page=3')).json();
    assert.equal(refreshed.checked_in_count, 1); assert.equal(refreshed.not_checked_in_count, 104);
    assert.equal(refreshed.registrations.find(r => r.id === '000').checked_at, '2026-10-21 12:34:56');
    for (const page of ['0', '-1', 'NaN', '1.5']) assert.equal((await f.call('/admin-api/activity-form?event_id=event-1&roster_page=' + page)).status, 400);
    assert.equal((await (await f.call('/admin-api/activity-form?event_id=event-1&roster_page=99')).json()).roster_page, 3);
  } finally { f.sqlite.close(); }
});

test('native XLSX keeps literal formulas, leading zeros, historical fields, real dates and filter/freeze metadata', () => {
  const row = { ...sample, display_name: '=HYPERLINK("https://example.invalid")', checkin_id: 'checked', checked_at: '2026-10-21T05:04:05Z' };
  const parts = zipParts(buildActivityRosterXlsx([row]));
  assert.equal(parts.size, 6);
  const sheet = parts.get('xl/worksheets/sheet1.xml');
  assert.match(sheet, /t="inlineStr"><is><t xml:space="preserve">=HYPERLINK/);
  assert.match(sheet, />0001<\/t>/); assert.match(sheet, />0900000000<\/t>/);
  assert.doesNotMatch(sheet, /<f[ >]|<hyperlink[ >]|<externalLink/);
  assert.match(sheet, /<pane ySplit="1"/); assert.match(sheet, /<autoFilter ref="A1:/);
  const cell = sheet.match(/<c r="E2" s="2" t="n"><v>([^<]+)<\/v>/);
  assert.ok(cell); assert.ok(Math.abs(Number(cell[1]) - (Date.UTC(2026,9,21,13,4,5) / 86400000 + 25569)) < 1e-8);
  assert.match(parts.get('xl/styles.xml'), /yyyy\/mm\/dd hh:mm:ss/);
  const same = zipParts(buildActivityRosterXlsx([{ ...row, checked_at: '2026-10-21 13:04:05' }])).get('xl/worksheets/sheet1.xml');
  assert.equal(same, sheet, 'offset-free Taipei and UTC represent the same time');
});

test('Excel rejects oversized cells instead of silently truncating saved answers', async () => {
  const row = { ...sample, display_name: 'A'.repeat(32768) };
  assert.throws(() => buildActivityRosterXlsx([row]), /超過 Excel 上限/);
  const f = fixture();
  try { insert(f, 'large', row); const response = await f.call(path('xlsx')); assert.equal(response.status, 413); assert.equal(response.headers.has('Content-Disposition'), false); }
  finally { f.sqlite.close(); }
});

const rosterUrl = (keyword = '', page = 1) => '/admin-api/activity-form?' + new URLSearchParams({
  event_id: 'event-1', roster_keyword: keyword, roster_page: String(page)
});
async function searchRoster(f, keyword, page = 1) {
  const response = await f.call(rosterUrl(keyword, page));
  const data = await response.json();
  assert.equal(response.status, 200, JSON.stringify(data));
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  return data;
}
function installSearchRoster(f, native = true) {
  f.sqlite.exec(readFileSync(new URL('../migrations/0035_employee_roster.sql', import.meta.url), 'utf8'));
  if (native) f.sqlite.exec(readFileSync(new URL('../migrations/0059_employee_roster_native_name.sql', import.meta.url), 'utf8'));
}
function savedSearchRow(name, number, fields = familyForm.fields) {
  return { ...sample, display_name: '無關暱稱', schema_json: JSON.stringify({ fields }),
    answers_json: JSON.stringify({ ...validAnswers, name, employee_no: number }) };
}

test('search reaches verified Chinese/native names and leading-zero employee numbers beyond the initial 50 without changing event totals or exports', async () => {
  const f = fixture();
  try {
    installSearchRoster(f);
    for (let i = 0; i < 157; i++) insert(f, String(i).padStart(3, '0'), savedSearchRow('原報名人員' + i, 'H' + i));
    f.sqlite.exec(`INSERT INTO employee_roster(employee_no,employee_name,native_name,identity_type) VALUES('000007','唯一中文姓名','SYNTHETIC NATIVE','印尼');
      INSERT INTO welfare_members(line_user_id,employee_no,member_type,status,bind_status) VALUES('synthetic-000',' 000007 ','foreign_employee','active','bound');
      INSERT INTO welfare_activity_checkins(id,event_id,line_user_id,checked_at,raw_payload) VALUES
        ('known','event-1','synthetic-000','2026-12-19 14:00:00','{"attendance_count":3}'),
        ('legacy','event-1','synthetic-001','2026-12-19 14:01:00','{}');`);
    const before = JSON.stringify(f.sqlite.prepare('SELECT * FROM welfare_activity_registrations ORDER BY id').all());
    const changes = f.sqlite.prepare('SELECT total_changes() n').get().n;
    f.sqlite.exec('PRAGMA query_only=ON');
    const initial = await searchRoster(f, '');
    assert.equal(initial.registrations.length, 50);
    assert.ok(!initial.registrations.some(row => row.id === '000'));
    for (const keyword of ['唯一中文', 'native', '000007', ' 000007 ', '姓名（synthetic native）']) {
      const data = await searchRoster(f, keyword);
      assert.equal(data.roster_match_count, 1); assert.equal(data.roster_page_size, 50);
      assert.equal(data.registration_count, 157); assert.equal(data.checked_in_count, 2); assert.equal(data.not_checked_in_count, 155);
      assert.equal(data.attendance_people, 3); assert.equal(data.attendance_unknown, 1);
      assert.equal(data.roster_revision, initial.roster_revision);
      const [row] = data.registrations;
      assert.equal(row.id, '000'); assert.equal(row.employee_no, '000007');
      assert.equal(row.employee_name, '唯一中文姓名（SYNTHETIC NATIVE）');
      assert.equal(row.recorded_employee_name, undefined); assert.equal(row.nationality, '印尼');
      assert.equal(row.answers.employee_no, 'H0'); assert.equal(row.answers.name, '原報名人員0');
      assert.equal(row.checked_in, true); assert.equal(row.attendance_count, 3); assert.equal(row.checked_at, '2026-12-19 14:00:00');
      assert.doesNotMatch(JSON.stringify(data), /synthetic-000|line_user_id|verified_no|search_name|verified_native/);
    }
    assert.equal((await searchRoster(f, 'H0')).roster_match_count, 0, 'verified identity takes priority over stale recorded fields');
    const csv = await (await f.call(path('csv') + '&roster_keyword=does-not-match')).text();
    assert.equal(csv.trim().split('\r\n').length, 158);
    assert.match(csv, /原報名人員156/); assert.match(csv, /唯一中文姓名/);
    assert.equal(JSON.stringify(f.sqlite.prepare('SELECT * FROM welfare_activity_registrations ORDER BY id').all()), before);
    assert.equal(f.sqlite.prepare('SELECT total_changes() n').get().n, changes);
    assert.ok(f.queries.every(sql => /^SELECT/i.test(sql)));
  } finally { f.sqlite.close(); }
});

test('search paginates every matching registration by 50, clamps pages, and keeps full statistics when clearing or finding nothing', async () => {
  const f = fixture();
  try {
    for (let i = 0; i < 125; i++) insert(f, String(i).padStart(3, '0'), savedSearchRow(i < 120 ? '共同測試姓名' + i : '其他人員' + i, '00' + i));
    f.sqlite.exec('PRAGMA query_only=ON');
    const pages = await Promise.all([1, 2, 3].map(page => searchRoster(f, '共同測試', page)));
    assert.deepEqual(pages.map(data => data.registrations.length), [50, 50, 20]);
    assert.ok(pages.every(data => data.roster_page_size === 50 && data.roster_pages === 3 && data.roster_match_count === 120 && data.registration_count === 125));
    assert.equal(new Set(pages.flatMap(data => data.registrations.map(row => row.id))).size, 120);
    assert.equal(pages[0].registrations[0].id, '119'); assert.equal(pages[2].registrations.at(-1).id, '000');
    const clamped = await searchRoster(f, '共同測試', 999);
    assert.equal(clamped.roster_page, 3); assert.equal(clamped.registrations.length, 20);
    const empty = await searchRoster(f, '查無此姓名', 999);
    assert.equal(empty.roster_match_count, 0); assert.equal(empty.roster_pages, 1); assert.equal(empty.roster_page, 1);
    assert.equal(empty.registration_count, 125); assert.equal(empty.not_checked_in_count, 125); assert.deepEqual(empty.registrations, []);
    const cleared = await searchRoster(f, '   ');
    assert.equal(cleared.roster_match_count, 125); assert.equal(cleared.registrations.length, 50); assert.equal(cleared.roster_pages, 3);
  } finally { f.sqlite.close(); }
});

test('historical canonical fields and a unique unconditional plain name work without a roster or employee-number field; companions are excluded', async () => {
  const f = fixture();
  try {
    insert(f, 'canonical', { ...sample, display_name: '無關暱稱',
      schema_json: JSON.stringify({ fields: [{ id: 'old-name', label: '員 工 姓 名（必填）', type: 'textarea' },
        { id: 'old-no', label: '員工編號：', type: 'text' }] }),
      answers_json: JSON.stringify({ 'old-name': '歷史中文人員', 'old-no': '001234' }) });
    insert(f, 'plain', { ...sample, display_name: '其他暱稱', schema_json: '{"fields":[{"id":"x","label":"姓名","type":"text"}]}', answers_json: '{"x":"舊版本人姓名"}' });
    insert(f, 'line', { ...sample, display_name: 'Visible Nickname', schema_json: '{"fields":[]}', answers_json: '{}' });
    insert(f, 'companions', { ...sample, display_name: '眷屬紀錄暱稱', schema_json: JSON.stringify({ fields: [
      { id: 'name', label: '眷屬姓名', type: 'text' }, { id: 'employee_no', label: '緊急聯絡人工號', type: 'text' },
      { id: 'conditional', label: '員工姓名', type: 'text', showWhen: { field: 'family', equals: 'yes' } },
      { id: 'name1', label: '姓名', type: 'text' }, { id: 'name2', label: '姓名', type: 'textarea' },
      { id: 'select', label: '員工姓名', type: 'select' }, { id: 'phone', label: '員工手機', type: 'tel' }
    ] }), answers_json: JSON.stringify({ name: '不要搜尋眷屬', employee_no: 'COMPANION-NO', conditional: '不要搜尋條件',
      name1: '重複姓名欄甲', name2: '重複姓名欄乙', select: '選項姓名', phone: '0900123456' }) });
    f.sqlite.exec('PRAGMA query_only=ON');
    for (const keyword of ['歷史中文', '001234']) {
      const data = await searchRoster(f, keyword);
      assert.equal(data.roster_match_count, 1); assert.equal(data.registrations[0].id, 'canonical');
      assert.equal(data.registrations[0].recorded_employee_name, '歷史中文人員');
      assert.equal(data.registrations[0].employee_no, '001234'); assert.equal(data.registrations[0].employee_name, undefined);
    }
    const plain = await searchRoster(f, '舊版本人');
    assert.equal(plain.registrations[0].recorded_employee_name, '舊版本人姓名'); assert.equal(plain.registrations[0].employee_no, undefined);
    assert.equal((await searchRoster(f, 'visible nickname')).registrations[0].id, 'line');
    for (const keyword of ['不要搜尋眷屬', 'COMPANION-NO', '不要搜尋條件', '重複姓名欄', '選項姓名', '0900123456']) {
      assert.equal((await searchRoster(f, keyword)).roster_match_count, 0, keyword);
    }
    assert.ok(f.queries.every(sql => /^SELECT/i.test(sql)));
  } finally { f.sqlite.close(); }
});

test('search is a literal substring, retaining quotes, percent, underscore and zero-prefixed codes instead of SQL wildcard semantics', async () => {
  const f = fixture();
  try {
    insert(f, 'literal', savedSearchRow("50%_O'Neil\\測試", '000001'));
    insert(f, 'normal', savedSearchRow('一般名稱', '100001'));
    f.sqlite.exec('PRAGMA query_only=ON');
    for (const keyword of ['%', '_', "O'Neil\\", '000001', "50%_o'neil"]) {
      const data = await searchRoster(f, keyword);
      assert.equal(data.roster_match_count, 1); assert.equal(data.registrations[0].id, 'literal');
    }
    for (const keyword of ["' OR 1=1 --", '%no-such%', '0000001']) assert.equal((await searchRoster(f, keyword)).roster_match_count, 0);
    assert.equal((await f.call(rosterUrl('x'.repeat(101)))).status, 400);
  } finally { f.sqlite.close(); }
});

test('search preserves current binding uniqueness and activity scope, falling back to the recorded identity without exposing unrelated roster data', async () => {
  const f = fixture();
  try {
    installSearchRoster(f);
    const states = [['inactive','employee','inactive','bound'], ['unbound','employee','active','unbound'],
      ['visitor','visitor','active','bound'], ['duplicate','employee','active','bound'], ['roster-duplicate','employee','active','bound']];
    const addRoster = f.sqlite.prepare('INSERT INTO employee_roster(employee_no,employee_name,native_name) VALUES(?,?,?)');
    const addMember = f.sqlite.prepare('INSERT INTO welfare_members(line_user_id,employee_no,member_type,status,bind_status) VALUES(?,?,?,?,?)');
    for (let i = 0; i < states.length; i++) {
      const [id, type, status, binding] = states[i], no = '00' + i;
      insert(f, id, savedSearchRow('記錄本人-' + id, 'H-' + id));
      addRoster.run(no, '不可揭露名冊-' + id, 'PRIVATE-NATIVE-' + id);
      addMember.run('synthetic-' + id, no, type, status, binding);
    }
    addMember.run('outside-duplicate', ' 003 ', 'employee', 'active', 'bound');
    addRoster.run(' 004 ', 'TRIM-DUPLICATE', 'PRIVATE-TRIM-NATIVE');
    f.sqlite.exec("INSERT INTO welfare_activity_events(id,title) VALUES('other-event','其他活動')");
    insert(f, 'outside', savedSearchRow('其他活動才有姓名', 'OUTSIDE-NO'), 'other-event');
    const before = JSON.stringify({ roster: f.sqlite.prepare('SELECT * FROM employee_roster ORDER BY employee_no').all(),
      members: f.sqlite.prepare('SELECT * FROM welfare_members ORDER BY line_user_id').all(),
      rows: f.sqlite.prepare('SELECT * FROM welfare_activity_registrations ORDER BY id').all() });
    const changes = f.sqlite.prepare('SELECT total_changes() n').get().n;
    f.sqlite.exec('PRAGMA query_only=ON');
    for (const [id] of states) {
      const data = await searchRoster(f, '記錄本人-' + id);
      assert.equal(data.roster_match_count, 1); assert.equal(data.registrations[0].id, id);
      assert.equal(data.registrations[0].employee_name, undefined); assert.equal(data.registrations[0].employee_no, 'H-' + id);
    }
    for (const keyword of ['不可揭露名冊', 'PRIVATE-NATIVE', 'TRIM-DUPLICATE', '其他活動才有姓名', 'OUTSIDE-NO']) {
      assert.equal((await searchRoster(f, keyword)).roster_match_count, 0, keyword);
    }
    assert.equal(JSON.stringify({ roster: f.sqlite.prepare('SELECT * FROM employee_roster ORDER BY employee_no').all(),
      members: f.sqlite.prepare('SELECT * FROM welfare_members ORDER BY line_user_id').all(),
      rows: f.sqlite.prepare('SELECT * FROM welfare_activity_registrations ORDER BY id').all() }), before);
    assert.equal(f.sqlite.prepare('SELECT total_changes() n').get().n, changes);
  } finally { f.sqlite.close(); }
});

test('older roster schemas without native_name still support global verified name and number search', async () => {
  const f = fixture();
  try {
    installSearchRoster(f, false);
    insert(f, 'old-schema', savedSearchRow('歷史舊姓名', 'HISTORY-NO'));
    f.sqlite.exec(`INSERT INTO employee_roster(employee_no,employee_name,identity_type) VALUES('000012','舊表名冊姓名','台灣');
      INSERT INTO welfare_members(line_user_id,employee_no,member_type,status,bind_status) VALUES('synthetic-old-schema','000012','employee','active','bound');`);
    f.sqlite.exec('PRAGMA query_only=ON');
    for (const keyword of ['舊表名冊', '000012']) {
      const data = await searchRoster(f, keyword);
      assert.equal(data.roster_match_count, 1); assert.equal(data.registrations[0].employee_name, '舊表名冊姓名');
      assert.equal(data.registrations[0].employee_no, '000012'); assert.equal(data.registrations[0].recorded_employee_name, undefined);
    }
  } finally { f.sqlite.close(); }
});

test('search rejects unauthorized and out-of-scope editors before reading roster/search data and masks database failures', async () => {
  const f = fixture();
  try {
    for (const token of ['', 'expired', 'test-member']) {
      assert.equal((await f.call(rosterUrl('姓名'), null, token)).status, 403);
    }
    assert.deepEqual(f.queries, []);
    f.sqlite.exec("CREATE TABLE welfare_activity_club_links(id TEXT PRIMARY KEY); INSERT INTO welfare_activity_club_links VALUES('event-1')");
    f.deps.requireAdmin = async () => ({ ok: true, user: { id: 'test-editor', role: 'activity_editor' } });
    assert.equal((await f.call(rosterUrl('姓名'))).status, 403);
    assert.equal(f.queries.length, 1); assert.match(f.queries[0], /editor_link/);
    assert.ok(!f.queries.some(sql => /employee_roster|schema_json|answers_json/.test(sql)));
    f.deps.requireAdmin = async () => ({ ok: true, user: { id: 'test-admin', role: 'admin' } });
    f.db.prepare = () => { throw Error('private-search-sql-detail'); };
    const response = await f.call(rosterUrl('姓名'));
    assert.equal(response.status, 503); assert.doesNotMatch(await response.text(), /private-search-sql-detail/);
  } finally { f.sqlite.close(); }
});
