import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Script } from 'node:vm';
import { pathToFileURL } from 'node:url';
import { handleActivityHistory } from '../src/activity-history.js';
import { normalizeActivityForm } from '../src/activity-form-schema.js';
const bundle=process.env.STORE_APP_BUNDLE;
const liveOrigin=process.env.ACTIVITY_HISTORY_LIVE_UI==='1'
  ?'https://sakura-welfare-platform.fangwl591021.workers.dev':'';
const {default:worker}=await import(bundle?pathToFileURL(bundle).href:'../src/index.js');

function readAdminPage(path){
  if(liveOrigin)return fetch(liveOrigin+path,{redirect:'error',signal:AbortSignal.timeout(10000)});
  return worker.fetch(new Request('https://isolated.test'+path),{},{});
}

function fixture(t) {
  const sqlite=new DatabaseSync(':memory:');
  t.after(()=>sqlite.close());
  sqlite.exec(`
    CREATE TABLE welfare_activity_events (
      id TEXT PRIMARY KEY,title,description DEFAULT '',location DEFAULT '',cover_image_url DEFAULT '',cover_image_key DEFAULT '',
      audience_scope DEFAULT '["all"]',start_at DEFAULT '',end_at DEFAULT '',checkin_start_at DEFAULT '',checkin_end_at DEFAULT '',
      registration_start_at DEFAULT '',registration_end_at DEFAULT '',status,qr_token UNIQUE,created_at DEFAULT '2026-01-01',updated_at DEFAULT '');
    CREATE TABLE welfare_activity_forms(event_id,revision,schema_json,created_by,created_at,PRIMARY KEY(event_id,revision));
    CREATE TABLE welfare_audit_events(id TEXT PRIMARY KEY,actor_id,event_type,target_type,target_id,summary,raw_json);
    CREATE TABLE welfare_activity_club_links(id TEXT PRIMARY KEY,club_id,content_json);
    INSERT INTO welfare_activity_events(id,title,location,status,start_at,end_at,qr_token)
      VALUES ('old','過往家庭日','台中','active','2001-08-02 14:00:00','','old-qr'),
             ('open','長期活動','台中','active','2001-08-01 14:00:00','2099-08-01 14:00:00','open-qr'),
             ('draft','草稿','台北','draft','2001-08-03T00:30:00+08:00','','draft-qr'),
             ('club','社團旅行','台北','archived','','','club-qr');
    INSERT INTO welfare_activity_club_links VALUES ('club','club-one','{"mode":"free","old_only":"do not copy"}');
    UPDATE welfare_activity_events SET description='活動說明',cover_image_url='/file/example',cover_image_key='workspace/activity/example',
      audience_scope='["employee"]',checkin_start_at='2001-08-02 13:00:00',registration_start_at='2001-07-01 08:00:00' WHERE id='old';
    INSERT INTO welfare_activity_forms VALUES ('old',1,'{"fields":["old"]}','admin','2001-01-01'),('old',2,'{"fields":["latest"]}','admin','2001-02-01');
    CREATE TABLE welfare_activity_registrations(id,event_id);
    INSERT INTO welfare_activity_registrations VALUES ('registration','old');
    CREATE TABLE welfare_activity_checkins(id,event_id,checked_at DEFAULT '',raw_payload DEFAULT '');
    INSERT INTO welfare_activity_checkins(id,event_id) VALUES ('checkin','old');
    CREATE TABLE line_keyword_rules(id,keyword,active,action_type,metadata_json);
    CREATE TABLE admin_users(id,username,display_name,role,business_units,active,line_user_id DEFAULT '');
    CREATE TABLE admin_sessions(token,user_id,expires_at);
    INSERT INTO admin_users(id,username,display_name,role,business_units,active) VALUES('admin','fixture','fixture','admin','*',1);
    INSERT INTO admin_sessions VALUES('fixture','admin','2099-01-01T00:00:00.000Z');
    CREATE TABLE welfare_activity_lotteries(event_id);
    INSERT INTO welfare_activity_lotteries VALUES ('old');
  `);
  function prepare(sql,args=[]) {
    return {
      bind(...values) {
        assert.ok(values.length <= 100, 'D1 caps a statement at 100 bound parameters');
        return prepare(sql,values);
      },
      first:()=>sqlite.prepare(sql).get(...args) || null,
      all:()=>({results:sqlite.prepare(sql).all(...args)}),
      run:()=>sqlite.prepare(sql).run(...args)
    };
  }
  const db={prepare,batch(stmts){
    sqlite.exec('BEGIN');
    try {
      const results=stmts.map(stmt=>stmt.all());
      sqlite.exec('COMMIT');
      return results;
    }catch(error){sqlite.exec('ROLLBACK');throw error;}
  }};
  const path='/admin-api/activity-checkin?view=history';
  const post=(action,id,request_id,actor='admin:fixture')=>handleActivityHistory(new Request('https://isolated.test'+path,{
    method:'POST',body:JSON.stringify({action,data:{id,request_id}})
  }),db,actor);
  return {sqlite,db,
    list:(query='',actor='admin:fixture')=>handleActivityHistory(new Request('https://isolated.test'+path+query),db,actor),
    post,copy:(...args)=>post('copy_event',...args)};
}

