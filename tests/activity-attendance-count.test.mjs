import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';
import {qrFixture,QR_USER} from './activity-qr-checkin.test.mjs';
import {readActivityAttendanceCandidate,commitActivityAttendance,registeredPartyCount,storedAttendanceCount,MAX_ACTIVITY_ATTENDANCE} from '../src/activity-attendance-service.js';
import {readActivityEmployeeNationality} from '../src/activity-audience.js';
const source=readFileSync(new URL('../src/index.js',import.meta.url),'utf8');const start=source.indexOf('async function submitActivityCheckin('),end=source.indexOf('function buildActivityCheckinAdminHtml(',start);
let identity={lineUserId:QR_USER};const submit=vm.runInNewContext('('+source.slice(start,end).trim()+')',{verifyActivityLineIdentity:async()=>identity,readActivityAttendanceCandidate,commitActivityAttendance,registeredPartyCount,storedAttendanceCount,MAX_ACTIVITY_ATTENDANCE,readActivityEmployeeNationality,ensureEmployeeBindingOnAccess:async()=>({state:'bound'}),handleEmployeeBindingPullMother:async()=>({})});
const req=(body={})=>new Request('https://activity.test/api/activity-checkin',{method:'POST',body:JSON.stringify({event_id:'event-1',token:'original-qr',id_token:'synthetic',...body})});
function setRegistration(f,schema,answers){f.sqlite.prepare('UPDATE welfare_activity_registrations SET schema_json=?,answers_json=?').run(JSON.stringify(schema),JSON.stringify(answers));}
const schema={fields:[{id:'party',label:'人數',type:'text'}],rules:[]};
test('unbound registration needs exact original identity and staff card confirmation; no changes to employee binding',async()=>{
  const f=await qrFixture();
  try {
    enableMigration(f);
    for(const name of ['0035_employee_roster.sql','0059_employee_roster_native_name.sql'])
      f.sqlite.exec(readFileSync(new URL('../migrations/'+name,import.meta.url),'utf8'));
    f.sqlite.exec("DELETE FROM welfare_members");
    f.sqlite.exec("INSERT INTO employee_roster(employee_no,employee_name) VALUES('00123','測試員工')");
    const fields={fields:[...schema.fields,{id:'name',label:'姓名',type:'text'},{id:'no',label:'工號',type:'text'}]};
    const register=name=>setRegistration(f,fields,{party:'4',name,no:'00123'});
    const manual=(attrs={})=>f.call(new Request('https://activity.test/admin-api/activity-form',{method:'POST',
      headers:{Authorization:'Bearer test-admin','Content-Type':'application/json'},body:JSON.stringify({action:'manual_checkin',confirmed:true,event_id:'event-1',registration_id:'qr-registration',attendance_count:3,...attrs})})).then(r=>r.json());
    const card={employee_card_checked:true,card_employee_name:'測試員工',card_employee_no:'00123'};
    register('其他姓名');assert.equal((await manual(card)).code,'denied');
    register('測試員工');
    assert.equal((await submit(req({action:'confirm',attendance_count:3}),f.env.DB,{})).code,'denied');
    assert.equal((await manual()).code,'employee_card_required');
    assert.equal((await manual({...card,card_employee_no:'123'})).success,false);
    assert.equal(f.count(),0);
    assert.equal((await manual(card)).code,'checked_in');
    assert.equal((await manual(card)).code,'already_checked_in');
    assert.equal(f.count(),1);
    const audit=JSON.parse(f.sqlite.prepare('SELECT raw_payload FROM welfare_activity_checkins').get().raw_payload);
    assert.equal(audit.actor,'admin:test-admin');assert.equal(audit.card_verified_employee_no,'00123');
    assert.equal(f.sqlite.prepare('SELECT count(*) n FROM welfare_members').get().n,0);
  }finally{f.sqlite.close();}
});
test('manual attendance verifies event, staff, count and confirmation; QR and manual share one audited record', async () => {
  const f = await qrFixture();
  try {
    enableMigration(f);
    setRegistration(f, schema, {party:'4'});
    const post = (overrides = {}, token = 'test-admin', origin = 'https://activity.test') => f.call(new Request('https://activity.test/admin-api/activity-form', {
      method:'POST', headers:{Authorization:'Bearer '+token, Origin:origin, 'Content-Type':'application/json'},
      body:JSON.stringify({event_id:'event-1', action:'manual_checkin', registration_id:'qr-registration', confirmed:true, attendance_count:3, ...overrides})
    }));
    assert.equal((await post({},'test-member')).status,403);
    assert.equal((await post({},'test-admin','https://other.test')).status,403);
    for (const value of [{confirmed:false},{registration_id:'other'},{attendance_count:5},{attendance_count:0},{attendance_count:'3'}]) {
      assert.equal((await (await post(value)).json()).success,false);
    }
    assert.equal(f.count(),0);
    const saved = await (await post()).json();
    assert.equal(saved.code,'checked_in');
    assert.equal((await (await post({attendance_count:2})).json()).code,'already_checked_in');
    assert.equal((await submit(req({action:'confirm',attendance_count:4}),f.env.DB,{})).code,'already_checked_in');
    assert.equal(f.count(),1);
    assert.deepEqual(JSON.parse(f.sqlite.prepare('SELECT raw_payload FROM welfare_activity_checkins').get().raw_payload),
      {source:'activity_admin_manual',actor:'admin:test-admin',registration_id:'qr-registration',attendance_count:3,registered_count:4});
    const roster = await (await f.call(new Request('https://activity.test/admin-api/activity-form?event_id=event-1',{headers:{Authorization:'Bearer test-admin'}}))).json();
    assert.equal(roster.checked_in_count,1);
    assert.equal(roster.attendance_people,3);
    assert.equal(roster.registrations[0].registered_count,4);
    f.sqlite.exec("DELETE FROM welfare_activity_checkins");
    f.sqlite.exec("UPDATE welfare_activity_events SET checkin_end_at='2020-01-02T00:00'");
    assert.equal((await (await post()).json()).code,'ended');
    assert.equal(f.count(),0);
    f.sqlite.exec("UPDATE welfare_activity_events SET checkin_end_at='2099-12-31T23:59',allow_attendance_over_registration=1");
    assert.equal((await (await post({attendance_count:6})).json()).data.attendance_count,6);
    assert.equal(JSON.parse(f.sqlite.prepare('SELECT raw_payload FROM welfare_activity_checkins').get().raw_payload).registered_count,4);
  } finally { f.sqlite.close(); }
});
test('self check-in previews saved text count and stores actual count exactly once',async()=>{const f=await qrFixture();try{setRegistration(f,schema,{party:'4'});f.queries.length=0;let p=await submit(req({action:'preview'}),f.env.DB,{});assert.equal(p.data.registered_count,4);assert.equal(f.count(),0);assert.ok(f.queries.every(q=>/^\s*SELECT/i.test(q)));for(const n of [0,5,1.5,'3',true]){const bad=await submit(req({action:'confirm',attendance_count:n}),f.env.DB,{});assert.equal(bad.success,false);assert.equal(f.count(),0);}let done=await submit(req({action:'confirm',attendance_count:3}),f.env.DB,{});assert.equal(done.code,'checked_in');assert.equal(done.data.attendance_count,3);assert.equal(f.count(),1);done=await submit(req({action:'confirm',attendance_count:2}),f.env.DB,{});assert.equal(done.code,'already_checked_in');assert.equal(done.data.attendance_count,3);p=await submit(req({action:'preview'}),f.env.DB,{});assert.equal(p.data.attendance_count,3);assert.equal(f.count(),1);}finally{f.sqlite.close();}});
test('registration with no count preserves legacy check-in and old records are not guessed',async()=>{const f=await qrFixture();try{const p=await submit(req({action:'preview'}),f.env.DB,{});assert.equal(p.data.registered_count,null);const result=await submit(req({action:'confirm'}),f.env.DB,{});assert.equal(result.code,'checked_in');assert.equal(result.data.attendance_count,undefined);}finally{f.sqlite.close();}});
test('ambiguous or malformed count fails closed; full-width digits accepted',async()=>{for(const [fields,answers,kind] of [[[{id:'x',label:'人數',type:'text'}],{x:'４'},'count'],[[{id:'x',label:'人數',type:'text'}],{x:'四人'},'invalid'],[[{id:'x',label:'人數',type:'text'},{id:'y',label:'報名人數',type:'number'}],{x:'4',y:4},'ambiguous']])assert.equal(registeredPartyCount({schema_json:JSON.stringify({fields}),answers_json:JSON.stringify(answers)}).kind,kind);});
test('changed registration invalidates atomic count-bearing commit',async()=>{const f=await qrFixture();try{setRegistration(f,schema,{party:'4'});const candidate=await readActivityAttendanceCandidate(f.env.DB,'event-1',QR_USER);setRegistration(f,schema,{party:'2'});const result=await commitActivityAttendance(f.env.DB,candidate,{actor:'line:synthetic',source:'activity_self_qr',qrToken:'original-qr',attendanceCount:3});assert.equal(result.success,false);assert.equal(f.count(),0);}finally{f.sqlite.close();}});
test('unverified LINE identity cannot read counts or write check-in',async()=>{const f=await qrFixture();try{setRegistration(f,schema,{party:'4'});identity=null;for(const action of ['preview','confirm'])assert.equal((await submit(req({action,attendance_count:3}),f.env.DB,{})).success,false);assert.equal(f.count(),0);}finally{identity={lineUserId:QR_USER};f.sqlite.close();}});

