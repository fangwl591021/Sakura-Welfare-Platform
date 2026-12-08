import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';
import {qrFixture,QR_USER} from './activity-qr-checkin.test.mjs';
import {readActivityAttendanceCandidate,commitActivityAttendance,registeredPartyCount,storedAttendanceCount} from '../src/activity-attendance-service.js';
import {readActivityEmployeeNationality} from '../src/activity-audience.js';
const source=readFileSync(new URL('../src/index.js',import.meta.url),'utf8');const start=source.indexOf('async function submitActivityCheckin('),end=source.indexOf('function buildActivityCheckinAdminHtml(',start);
let identity={lineUserId:QR_USER};const submit=vm.runInNewContext('('+source.slice(start,end).trim()+')',{verifyActivityLineIdentity:async()=>identity,readActivityAttendanceCandidate,commitActivityAttendance,registeredPartyCount,storedAttendanceCount,readActivityEmployeeNationality,ensureEmployeeBindingOnAccess:async()=>({state:'bound'}),handleEmployeeBindingPullMother:async()=>({})});
const req=(body={})=>new Request('https://activity.test/api/activity-checkin',{method:'POST',body:JSON.stringify({event_id:'event-1',token:'original-qr',id_token:'synthetic',...body})});
function setRegistration(f,schema,answers){f.sqlite.prepare('UPDATE welfare_activity_registrations SET schema_json=?,answers_json=?').run(JSON.stringify(schema),JSON.stringify(answers));}
const schema={fields:[{id:'party',label:'人數',type:'text'}],rules:[]};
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