test('history shows past events, searches, filters and pages within existing roles',async t=>{
  const f=fixture(t);
  const ids=async response=>(await (await response).json()).events.map(row=>row.id);
  assert.deepEqual(await ids(f.list()),['old']);
  assert.deepEqual(await ids(f.list('', 'editor:activity_editor:one')),['old']);
  assert.deepEqual(await ids(f.list('&filter=hidden', 'editor:club_editor:one')),['club']);
  assert.deepEqual(await ids(f.list('&filter=draft')),['draft']);
  assert.deepEqual(await ids(f.list('&filter=all&q='+encodeURIComponent('台北'))),['draft']);
  assert.equal((await f.list('&page=0')).status,400);
  for(let i=0;i<26;i++){
    f.sqlite.prepare("INSERT INTO welfare_activity_events(id,title,status,start_at,qr_token) VALUES (?,?,'closed','2000-01-01',?)")
      .run('past-'+i,'歷史活動 '+i,'qr-'+i);
  }
  const first=await (await f.list()).json(),second=await (await f.list('&page=2')).json();
  assert.equal(first.events.length,25);
  assert.equal(first.has_next,true);
  assert.equal(second.events.length,2);
  assert.equal(second.has_next,false);
});

test('copies content and latest form once into a separate draft with blank dates and fresh QR',async t=>{
  const f=fixture(t);
  const id=crypto.randomUUID();
  const response=await f.copy('old',id);
  assert.equal(response.status,200);
  assert.deepEqual((await response.json()).draft,{id,title:'過往家庭日（複製）'});
  const draft=f.sqlite.prepare('SELECT * FROM welfare_activity_events WHERE id=?').get(id);
  assert.equal(draft.status,'draft');
  assert.equal(draft.location,'台中');
  assert.equal(draft.description,'活動說明');
  assert.equal(draft.cover_image_key,'workspace/activity/example');
  assert.equal(draft.audience_scope,'["employee"]');
  assert.notEqual(draft.qr_token,'old-qr');
  for(const field of ['start_at','end_at','registration_start_at','registration_end_at','checkin_start_at','checkin_end_at']){
    assert.equal(draft[field],'');
  }
  const form=f.sqlite.prepare('SELECT revision,schema_json FROM welfare_activity_forms WHERE event_id=?').get(id);
  assert.equal(form.revision,1);
  assert.equal(form.schema_json,'{"fields":["latest"]}');
  for(const table of ['welfare_activity_checkins','welfare_activity_registrations','welfare_activity_lotteries']){
    assert.equal(f.sqlite.prepare('SELECT event_id FROM '+table).all()[0].event_id,'old');
    assert.equal(f.sqlite.prepare('SELECT count(*) AS size FROM '+table).get().size,1);
  }
  assert.equal((await f.copy('old',id)).status,200);
  assert.equal(f.sqlite.prepare('SELECT count(*) AS size FROM welfare_audit_events').get().size,1);
  assert.equal((await f.copy('old',id,'admin:other')).status,409);
  assert.equal((await f.copy('club',crypto.randomUUID(),'editor:activity_editor:one')).status,409);
  const clubDraft=crypto.randomUUID();
  assert.equal((await f.copy('club',clubDraft,'editor:club_editor:one')).status,200);
  const link=f.sqlite.prepare('SELECT club_id,content_json FROM welfare_activity_club_links WHERE id=?').get(clubDraft);
  assert.equal(link.club_id,'club-one');
  assert.deepEqual(JSON.parse(link.content_json),{club_id:'club-one',kind:'club',mode:'free'});
});