test('only completed self check-in reads the verified employee nationality', async () => {
  const f = await qrFixture();
  try {
    f.sqlite.exec(readFileSync(new URL('../migrations/0035_employee_roster.sql', import.meta.url), 'utf8'));
    f.sqlite.prepare("UPDATE welfare_members SET employee_no='10001' WHERE line_user_id=?").run(QR_USER);
    f.sqlite.exec("INSERT INTO employee_roster(employee_no,identity_type) VALUES('10001',' 印尼 '),('10002','泰國')");
    f.queries.length = 0;
    const claimedDetails = { employee_no: '10002', nationality: '泰國' };
    const ready = await submit(req({ action: 'preview', ...claimedDetails }), f.env.DB, {});
    assert.equal(ready.code, 'ready');
    assert.equal(ready.data.nationality, undefined);
    assert.ok(f.queries.every(sql => !sql.includes('AS nationality')));
    const complete = await submit(req({ action: 'confirm', ...claimedDetails }), f.env.DB, {});
    assert.equal(complete.code, 'checked_in');
    assert.equal(complete.data.nationality, '印尼');
    const reopened = await submit(req({ action: 'preview', ...claimedDetails }), f.env.DB, {});
    assert.equal(reopened.code, 'already_checked_in');
    assert.equal(reopened.data.nationality, '印尼');
    assert.equal(JSON.parse(f.sqlite.prepare('SELECT raw_payload FROM welfare_activity_checkins').get().raw_payload).nationality, undefined);

    f.sqlite.exec("INSERT INTO welfare_members(line_user_id,employee_no,member_type,status,bind_status) VALUES('duplicate','10001','employee','active','bound')");
    assert.equal((await submit(req({ action: 'preview' }), f.env.DB, {})).data.nationality, null);
    f.sqlite.exec("DELETE FROM welfare_members WHERE line_user_id='duplicate'; DELETE FROM employee_roster WHERE employee_no='10001'");
    assert.equal((await submit(req({ action: 'preview' }), f.env.DB, {})).data.nationality, null);
    f.sqlite.exec("DROP TABLE employee_roster");
    const duplicate = await submit(req({ action: 'confirm' }), f.env.DB, {});
    assert.equal(duplicate.code, 'already_checked_in');
    assert.equal(duplicate.data.nationality, null);
    assert.equal(f.count(), 1);
  } finally {
    f.sqlite.close();
  }
});

