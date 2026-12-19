import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import worker from '../src/index.js';
import { fixture, familyForm } from './activity-form.test.mjs';
import { cutoff, isLookupEvent, lookupOpen, lookupPath, queryAttendance } from '../src/activity-day-lookup.js';
import { lookupPage } from '../src/activity-day-lookup-ui.js';

const event='38693bdb-8a14-44f3-b48a-2a2ae295df11';
const origin='https://activity.test';
const now=Date.parse('2026-12-19T15:15:00+08:00');
const api='/api'+lookupPath;
const request=(keyword,token='test-id')=>new Request(origin+api,{method:'POST',headers:{'X-Line-Id-Token':token,'Content-Type':'application/json'},body:JSON.stringify({keyword,event_id:'event-1',line_user_id:'fake'})});
const verify=async(_,token)=>token==='test-id'?{lineUserId:'unprivileged-visitor'}:null;

function setup(t){
  const f=fixture();t.after(()=>f.sqlite.close());
  const db=f.sqlite;
  db.exec(readFileSync(new URL('../migrations/0035_employee_roster.sql', import.meta.url),'utf8'));
  db.exec(readFileSync(new URL('../migrations/0059_employee_roster_native_name.sql', import.meta.url),'utf8'));
  db.prepare("INSERT INTO welfare_activity_events(id,title,start_at,status) VALUES(?,'測試','2026-12-19 15:30:00','active')").run(event);
  const insert=(id,name,no,eventId=event)=>db.prepare(`INSERT INTO welfare_activity_registrations
    (id,event_id,line_user_id,display_name,form_revision,schema_json,answers_json,created_at) VALUES(?,?,?,'非姓名暱稱',1,?,?,'2026-12-17')`)
    .run(id,eventId,id,JSON.stringify(familyForm),JSON.stringify({name,employee_no:no,phone:'private',total:4}));
  insert('a','測試甲','00123');insert('b','測試乙','00124');insert('c','測試乙','00125');
  insert('d','舊姓名','54321');insert('other','其他活動','00126','event-1');
  db.prepare("INSERT INTO welfare_activity_checkins(id,event_id,line_user_id,checked_at) VALUES('1',?,'a','2026-12-19 12:00:00')").run(event);
  db.exec(`INSERT INTO welfare_members VALUES('d','foreign_employee','active','bound','00900');
    INSERT INTO employee_roster(employee_no,employee_name,native_name) VALUES('00900','測試丙','TEST NATIVE');
    UPDATE employee_roster SET identity_type='印尼' WHERE employee_no='00900';
    INSERT INTO welfare_members VALUES('a','employee','active','bound','00123');
    INSERT INTO employee_roster(employee_no,employee_name,identity_type) VALUES('00123','測試甲','台灣');
    UPDATE welfare_activity_checkins SET raw_payload='{"attendance_count":3}' WHERE id='1';
    PRAGMA query_only=ON;`);
  return f;
}

test('today only until 18:00 Taipei, including old links and in-flight lookups',async()=>{
  const msg={type:'message',message:{type:'text',text:'SS'},source:{type:'user',userId:'test'},replyToken:'fake'};
  assert.equal(lookupOpen(Date.parse('2026-12-18T23:59:59+08:00')),false);
  assert.ok(isLookupEvent(msg,cutoff-1));assert.ok(!isLookupEvent(msg,cutoff));
  assert.ok(!isLookupEvent({...msg,message:{type:'text',text:'ss123'}},now));
  assert.equal(lookupPage('test',cutoff).status,410);
  assert.doesNotMatch(await lookupPage('test',cutoff).text(),/<form/);
  assert.equal((await queryAttendance(request('00123'),{},verify,()=>cutoff)).status,410);
  let time=now;
  assert.equal((await queryAttendance(request('00123'),{},async()=>{time=cutoff;return {lineUserId:'test'}},()=>time)).status,410);
});