test('dashboard loads a copied draft outside the first 100 activities', async t => {
  const f = fixture(t);
  const insert = f.sqlite.prepare("INSERT INTO welfare_activity_events(id,title,status,start_at,qr_token) VALUES (?,?,'active','2099-09-01',?)");
  for (let i = 0; i < 100; i++) insert.run('future-'+i, '測試活動 '+i, 'qr-'+i);
  f.sqlite.prepare('INSERT INTO line_keyword_rules VALUES(?,?,?,?,?)')
    .run('activity-checkin:future-0','測試簽到',1,'custom_flow',JSON.stringify({flow:'activity_keyword_checkin',event_id:'future-0'}));
  const id = crypto.randomUUID();
  assert.equal((await f.copy('old',id)).status,200);
  const response = await worker.fetch(new Request('https://isolated.test/admin-api/activity-checkin?event_id='+id,{
    headers:{Authorization:'Bearer fixture'}
  }),{DB:f.db},{});
  assert.equal(response.status,200);
  const data = await response.json();
  assert.equal(data.selected_event_id,id);
  assert.equal(data.events.length,101);
  assert.equal(data.events.find(event=>event.id==='future-0').checkin_keyword,'測試簽到');
  const draft = data.events.find(event=>event.id===id);
  assert.equal(draft.title,'過往家庭日（複製）');
  assert.equal(draft.description,'活動說明');
  assert.equal(draft.location,'台中');
  assert.equal(draft.status,'draft');
  assert.equal(draft.copied_draft,true);
});

test('hiding is scoped and reversible with no changes to activity data or history',async t=>{
  const f=fixture(t);
  const event=id=>({...f.sqlite.prepare('SELECT * FROM welfare_activity_events WHERE id=?').get(id)});
  const original=event('old');
  const historyTables=['welfare_activity_registrations','welfare_activity_checkins','welfare_activity_lotteries','welfare_activity_forms'];
  const readHistory=()=>historyTables.map(table=>f.sqlite.prepare('SELECT * FROM '+table).all());
  const history=readHistory();
  const hideId=crypto.randomUUID(),restoreId=crypto.randomUUID();
  assert.equal((await f.post('hide_event','old',hideId,'editor:club_editor:one')).status,409);
  assert.deepEqual(event('old'),original);
  const hide=await f.post('hide_event','old',hideId);
  assert.deepEqual(await hide.json(),{success:true,status:'archived'});
  assert.deepEqual({...event('old'),updated_at:original.updated_at},{...original,status:'archived'});
  assert.equal((await f.post('hide_event','old',hideId)).status,200);
  assert.equal((await f.post('restore_event','old',restoreId,'editor:club_editor:one')).status,409);
  assert.deepEqual(await (await f.post('restore_event','old',restoreId)).json(),{success:true,status:'active'});
  assert.equal((await f.post('hide_event','old',hideId)).status,200);
  assert.equal(event('old').status,'active');
  assert.deepEqual({...event('old'),updated_at:original.updated_at},original);
  assert.deepEqual(readHistory(),history);
  const audit=f.sqlite.prepare('SELECT event_type,raw_json FROM welfare_audit_events ORDER BY rowid').all();
  assert.deepEqual(audit.map(row=>{
    const detail=JSON.parse(row.raw_json);
    return [row.event_type,detail.before,detail.after];
  }),[['activity_hidden','active','archived'],['activity_restored','archived','active']]);
  assert.deepEqual(await (await f.post('restore_event','club',crypto.randomUUID(),'editor:club_editor:one')).json(),
    {success:true,status:'closed'});
  assert.equal((await f.post('hide_event','draft',crypto.randomUUID())).status,200);
  assert.equal((await f.post('restore_event','draft',crypto.randomUUID())).status,200);
  assert.equal(event('draft').status,'draft');
});

