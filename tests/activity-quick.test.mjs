import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { Miniflare } from 'miniflare';
import qrcode from '../src/vendor/qrcode-generator.mjs';

const source='櫻Joy聖誕夜｜愛麗絲怪獸飛龍夢遊仙境聖誕派對';
const schema={version:1,fields:[
  {id:'employee_id',label:'工號',type:'text',required:true,help:'工號填寫錯誤視同放棄報名'},
  {id:'employee_name',label:'員工姓名',type:'text',required:true},
  {id:'department_name',label:'部門名稱',type:'text',required:true},
  {id:'employee_phone',label:'員工手機號碼',type:'tel',required:true},
  ...[['total_attendees','報名人數(包含員工本人)','含本人總數最少1'],['companions_0_12','攜眷人數 0-12y'],
      ['companions_12_65','攜眷人數 13y-65y'],['companions_66_plus','攜眷人數 66y以上'],
      ['gift_exchange_participants','參加交換禮物人數','禮物金額不可低於300']]
    .map(([id,label,help],i)=>({id,label,help:help||'員工本人不用填',type:'number',required:i===0,min:i?0:1,max:10000})),
  {id:'has_performance',label:'是否有唱歌或其他才藝表演',type:'select',options:['是','否'],required:false},
  {id:'performance_song',label:'請提供曲目名稱（歌名、歌手、表演者名稱）',type:'textarea',required:false,showWhen:{field:'has_performance',equals:'是'}}
],rules:[
  {type:'sum',target:'total_attendees',fields:['companions_0_12','companions_12_65','companions_66_plus'],constant:1,message:'報名人數須等於本人加上攜眷人數。'},
  {type:'max',target:'gift_exchange_participants',other:'total_attendees',message:'交換禮物人數不可超過報名人數。'}
]};
const origin='https://isolated.test', practice='/admin-api/activity-practice', ui='/activity-checkin-admin';
const history='/admin-api/activity-checkin?view=history';
const migration=name=>readFileSync(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8');

test('December 19 template, independent rehearsal and draft through the isolated Worker', {timeout:90000},async t=>{
  const script=process.env.STORE_APP_BUNDLE?readFileSync(process.env.STORE_APP_BUNDLE,'utf8'):
    (await build({entryPoints:['src/index.js'],bundle:true,write:false,format:'esm',platform:'browser',target:'es2022'})).outputFiles[0].text;
  const outbound=[], verifications=[];
  const mf=new Miniflare({modules:true,script,compatibilityDate:'2026-05-08',d1Databases:{DB:'practice-'+crypto.randomUUID()},
    d1Persist:false,r2Buckets:['R2_BUCKET'],r2Persist:false,bindings:{SAKURA_LIFF_ID:'0000000000-sandbox'},
    outboundService:async r=>{
      if(r.url==='https://api.line.me/oauth2/v2.1/verify' && r.method==='POST'){
        const data=new URLSearchParams(await r.text());
        const token=data.get('id_token');
        if(data.get('client_id')==='0000000000' && ['mock-admin','mock-guest'].includes(token)){
          verifications.push(token);
          return Response.json({sub:token==='mock-admin'?'test-user':'unknown-guest'});
        }
      }
      outbound.push(r.url);return new Response('Blocked',{status:403});
    }});
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');
  async function sql(source){
    for(const s of source.replace(/^\s*--.*$/gm,'').split(';').filter(s=>s.trim()))await db.prepare(s).run();
  }
  const call=(path,body,token='test')=>mf.dispatchFetch(origin+path,{method:body?'POST':'GET',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  await sql(migration('0002_admin_users').split('INSERT OR IGNORE')[0]);
  await sql('ALTER TABLE admin_users ADD COLUMN line_user_id TEXT');
  await sql(migration('0020_admin_uid_whitelist').split('INSERT OR IGNORE')[0]);
  await sql(migration('0013_line_keyword_rules').split('INSERT OR IGNORE')[0]);
  await sql(migration('0010_welfare_operations').match(/CREATE TABLE IF NOT EXISTS welfare_audit_events[^;]+;/)[0]);
  await sql(`CREATE TABLE admin_user_permissions(user_id,business_unit,review_stage,active);
    INSERT INTO admin_users(id,username,password,display_name,role,business_units,active,line_user_id)
      VALUES (7,'test','disabled','測試管理員','admin','activities,clubs',1,'test-user'),
      (8,'club','disabled','社團','club_editor','clubs',1,'club-user');
    INSERT INTO admin_uid_whitelist(line_user_id,role,allowed_modules,active)
      VALUES('test-user','admin','activities,clubs',1),('club-user','club_editor','clubs',1);
    INSERT INTO admin_sessions(token,user_id,expires_at) VALUES('test',7,'2099-01-01'),('club',8,'2099-01-01');`);
  await (await call('/api/activity-checkin')).text();
  await sql(migration('0031_activity_registration_window'));await sql(migration('0058_activity_attendance_over_registration'));
  const forms=migration('0029_activity_registration_forms');
  await sql(forms.slice(forms.indexOf('CREATE TABLE IF NOT EXISTS welfare_activity_forms')));
  await sql(migration('0034_clubs_and_highlights').split('CREATE TABLE IF NOT EXISTS welfare_club_media')[0]);
  await db.prepare(`INSERT INTO welfare_activity_events
    (id,title,location,description,status,audience_scope,qr_token,start_at,end_at,registration_start_at,registration_end_at,checkin_start_at,checkin_end_at)
    VALUES ('fixture',?,'測試會場','活動內容','active','["employee"]','original-private-token','2026-12-19 15:30:00','2026-12-19 20:00:00',
    '2026-12-14 09:00:00','2026-12-14 10:30:00','2026-12-19 12:00:00','2026-12-19 18:30:00')`).bind(source).run();
  await db.prepare("INSERT INTO welfare_activity_forms VALUES('fixture',17,?,'test','2026-11-01')").bind(JSON.stringify(schema)).run();
  const snapshot=async()=>Promise.all(['events','forms','registrations','checkins'].map(async table=>
    (await db.prepare('SELECT * FROM welfare_activity_'+table).all()).results));
  const before=await snapshot();
  assert.equal((await call(practice,null,'invalid')).status,403);
  assert.equal((await call(practice+'?event_id=fixture',null,'club')).status,403);
  assert.equal((await call(practice,null,'club')).status,404);
  assert.equal((await call(practice+'?event_id=fixture',{action:'save_event'})).status,400);
  const payload=await (await call(practice)).json();
  assert.equal(payload.event.revision,17);
  assert.equal(payload.schema.fields.length,11);
  assert.doesNotMatch(JSON.stringify(payload),/original-private-token|test-user/);
  assert.match(payload.qr,/^data:image\/gif;base64,/);
  const target=ui+'?view=practice&event_id=fixture';
  const expected=qrcode(0,'M');
  expected.addData('https://liff.line.me/0000000000-sandbox'+target,'Byte');
  expected.make();
  assert.equal(payload.qr,expected.createDataURL(5,20));
  const landing=async dest=>(await call('/?liff.state='+encodeURIComponent(dest))).text();
  assert.ok((await landing(target)).includes('const TARGET_PATH = '+JSON.stringify(target)));
  for (const dest of [target.replace('practice','quick'),target+'&other=1','//elsewhere.test'+target]) {
    assert.ok(!(await landing(dest)).includes('const TARGET_PATH = '+JSON.stringify(dest)));
  }
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL});
  t.after(()=>browser.close());
  const errors=[],posts=[];
  const makePage=async (width,lineToken=null)=>{
    const page=await browser.newPage({viewport:{width,height:850},timezoneId:'America/New_York',serviceWorkers:'block'});
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>errors.push(e.message));
    if(!lineToken)await page.addInitScript(()=>localStorage.setItem('sakura_admin_session','{"token":"test"}'));
    await page.route('**/*',async route=>{
      const r=route.request(),url=new URL(r.url());
      if(lineToken && url.href==='https://static.line-scdn.net/liff/edge/2/sdk.js'){
        return route.fulfill({contentType:'application/javascript',body:
          'window.liff={init:async opts=>{if(opts.liffId!=="0000000000-sandbox")throw Error("Unexpected LIFF app")},isLoggedIn:()=>true,getIDToken:()=>'+JSON.stringify(lineToken)+'};'});
      }
      if(url.origin!==origin)return route.abort();
      if(r.method()==='POST')posts.push({path:url.pathname+url.search,body:r.postDataJSON()});
      const headers={...r.headers()};delete headers['content-length'];delete headers['accept-encoding'];
      const res=await mf.dispatchFetch(url.href,{method:r.method(),headers,body:r.postDataBuffer()||undefined});
      const responseHeaders=Object.fromEntries(res.headers);
      delete responseHeaders['content-encoding'];delete responseHeaders['content-length'];
      await route.fulfill({status:res.status,headers:responseHeaders,body:Buffer.from(await res.arrayBuffer())});
    });
    return page;
  };
  const mobile=await makePage(390),desktop=await makePage(1366);
  const checkWidth=async page=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  const capture=async(page,name)=>{
    if(process.env.ACTIVITY_PRACTICE_OUTPUT)await page.screenshot({path:join(process.env.ACTIVITY_PRACTICE_OUTPUT,name+'.png'),fullPage:true});
  };
  for(const token of ['mock-admin','mock-guest']){
    const phone=await makePage(390,token);
    await phone.goto(origin+'/?liff.state='+encodeURIComponent(target),{waitUntil:'commit'});
    await phone.waitForURL(origin+target);
    if(token==='mock-admin'){
      await phone.getByText(source,{exact:true}).waitFor();
      await phone.locator('#register').click();
      await phone.getByText(/報名 1 筆／4 人/).waitFor();
      await phone.reload();
      await phone.getByText(/報名 0 筆/).waitFor();
    }else{
      await phone.locator('#recover').waitFor();
      assert.equal(await phone.locator('#work').isVisible(),false);
      assert.equal(await phone.locator('#source').textContent(),'');
    }
    assert.ok(verifications.includes(token));
    await phone.close();
  }
  await mobile.goto(origin+ui+'?view=history&filter=all&embedded=1');
  await mobile.getByRole('link',{name:'獨立測試',exact:true}).click();
  assert.equal(mobile.url(),origin+target+'&embedded=1');
  await mobile.getByText(source,{exact:true}).waitFor();
  assert.equal(await mobile.locator('#create').count(),0);
  const answer=id=>mobile.locator('#af-answer-'+id);
  await answer('total_attendees').fill('3');
  await mobile.locator('#register').click();
  await mobile.getByText(schema.rules[0].message,{exact:true}).waitFor();
  assert.equal(await answer('total_attendees').inputValue(),'3');
  await answer('total_attendees').fill('4');await answer('gift_exchange_participants').fill('5');
  await mobile.locator('#register').click();
  await mobile.getByText(schema.rules[1].message,{exact:true}).waitFor();
  await answer('gift_exchange_participants').fill('3');
  await answer('has_performance').selectOption('是');
  await answer('performance_song').fill('測試曲目');
  await mobile.locator('#register').click();
  const count=mobile.getByLabel('實到人數（含本人）');
  await count.waitFor();assert.equal(await count.inputValue(),'4');
  await count.fill('6');await mobile.getByText('模擬簽到',{exact:true}).click();
  await mobile.getByText(/實到人數須為 1 至 4 人/).waitFor();
  await count.fill('3');await mobile.getByText('模擬簽到',{exact:true}).click();
  await mobile.getByText(/實到 3 人 · 差異 -1 人/).waitFor();
  await mobile.locator('#register').click();await mobile.getByText(/報名 2 筆／8 人/).waitFor();
  await checkWidth(mobile);
  const lines=await mobile.locator('#preview tr').evaluateAll(rows=>rows.map(row=>Array.from(row.cells,c=>c.textContent)));
  assert.equal(lines.length,3);assert.equal(lines[0].length,20);assert.equal(lines[1][5],'3');assert.equal(lines[2][5],'');
  assert.equal(lines[1][12],'4');assert.equal(lines[1][18],'測試曲目');
  await mobile.locator('summary').click();
  assert.ok(await mobile.locator('#testQr').evaluate(e=>e.naturalWidth>100));
  await capture(mobile,'practice-mobile');
  for(const format of ['xlsx','csv']){
    const [download]=await Promise.all([mobile.waitForEvent('download'),mobile.locator('[data-format='+format+']').click()]);
    assert.match(download.suggestedFilename(),/^測試用/);
    const path=await download.path(),bytes=readFileSync(path);
    if(process.env.ACTIVITY_PRACTICE_OUTPUT)await download.saveAs(join(process.env.ACTIVITY_PRACTICE_OUTPUT,'demo.'+format));
    if(format==='xlsx')assert.equal(bytes.slice(0,2).toString(),'PK');
    for(const text of [...lines[0],'測試曲目','測試帳號 2'])assert.ok(bytes.includes(Buffer.from(text)),text);
    assert.ok(!bytes.includes(Buffer.from('original-private-token')));
  }
  await desktop.goto(origin+ui+'?view=practice&event_id=fixture');
  await desktop.getByText(/報名 0 筆/).waitFor();
  await desktop.locator('#register').click();await desktop.getByLabel('實到人數（含本人）').fill('3');
  await desktop.getByText('模擬簽到',{exact:true}).click();
  await desktop.getByText(/差異 -1 人/).waitFor();await checkWidth(desktop);
  await capture(desktop,'practice-desktop');
  mobile.once('dialog',d=>d.accept());await mobile.locator('#clear').click();
  assert.equal(await mobile.locator('#preview table').count(),0);
  assert.ok(posts.every(p=>p.path===practice+'?event_id=fixture'));
  assert.deepEqual(await snapshot(),before);
  await mobile.getByRole('link',{name:'另選活動'}).click();
  await mobile.getByRole('link',{name:'快速建立',exact:true}).click();
  assert.equal(mobile.url(),origin+ui+'?view=quick&event_id=fixture&embedded=1');
  await mobile.locator('#day').fill('2027-01-03');
  await mobile.locator('input[name=title]').fill('隔離草稿');
  assert.equal(await mobile.locator('input[name=registration_start_at]').inputValue(),'2026-12-29T09:00');
  assert.equal(await mobile.locator('input[name=checkin_end_at]').inputValue(),'2027-01-03T18:30');
  await checkWidth(mobile);await capture(mobile,'quick-mobile');
  mobile.once('dialog',d=>d.dismiss());await mobile.locator('#create').click();
  assert.deepEqual(await snapshot(),before);
  mobile.once('dialog',d=>d.accept());await mobile.locator('#create').click();
  const edit=mobile.getByText('編輯新草稿',{exact:true});await edit.waitFor();
  const link=await edit.getAttribute('href');
  const request=posts.at(-1);
  assert.equal(request.path,history);
  assert.equal((await call(history,request.body)).status,200);
  const invalid=structuredClone(request.body);invalid.data.request_id=crypto.randomUUID();
  invalid.data.quick.revision=16;
  assert.equal((await call(history,invalid)).status,409);
  invalid.data.quick.revision=17;invalid.data.quick.end_at=invalid.data.quick.start_at;
  assert.equal((await call(history,invalid)).status,400);
  const after=await snapshot();
  assert.equal(after[0].length,2);assert.equal(after[1].length,2);
  assert.deepEqual(after[0].find(e=>e.id==='fixture'),before[0][0]);
  assert.deepEqual(after.slice(2),before.slice(2));
  const draft=after[0].find(e=>e.id!=='fixture');
  assert.equal(draft.status,'draft');assert.equal(draft.title,'隔離草稿');
  assert.equal(draft.audience_scope,'["employee"]');assert.equal(draft.allow_attendance_over_registration,0);
  assert.notEqual(draft.qr_token,'original-private-token');
  assert.equal(draft.start_at,'2027-01-03 15:30:00');
  assert.deepEqual(JSON.parse(after[1].find(f=>f.event_id===draft.id).schema_json),schema);
  await desktop.goto(origin+link);
  await desktop.waitForFunction(()=>document.querySelector('#eventForm [name=title]')?.value==='隔離草稿');
  for(const view of ['quick','practice'])assert.equal(await desktop.locator('a[href="/activity-checkin-admin?view='+view+'"]').count(),1);
  assert.equal(await desktop.locator('#eventForm [name=status]').inputValue(),'draft');
  await desktop.getByRole('combobox',{name:'上限欄位'}).waitFor();
  assert.equal(await desktop.getByRole('combobox',{name:'上限欄位'}).inputValue(),'total_attendees');
  await desktop.locator('#af-roster-open').click();
  await desktop.getByText('匯出預覽',{exact:true}).click();
  await desktop.getByText(/共 0 筆，預覽/).waitFor();
  const rehearsal=structuredClone(posts.find(p=>p.body.format==='csv').body);
  rehearsal.format='preview';
  const draftApi=practice+'?event_id='+draft.id;
  assert.equal((await call(draftApi,rehearsal)).status,409);
  rehearsal.revision=1;
  rehearsal.entries[0].actual=6;
  assert.equal((await call(draftApi,rehearsal)).status,400);
  await db.prepare('UPDATE welfare_activity_events SET allow_attendance_over_registration=1 WHERE id=?').bind(draft.id).run();
  rehearsal.allowOver=true;
  const updated=await snapshot();
  const result=await (await call(draftApi,rehearsal)).json();
  assert.equal(result.counts[0].count,4);
  assert.equal(result.counts[0].actual,6);
  assert.equal((await call(draftApi,{...rehearsal,entries:Array(21).fill(rehearsal.entries[0])})).status,400);
  assert.deepEqual(await snapshot(),updated);
  // Only isolated D1 receives the fixture. The browser must export a single household
  // even when several tickets in the frozen family roster have won.
  await sql(migration('0056_activity_lottery'));
  await sql('CREATE TABLE IF NOT EXISTS welfare_members(line_user_id,employee_no,member_type,status,bind_status)');
  await db.prepare("INSERT INTO welfare_activity_registrations VALUES('reg-test',?,'test-line-fake','範例員工',1,?,?,?)")
    .bind(draft.id,JSON.stringify(schema),JSON.stringify(rehearsal.entries[0].answers),'2026-12-14 09:25:00').run();
  await db.prepare("INSERT INTO welfare_activity_checkins(id,event_id,line_user_id,raw_payload) VALUES('att-test',?,'test-line-fake',?)")
    .bind(draft.id,JSON.stringify({attendance_count:4})).run();
  await db.prepare('INSERT INTO welfare_activity_lotteries VALUES(?,1,?)').bind(draft.id,JSON.stringify({
    mode:'with_family',roster:[['reg-test','範例員工',4,4]],prizes:[{id:'example',name:'測試禮券'}],
    winners:[{ticket:0,prizeId:'example',status:'claimed'},{ticket:3,prizeId:'example',status:'drawn'}]
  })).run();
  const beforeDownload=await snapshot();
  const registeredAnswers = rehearsal.entries[0].answers;
  for (const keyword of [registeredAnswers.employee_name, registeredAnswers.employee_id]) {
    assert.ok(keyword);
    const params = new URLSearchParams({ event_id: draft.id, roster_keyword: keyword });
    const response = await call('/admin-api/activity-form?' + params);
    assert.equal(response.status, 200);
    const roster = await response.json();
    assert.equal(roster.roster_match_count, 1);
    assert.equal(roster.roster_page_size, 50);
    assert.equal(roster.registrations[0].employee_no, registeredAnswers.employee_id);
    assert.equal(roster.registrations[0].checked_in, true);
  }
  await desktop.getByText('收合預覽',{exact:true}).click();
  await desktop.getByText('匯出預覽',{exact:true}).click();
  await desktop.getByText('眷屬 3｜測試禮券（待領獎，0001-3）',{exact:true}).waitFor();
  for (const format of ['xlsx','csv']) {
    const [file]=await Promise.all([desktop.waitForEvent('download'),desktop.locator('[data-roster-format='+format+']').click()]);
    assert.match(file.suggestedFilename(),/報名簽到表與中獎名單/);
    const bytes=readFileSync(await file.path());
    for(const value of ['眷屬 3｜測試禮券','測試禮券（已領獎，0001）'])assert.ok(bytes.includes(Buffer.from(value)));
    if(format==='xlsx')assert.ok(bytes.includes(Buffer.from('xl/worksheets/sheet2.xml')));
    assert.ok(!bytes.includes(Buffer.from('test-line-fake')));
  }
  assert.deepEqual(await snapshot(),beforeDownload);
  assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
});