test('admin attendance list uses the roster for existing check-ins with or without a registration', async () => {
  const f = await qrFixture();
  try {
    for (const migration of ['0035_employee_roster.sql', '0059_employee_roster_native_name.sql']) {
      f.sqlite.exec(readFileSync(new URL('../migrations/' + migration, import.meta.url), 'utf8'));
    }
    f.sqlite.prepare("UPDATE welfare_members SET employee_no='10001' WHERE line_user_id=?").run(QR_USER);
    f.sqlite.exec(`
      INSERT INTO employee_roster(employee_no,employee_name,native_name,identity_type)
        VALUES('10001','測試姓名','SYNTHETIC NATIVE','印尼');
      INSERT INTO welfare_activity_checkins(id,event_id,line_user_id,display_name,checked_at)
        VALUES('guest','event-1','visitor','訪客 LINE','2026-10-21 13:01:00');
    `);
    f.sqlite.prepare(`INSERT INTO welfare_activity_checkins(id,event_id,line_user_id,display_name,checked_at)
      VALUES('employee','event-1',?,'員工 LINE','2026-10-21 13:00:00')`).run(QR_USER);
    const before = f.sqlite.prepare('SELECT * FROM welfare_activity_checkins ORDER BY id').all();
    const response = await f.call(new Request('https://activity.test/admin-api/activity-checkin?event_id=event-1', {
      headers: { Authorization: 'Bearer test-admin' }
    }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const body = await response.json();
    assert.equal(body.attendance.length, 2);
    const employee = body.attendance.find(row => row.id === 'employee');
    assert.equal(employee.employee_name, '測試姓名（SYNTHETIC NATIVE）');
    assert.equal(employee.nationality, '印尼');
    assert.equal(employee.display_name, '員工 LINE');
    const guest = body.attendance.find(row => row.id === 'guest');
    assert.equal(guest.nationality, undefined);
    assert.equal(guest.display_name, '訪客 LINE');
    assert.deepEqual(f.sqlite.prepare('SELECT * FROM welfare_activity_checkins ORDER BY id').all(), before);
  } finally {
    f.sqlite.close();
  }
});

test('simultaneous submissions retain first committed actual count without duplicate',async()=>{const f=await qrFixture();try{setRegistration(f,schema,{party:'4'});const r=await Promise.all([submit(req({action:'confirm',attendance_count:2}),f.env.DB,{}),submit(req({action:'confirm',attendance_count:3}),f.env.DB,{})]);assert.equal(f.count(),1);assert.deepEqual(new Set(r.map(x=>x.code)),new Set(['checked_in','already_checked_in']));const stored=JSON.parse(f.sqlite.prepare('SELECT raw_payload FROM welfare_activity_checkins').get().raw_payload).attendance_count;assert.ok([2,3].includes(stored));assert.ok(r.every(x=>x.data.attendance_count===stored));}finally{f.sqlite.close();}});

test('authorized roster shows actual count without exposing raw audit; legacy is unknown',async()=>{const f=await qrFixture();try{setRegistration(f,schema,{party:'4'});await submit(req({action:'confirm',attendance_count:3}),f.env.DB,{});const response=await f.call(new Request('https://activity.test/admin-api/activity-form?event_id=event-1',{headers:{Authorization:'Bearer test-admin'}}));const data=await response.json();assert.equal(data.registrations[0].attendance_count,3);assert.equal(data.attendance_people,3);assert.equal(data.attendance_unknown,0);assert.equal(Object.hasOwn(data.registrations[0],'checkin_payload'),false);f.sqlite.prepare('UPDATE welfare_activity_checkins SET raw_payload=?').run('{}');const legacy=await (await f.call(new Request('https://activity.test/admin-api/activity-form?event_id=event-1',{headers:{Authorization:'Bearer test-admin'}}))).json();assert.equal(legacy.registrations[0].attendance_count,null);assert.equal(legacy.attendance_people,0);assert.equal(legacy.attendance_unknown,1);}finally{f.sqlite.close();}});

const enableMigration = f => f.sqlite.exec(readFileSync(new URL('../migrations/0058_activity_attendance_over_registration.sql', import.meta.url), 'utf8'));
const eventData = {
  id: 'event-1', title: '隔離家庭日', status: 'active', audience_scope: ['employee'],
  checkin_start_at: '2020-01-01T00:00', checkin_end_at: '2099-12-31T23:59'
};
const adminRequest = (path, body) => new Request('https://activity.test' + path, {
  headers: { Authorization: 'Bearer test-admin', 'Content-Type': 'application/json' },
  ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
});
const confirmCount = (f, count) => submit(req({ action: 'confirm', attendance_count: count }), f.env.DB, {});
test('opt-in event records registration 4 and actual 6 once, with separate lottery settings', async t => {
  const f = await qrFixture();
  t.after(() => f.sqlite.close());
  enableMigration(f);
  const savedSchema = { fields: [{ id: 'party', label: '報名人數', type: 'number' }], rules: [] };
  setRegistration(f, savedSchema, { party: 4 });
  assert.equal((await confirmCount(f, 6)).code, 'invalid_attendance_count');
  assert.equal(f.count(), 0);
  const toggle = { ...eventData, allow_attendance_over_registration: true };
  assert.equal((await f.save(toggle, 'test-employee')).success, false);
  assert.equal((await f.save({ ...eventData, allow_attendance_over_registration: 'true' })).success, false);
  assert.equal((await f.save(toggle)).data.event.allow_attendance_over_registration, 1);
  assert.equal((await f.save(eventData)).data.event.allow_attendance_over_registration, 1);
  savedSchema.fields[0].label = '報名人數（含本人）';
  setRegistration(f, savedSchema, { party: 4 });
  const preview = await submit(req({ action: 'preview' }), f.env.DB, {});
  assert.equal(preview.data.registered_count, 4);
  assert.equal(preview.data.attendance_limit, MAX_ACTIVITY_ATTENDANCE);
  assert.equal(preview.data.allow_attendance_over_registration, true);
  for (const value of [0, 1.5, '6', MAX_ACTIVITY_ATTENDANCE + 1, null]) {
    assert.equal((await confirmCount(f, value)).code, 'invalid_attendance_count');
  }
  assert.equal((await confirmCount(f, 6)).data.attendance_count, 6);
  assert.equal((await confirmCount(f, 7)).code, 'already_checked_in');
  assert.equal(f.count(), 1);
  assert.equal(f.sqlite.prepare('SELECT answers_json FROM welfare_activity_registrations').get().answers_json, '{"party":4}');
  const audit = JSON.parse(f.sqlite.prepare('SELECT raw_payload FROM welfare_activity_checkins').get().raw_payload);
  assert.equal(audit.registered_count, 4);
  assert.equal(audit.attendance_count, 6);
  const rosterPath = '/admin-api/activity-form?event_id=event-1';
  const roster = await (await f.call(adminRequest(rosterPath))).json();
  assert.equal(roster.attendance_people, 6);
  assert.equal(roster.checked_in_count, 1);
  const csv = await (await f.call(adminRequest(rosterPath + '&export=csv'))).text();
  assert.match(csv, /"實到人數","名冊姓名","國籍別","報名人數（含本人）"/);
  assert.match(csv, /,"6","","","4",""/);

  f.sqlite.exec(readFileSync(new URL('../migrations/0056_activity_lottery.sql', import.meta.url), 'utf8'));
  const lotteryPath = '/admin-api/activity-lottery?event_id=event-1';
  let lottery = await (await f.call(adminRequest(lotteryPath))).json();
  assert.equal(lottery.attendance.people, 1);
  const setLottery = async (mode, includeOverAttendance) => {
    const response = await f.call(adminRequest(lotteryPath, {
      action: 'save_settings', event_id: 'event-1', revision: lottery.revision,
      request_id: crypto.randomUUID(), policy: 'event_once', mode,
      ...(includeOverAttendance === undefined ? {} : { includeOverAttendance })
    }));
    assert.equal(response.status, 200);
    lottery = await response.json();
  };
  await setLottery('with_family');
  assert.equal(lottery.includeOverAttendance, false);
  assert.equal(lottery.attendance.people, 4);
  await setLottery('with_family', true);
  assert.equal(lottery.attendance.people, 6);
  await setLottery('employee_only', true);
  assert.equal(lottery.attendance.people, 1);
  await setLottery('with_family', false);
  assert.equal(lottery.attendance.people, 4);
  assert.equal((await f.save({ ...eventData, allow_attendance_over_registration: false })).data.event.allow_attendance_over_registration, 0);
  assert.equal((await confirmCount(f, 7)).data.attendance_count, 6);
});

test('revoking overflow between eligibility read and commit rejects the stale write', async t => {
  const f = await qrFixture();
  t.after(() => f.sqlite.close());
  enableMigration(f);
  setRegistration(f, schema, { party: 4 });
  await f.save({ ...eventData, allow_attendance_over_registration: true });
  const candidate = await readActivityAttendanceCandidate(f.env.DB, 'event-1', QR_USER);
  assert.equal(candidate.event.allow_attendance_over_registration, 1);
  await f.save({ ...eventData, allow_attendance_over_registration: false });
  const result = await commitActivityAttendance(f.env.DB, candidate, {
    actor: 'line:' + QR_USER, source: 'activity_self_qr', qrToken: 'original-qr', attendanceCount: 6
  });
  assert.equal(result.code, 'state_changed');
  assert.equal(f.count(), 0);
});

test('opt-in still accepts the actual count when registration has no total field', async t => {
  const f = await qrFixture();
  t.after(() => f.sqlite.close());
  enableMigration(f);
  await f.save({ ...eventData, allow_attendance_over_registration: true });
  const preview = await submit(req({ action: 'preview' }), f.env.DB, {});
  assert.equal(preview.data.registered_count, null);
  assert.equal(preview.data.attendance_limit, MAX_ACTIVITY_ATTENDANCE);
  assert.equal((await confirmCount(f, 6)).data.attendance_count, 6);
  assert.equal(JSON.parse(f.sqlite.prepare('SELECT raw_payload FROM welfare_activity_checkins').get().raw_payload).registered_count, null);
});

test('mobile LINE check-in applies the saved admin setting', {
  skip: !process.env.PLAYWRIGHT_CHANNEL, timeout: 20000
}, async t => {
  const { chromium } = await import('playwright');
  const { default: worker } = await import('../src/index.js');
  const f = await qrFixture();
  t.after(() => f.sqlite.close());
  enableMigration(f);
  setRegistration(f, schema, { party: 4 });
  const browser = await chromium.launch({channel: process.env.PLAYWRIGHT_CHANNEL, headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 390, height: 844}});
  page.setDefaultTimeout(6000);
  const path = '/activity-checkin?event_id=event-1&token=original-qr';
  const origin = 'https://activity.test';
  const html = await (await worker.fetch(new Request(origin + path), {}, {})).text();
  await page.addInitScript(() => localStorage.setItem("sakura_admin_session", JSON.stringify({ token: "test-admin" })));
  for (const [, script] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(script);
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.hostname === 'static.line-scdn.net') {
      return route.fulfill({ contentType: 'application/javascript',
        body: 'window.liff={init:async()=>{},isLoggedIn:()=>true,getProfile:async()=>({displayName:"隔離員工"}),getIDToken:()=>"synthetic"};' });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/activity-checkin') return route.fulfill({ contentType: 'text/html;charset=UTF-8', body: html });
    if (url.pathname === '/activity-checkin-admin') {
      const response = await worker.fetch(new Request(url), {}, {});
      return route.fulfill({headers:Object.fromEntries(response.headers), body:await response.text()});
    }
    if (url.pathname.startsWith('/admin-api/')) {
      const response = await f.call(new Request(url, {method:request.method(),headers:request.headers(),
        ...(request.method()==='POST'?{body:request.postData()}: {})}));
      return route.fulfill({status:response.status, headers:Object.fromEntries(response.headers), body:await response.text()});
    }
    if (url.pathname === '/api/activity-checkin' && request.method() === 'POST') {
      return route.fulfill({ json: await submit(req(request.postDataJSON()), f.env.DB, {}) });
    }
    if (url.pathname === '/api/activity-checkin') return route.fulfill({ json: { success: true, event: { title: '隔離家庭日' } } });
    return route.abort();
  });
  const count = page.getByRole('spinbutton', {name:'實到人數（包含本人）'});
  const confirm = page.getByRole('button', {name:'確認簽到'});
  await page.goto(origin + path);
  await count.waitFor();
  assert.equal(await count.inputValue(), '4');
  assert.equal(await count.getAttribute('max'), '4');
  await count.fill('6');
  await confirm.click();
  await page.getByText('實到人數須為 1 至 4 人，請確認後再送出。').waitFor();
  assert.equal(await count.isEnabled(), true);
  assert.equal(f.count(), 0);
  await page.goto(origin + '/activity-checkin-admin?event_id=event-1');
  await page.waitForFunction(() => document.querySelector('#eventForm [name=title]').value === '家庭日核銷示範');
  const allowOver = page.getByRole('checkbox', {name:'允許實到超過報名人數'});
  assert.equal(await allowOver.isChecked(), false);
  await allowOver.check();
  const saved = page.waitForResponse(response => response.url().endsWith('/admin-api/activity-checkin') && response.request().method() === 'POST');
  await page.locator('#eventForm button[type=submit]').click();
  assert.equal((await (await saved).json()).data.event.allow_attendance_over_registration, 1);
  await page.goto(origin + path);
  await page.getByText(/本活動允許實到超過報名人數/).waitFor();
  assert.equal(await count.inputValue(), '4');
  assert.equal(await count.getAttribute('max'), String(MAX_ACTIVITY_ATTENDANCE));
  await count.fill('6');
  await confirm.click();
  await page.getByText(/實到人數：6 人/).waitFor();
  assert.equal(f.count(), 1);
});