test('the admin navigation places history immediately below the calendar and serves the standalone view',async()=>{
  const [adminPage,historyPage]=await Promise.all([
    readAdminPage('/sakura-admin'),
    readAdminPage('/activity-checkin-admin?view=history&embedded=1')
  ]);
  assert.equal(adminPage.status,200);
  assert.equal(historyPage.status,200);
  const admin=await adminPage.text();
  assert.match(admin,/\["activity-calendar"[^\n]+\],\["activity-history"/);
  assert.match(admin,/activity-checkin-admin\?view=history&embedded=1/);
  const history=await historyPage.text();
  assert.match(history,/<h1>活動列表總覽<\/h1>/);
  for(const [,script] of history.matchAll(/<script>([\s\S]*?)<\/script>/g))new Script(script);
});

test('a browser can edit a past event, hide and restore it, and open a copied draft',
  {skip:!process.env.PLAYWRIGHT_CHANNEL&&!bundle,timeout:25000},async t=>{
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL});
  t.after(()=>browser.close());
  const f=fixture(t), origin='https://isolated.test';
  f.sqlite.prepare("UPDATE welfare_activity_events SET status='closed' WHERE id='club'").run();
  f.sqlite.prepare("UPDATE welfare_activity_forms SET schema_json=? WHERE event_id='old' AND revision=2")
    .run(JSON.stringify(normalizeActivityForm({
      fields:[
        {id:'department',label:'部門',help:'請填部門名稱',type:'text',required:true},
        {id:'total',label:'報名人數',type:'number'},
        {id:'gift',label:'交換禮物人數',type:'number'},
        {id:'guests',label:'眷屬人數',type:'number'}
      ],
      rules:[{type:'max',target:'gift',other:'total',message:'交換禮物人數不可超過報名人數。'}]
    })));
  // The live check replays only the HTML. Every interaction uses the in-memory fixture.
  const renderPaths=['/activity-checkin-admin','/activity-checkin-admin?view=history&embedded=1'];
  const renderedPages=new Map(await Promise.all(renderPaths.map(async path=>{
    const response=await readAdminPage(path);
    assert.equal(response.status,200);
    return [path,await response.text()];
  })));
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(7000);
  const errors=[];
  let interruptDraftLoad = false;
  let savedRuleRequest;
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/activity-checkin-admin'){
      const path=url.searchParams.get('view')==='history'?renderPaths[1]:renderPaths[0];
      return route.fulfill({contentType:'text/html;charset=UTF-8',body:renderedPages.get(path)});
    }
    if(url.pathname==='/admin-api/activity-checkin'&&url.searchParams.get('view')==='history'){
      const body=req.method()==='POST'?req.postDataJSON():null;
      const response=body?await f.post(body.action,body.data.id,body.data.request_id):await f.list(url.search.replace('?view=history',''));
      return route.fulfill({status:response.status,json:await response.json()});
    }
    if(url.pathname==='/admin-api/activity-checkin'){
      const id=url.searchParams.get('event_id'),event=id
        ? f.sqlite.prepare('SELECT * FROM welfare_activity_events WHERE id=?').get(id)
        : f.sqlite.prepare("SELECT * FROM welfare_activity_events WHERE id='old'").get();
      if (interruptDraftLoad && event?.status === 'draft') {
        interruptDraftLoad = false;
        return route.fulfill({status:503,json:{success:false,message:'模擬暫時無法讀取草稿'}});
      }
      const response=await worker.fetch(new Request(url,{headers:{Authorization:'Bearer fixture'}}),{DB:f.db},{});
      return route.fulfill({status:response.status,json:await response.json()});
    }
    if(url.pathname==='/admin-api/editor-context')return route.fulfill({json:{role:'admin',editor:false}});
    if(url.pathname==='/admin-api/activity-form'){
      if (req.method()==='POST') {
        savedRuleRequest=req.postDataJSON();
        const schema=normalizeActivityForm(savedRuleRequest.schema);
        return route.fulfill({json:{success:true,schema,revision:2,message:'報名欄位已儲存。'}});
      }
      const saved=f.sqlite.prepare('SELECT schema_json,revision FROM welfare_activity_forms WHERE event_id=? ORDER BY revision DESC LIMIT 1')
        .get(url.searchParams.get('event_id'));
      return route.fulfill({json:{success:true,schema:saved?JSON.parse(saved.schema_json):{fields:[],rules:[]},revision:saved?.revision||0,registrations:[]}});
    }
    return route.fulfill({json:{success:true}});
  });
  await page.addInitScript(()=>localStorage.setItem('sakura_admin_session',JSON.stringify({token:'fixture'})));
  const historyUrl=origin+renderPaths[1];
  await page.goto(historyUrl);
  await page.getByText('過往家庭日',{exact:true}).waitFor();
  await page.getByRole('row',{name:/過往家庭日/}).getByRole('link',{name:'編輯',exact:true}).click();
  await page.waitForURL('**/activity-checkin-admin?event_id=old&embedded=1#eventForm');
  await page.waitForFunction(()=>document.querySelector('#eventForm [name="title"]').value==='過往家庭日');
  assert.equal(await page.locator('#eventForm [name="title"]').evaluate(el=>getComputedStyle(el).color)==='rgb(21, 86, 163)',false);
  await page.goto(historyUrl);
  await page.getByText('社團旅行',{exact:true}).waitFor();
  await page.getByRole('searchbox').fill('家庭日');
  await page.getByRole('button',{name:'搜尋',exact:true}).click();
  await page.getByText('社團旅行',{exact:true}).waitFor({state:'hidden'});
  await page.getByText('過往家庭日',{exact:true}).waitFor();
  const row=page.getByRole('row').filter({hasText:'過往家庭日'});
  page.once('dialog',dialog=>dialog.dismiss());
  await row.getByRole('button',{name:'隱藏',exact:true}).click();
  assert.equal(f.sqlite.prepare("SELECT status FROM welfare_activity_events WHERE id='old'").get().status,'active');
  page.once('dialog',dialog=>dialog.accept());
  await row.getByRole('button',{name:'隱藏',exact:true}).click();
  await row.waitFor({state:'hidden'});
  const filter=page.getByRole('combobox',{name:'顯示範圍'});
  await filter.selectOption('hidden');
  page.once('dialog',dialog=>dialog.accept());
  await row.getByRole('button',{name:'恢復顯示',exact:true}).click();
  await row.waitFor({state:'hidden'});
  await filter.selectOption('past');
  await row.getByRole('button',{name:'複製',exact:true}).click();
  await page.getByText('已建立草稿「過往家庭日（複製）」。',{exact:false}).waitFor();
  await page.getByRole('combobox',{name:'顯示範圍'}).selectOption('draft');
  await page.getByText('過往家庭日（複製）',{exact:true}).waitFor();
  interruptDraftLoad = true;
  await page.getByRole('link',{name:'編輯新草稿'}).click();
  await page.waitForURL('**/activity-checkin-admin?event_id=*&embedded=1#eventForm');
  await page.getByText(/活動載入失敗：模擬暫時無法讀取草稿/).waitFor();
  const submit = page.locator('#eventForm button[type=submit]');
  assert.equal(await submit.isDisabled(),true);
  await page.locator('#af-dashboard-retry').click();
  await page.waitForFunction(()=>document.querySelector('#eventForm [name="title"]').value==='過往家庭日（複製）');
  assert.equal(await submit.isEnabled(),true);
  const color=selector=>page.locator(selector).evaluate(el=>getComputedStyle(el).color);
  for(const field of ['title','location','description']){
    assert.equal(await color('#eventForm [name="'+field+'"]'),'rgb(21, 86, 163)');
  }
  await page.waitForFunction(()=>document.querySelector('#af-fields input[type=text]')?.value==='部門');
  assert.equal(await page.locator('#af-fields input[type=text]').first().evaluate(el=>getComputedStyle(el).color),'rgb(21, 86, 163)');
  assert.notEqual(await color('#eventForm [name=start_at]'),'rgb(21, 86, 163)');
  assert.equal(await page.locator('#eventForm [name="description"]').inputValue(),'活動說明');
  assert.equal(await page.locator('#eventForm [name="location"]').inputValue(),'台中');
  assert.equal(await page.locator('#eventForm [name="status"]').inputValue(),'draft');
  assert.equal(await page.locator('#eventForm [name="start_at"]').inputValue(),'');
  const target = page.getByRole('combobox',{name:'目標欄位'});
  const upper = page.getByRole('combobox',{name:'上限欄位'});
  const method = page.getByRole('combobox',{name:'驗證方式'});
  assert.equal(await target.inputValue(),'gift');
  assert.equal(await target.locator('option:checked').textContent(),'交換禮物人數');
  assert.equal(await upper.inputValue(),'total');
  assert.equal(await upper.locator('option:checked').textContent(),'報名人數');
  assert.equal(await upper.evaluate(el=>getComputedStyle(el).color),'rgb(21, 86, 163)');

  await method.selectOption('sum');
  await method.selectOption('max');
  assert.equal(await upper.inputValue(),'total');
  await page.locator('#af-fields .af-field-editor').nth(2).getByLabel('類型').selectOption('text');
  await page.getByText('原設定「交換禮物人數」目前無法用於此規則。請重新選擇。').waitFor();
  assert.equal(await target.getAttribute('aria-invalid'),'true');
  assert.equal(await target.inputValue(),'');
  assert.equal(await upper.inputValue(),'total');
  await page.locator('#af-confirm').check();
  await page.locator('#af-save').click();
  assert.equal(savedRuleRequest,undefined);
  await target.selectOption('guests');
  assert.equal(await upper.inputValue(),'total');
  await page.locator('#af-confirm').check();
  await page.locator('#af-save').click();
  await page.getByText('報名欄位已儲存。',{exact:true}).waitFor();
  assert.deepEqual(normalizeActivityForm(savedRuleRequest.schema).rules[0],{
    type:'max',target:'guests',other:'total',message:'交換禮物人數不可超過報名人數。'
  });
  assert.deepEqual(errors,[]);
});