test('LINE visitor can search partial names or complete employee numbers with status-only results',async t=>{
  const f=setup(t), search=(keyword,token)=>queryAttendance(request(keyword,token),f.env,verify,()=>now);
  assert.equal((await search('00123','bad')).status,401);
  assert.equal((await search('')).status,400);
  assert.equal(f.queries.length,0);
  for(const keyword of ['甲','測試甲','00123']){
    const res=await search(keyword);
    assert.equal(res.status,200);
    assert.match(res.headers.get('Cache-Control'),/no-store/);
    assert.deepEqual(await res.json(),{registered:true,checkedIn:true});
  }
  assert.deepEqual(await (await search('測試乙')).json(),{ambiguous:true});
  assert.deepEqual(await (await search('測')).json(),{ambiguous:true});
  for(const keyword of ['00125','00900','test native','aTi','測試丙'])
    assert.deepEqual(await (await search(keyword)).json(),{registered:true,checkedIn:false});
  for(const keyword of ['其他活動','舊姓名','54321','非姓名暱稱','123','%%'])
    assert.deepEqual(await (await search(keyword)).json(),{registered:false,checkedIn:false});
  for(let i=0;i<7;i++)await search('123');
  assert.equal((await search('123')).status,429);
});

test('Worker LIFF landing and mobile status flow, Enter, clear, name ambiguity, expiration',async t=>{
  const f=setup(t);
  const original=Date.now;
  Date.now=()=>now;
  t.after(()=>{Date.now=original});
  const landing=await worker.fetch(new Request(origin+'/?liff.state='+encodeURIComponent(lookupPath)),f.env,{});
  assert.ok((await landing.text()).includes('const TARGET_PATH = "'+lookupPath+'"'));
  const pageRes=await worker.fetch(new Request(origin+lookupPath),f.env,{});
  const html=await pageRes.text();
  assert.equal(pageRes.status,200);
  assert.equal((await worker.fetch(request('00123',''),f.env,{})).status,401);
  Date.now=original;
  const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:375,height:760}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.hostname==='static.line-scdn.net')return route.fulfill({contentType:'application/javascript',body:"window.liff={init:async()=>{},isLoggedIn:()=>true,getIDToken:()=> 'test-id'}"});
    if(req.url()===origin+lookupPath)return route.fulfill({contentType:'text/html',body:html});
    if(req.url()===origin+api){
      const response=await queryAttendance(new Request(req.url(),{method:req.method(),headers:req.headers(),body:req.postData()}),f.env,async()=>({lineUserId:'visitor-mobile'}),()=>now);
      return route.fulfill({contentType:'application/json',status:response.status,body:await response.text()});
    }
    return route.abort();
  });
  await page.clock.install();
  await page.goto(origin+lookupPath);
  const field=page.getByLabel('姓名或工號');
  await page.getByText('更新時間',{exact:false}).waitFor();
  const summaryRows=page.locator('#summary tbody tr');
  assert.deepEqual(await summaryRows.allTextContents(),['總計163','本國43','外籍40','國籍待確認80']);
  await page.getByText('報名 4 筆｜已簽到 1 筆｜未簽到 3 筆').waitFor();
  f.sqlite.exec("PRAGMA query_only=OFF");
  f.sqlite.prepare("INSERT INTO welfare_activity_checkins(id,event_id,line_user_id,checked_at,raw_payload) VALUES('more',?,'c','2026-12-19 15:16:00',?)").run(event,JSON.stringify({attendance_count:2}));
  f.sqlite.exec("PRAGMA query_only=ON");
  await page.clock.fastForward(15000);
  await page.getByText('報名 4 筆｜已簽到 2 筆｜未簽到 2 筆').waitFor();
  assert.deepEqual(await summaryRows.allTextContents(),['總計165','本國43','外籍40','國籍待確認82']);
  const admin = await (await f.call('/admin-api/activity-form?event_id='+event)).json();
  assert.deepEqual(admin.party_totals.total,{expected:16,arrived:5});
  assert.equal(admin.checked_in_count,2);
  await page.getByRole('button',{name:'更新人數'}).click();
  await page.getByText('更新時間',{exact:false}).waitFor();
  await field.fill('甲');await field.press('Enter');
  await page.getByText('已完成簽到').waitFor();
  await page.getByText('清除').click();assert.equal(await field.inputValue(),'');
  for(const [keyword,label] of [['00124','尚未簽到'],['測','請多輸入幾個字'],['ati','尚未簽到'],['不存在','查無報名紀錄']]){
    await field.fill(keyword);await page.getByRole('button',{name:'查詢',exact:true}).click();await page.getByText(label).waitFor();
  }
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.clock.fastForward(cutoff-now+500);
  await page.getByText('活動出席查詢已結束。').waitFor({timeout:2000});
  assert.ok(await field.isHidden());assert.deepEqual(errors,[]);
});
