import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import vm from 'node:vm';
import { chromium } from 'playwright';
import worker from '../src/index.js';
import { isVendorPrimary } from '../src/vendor-account-recovery.js';
import { buildVendorBrandChatPlan, withVendorBrandSwitchButton } from '../src/vendor-brand-chat.js';

const origin='https://portal.test', uid='U'+'1'.repeat(32), second='U'+'2'.repeat(32);
const source=readFileSync(new URL('../src/index.js',import.meta.url),'utf8');
const fn=name=>source.match(new RegExp('(?:async )?function '+name+'\\([^]*?\\n\\}'))[0];
const portal=vm.runInNewContext(source.slice(source.indexOf('async function hmacSha256Hex('),source.indexOf('const VENDOR_PORTAL_COOKIE'))+
  '\n({verifyVendorPortalToken})',{crypto,TextEncoder,TextDecoder,btoa,atob});
const dashboard=vm.runInNewContext(['getLiffId','buildLiffUrl','lineDashboardChip','lineDashboardMetricBox','lineDashboardNumber',
  'lineDashboardMoney','lineDashboardText','lineDashboardTextRow','vendorAccountButton','buildVendorLineDashboardFlex'].map(fn).join('\n')+'\nbuildVendorLineDashboardFlex',
  {URL,isVendorPrimary,lineDashboardFirst:async()=>({}),vendorQrListButton:()=>({type:'button'})});

function fixture(t) {
  const sql=new DatabaseSync(':memory:');
  for(const name of ['0008_sakura_welfare_core','0009_vendor_registration_details','0010_welfare_operations','0015_vendor_soft_hide',
    '0019_vendor_line_onboarding','0045_vendor_contract_termination','0046_vendor_line_bindings','0048_vendor_brand_management']) {
    sql.exec(readFileSync(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8'));
  }
  const email='Office@example.test', password='old-password', owner={action:'request',email:' OFFICE@example.test '};
  const add=(id,mail=email)=>sql.prepare("INSERT INTO welfare_vendors(id,name,status,email,contact_line_user_id,vendor_portal_username,vendor_portal_password)VALUES(?,?,'approved',?,?,?,?)")
    .run(id,'品牌 '+id,mail,uid,'shop-'+id,password);
  add('a');add('z','another@example.test');
  const before=()=>sql.prepare('SELECT * FROM welfare_vendors ORDER BY id').all();
  const snapshot=before();
  sql.exec(readFileSync(new URL('../migrations/0060_vendor_account_recovery.sql',import.meta.url),'utf8'));
  assert.deepEqual(before(),snapshot);
  const wrap=(q,args=[])=>({bind:(...a)=>wrap(q,a),async first(){return sql.prepare(q).get(...args)||null;},
    async all(){return {success:true,results:sql.prepare(q).all(...args)};},
    async run(){return {success:true,meta:{changes:Number(sql.prepare(q).run(...args).changes)}};}});
  const env={DB:{prepare:q=>wrap(q)},SAKURA_LIFF_ID:'000000-test',SAKURA_PUBLIC_ORIGIN:origin,
    RESEND_API_KEY:'offline-only',VENDOR_RECOVERY_EMAIL_FROM:'sender@example.test',VENDOR_PORTAL_SECRET:'test-only'};
  const out=[],unexpected=[],pending=[], original=globalThis.fetch;
  globalThis.fetch=async(url,init)=>{
    if(url==='https://api.resend.com/emails'){
      out.push(JSON.parse(init.body));
      return Response.json({}, {status:env.fail?500:200});
    }
    if(url==='https://api.line.me/oauth2/v2.1/verify'){
      const proof=new URLSearchParams(init.body).get('id_token');
      return Response.json({sub:proof==='primary'?uid:proof==='operator'?second:null});
    }
    unexpected.push(String(url));throw Error('external network blocked');
  };
  t.after(()=>{globalThis.fetch=original;sql.close();assert.deepEqual(unexpected,[]);});
  async function serve(path,data,headers={}) {
    const options=data?{method:'POST',headers:{'content-type':'application/json',origin,...Object.fromEntries(new Headers(headers))},body:JSON.stringify(data)}:{};
    const res=await worker.fetch(new Request(origin+path,options),env,{waitUntil:p=>pending.push(p)});
    await Promise.all(pending.splice(0));
    return res;
  }
  const api=async(data,headers)=>{const res=await serve('/api/vendor-account',data,headers);
    assert.match(res.headers.get('cache-control'),/no-store/);return {status:res.status,...await res.json()};};
  const login=async(password,id='a')=>(await serve('/api/vendor-login',{username:'shop-'+id,password})).json();
  const link=()=>out.at(-1).text.split('\n').find(s=>s.startsWith('https://'));
  const token=()=>new URL(link()).hash.slice(1);
  const verify=()=>api({action:'verify',token:token()});
  const reset=(token,brand='a',password='new-pass-123')=>api({action:'reset',brand,password,token});
  return {sql,env,owner,api,out,add,link,token,verify,reset,login,serve,before};
}

test('registered email alone, no tax id, no enumeration, no secrets before verification, single use',async t=>{
  const f=fixture(t),snapshot=f.before();
  const missing=await f.api({...f.owner,email:'missing@example.test'});
  assert.equal(f.out.length,0);
  const result=await f.api(f.owner);
  assert.equal(result.status,200);assert.deepEqual(missing,result);
  assert.deepEqual(Object.keys(result).sort(),['message','status','success']);
  assert.deepEqual(f.out[0].to,['Office@example.test']);
  assert.doesNotMatch(f.out[0].text,/shop-a|old-password/);
  assert.match(f.link(),/^https:\/\/portal\.test\/vendor-account#[a-f0-9]{64}$/);
  const row=f.sql.prepare('SELECT digest,expires-unixepoch() AS ttl FROM welfare_vendor_recovery').get();
  assert.ok(row.ttl>890 && row.ttl<=900);assert.notEqual(row.digest,f.token());
  assert.equal((await f.reset(f.token())).status,400);
  assert.deepEqual(await f.api(f.owner),result);assert.equal(f.out.length,1);
  const checks=await Promise.all([f.verify(),f.verify()]);
  assert.deepEqual(checks.map(x=>x.status).sort(),[200,400]);
  const {accounts,grant}=checks.find(x=>x.success);
  assert.deepEqual(accounts,[{id:'a',name:'品牌 a',username:'shop-a'}]);
  assert.deepEqual(f.before(),snapshot);
  assert.equal((await f.reset(grant,'z')).status,400);
  assert.equal((await f.reset(grant,'a','short')).status,400);
  const old=(await f.login('old-password')).data.portal_token;
  assert.ok(await portal.verifyVendorPortalToken(f.env,old));
  const resets=await Promise.all([f.reset(grant),f.reset(grant)]);
  assert.deepEqual(resets.map(x=>x.status).sort(),[200,400]);
  assert.equal(await portal.verifyVendorPortalToken(f.env,old),null);
  assert.equal((await f.login('old-password')).success,false);
  assert.match(f.before()[0].vendor_portal_password,/^vp1\$[a-f0-9]{64}\$[a-f0-9]{64}$/);
  const fresh=(await f.login('new-pass-123')).data.portal_token;
  assert.ok(await portal.verifyVendorPortalToken(f.env,fresh));
  assert.deepEqual(f.before()[1],snapshot[1]);
});

test('same mailbox receives one link, select one eligible brand only, consume sibling grants',async t=>{
  const f=fixture(t);
  for(const id of ['b','c','d','e'])f.add(id);
  f.sql.exec("UPDATE welfare_vendors SET is_hidden=1 WHERE id='c'; UPDATE welfare_vendors SET contract_end='2000-01-01' WHERE id='d'; UPDATE welfare_vendors SET contract_terminated_at='yesterday' WHERE id='e'");
  const snapshot=f.before();
  await f.api(f.owner);assert.equal(f.out.length,1);
  const {grant,accounts}=await f.verify();assert.deepEqual(accounts.map(a=>a.id),['a','b']);
  assert.equal((await f.reset(grant,'b')).success,true);
  assert.equal((await f.reset(grant,'a')).success,false);
  assert.deepEqual(f.before().filter(v=>v.id!=='b'),snapshot.filter(v=>v.id!=='b'));
});

test('expired, superseded, contact changed, expired grant and delivery failure',async t=>{
  const f=fixture(t);
  const issue=async()=>{f.sql.exec('DELETE FROM welfare_vendor_recovery_limits');await f.api(f.owner);};
  await issue();const old=f.token();await issue();
  assert.equal((await f.api({action:'verify',token:old})).status,400);
  f.sql.exec('UPDATE welfare_vendor_recovery SET expires=unixepoch()');assert.equal((await f.verify()).status,400);
  await issue();const {grant}=await f.verify();
  f.sql.exec('UPDATE welfare_vendor_recovery SET expires=unixepoch()');assert.equal((await f.reset(grant)).status,400);
  f.env.fail=true;await issue();assert.equal((await f.verify()).status,400);
  f.env.fail=false;await issue();f.sql.exec("UPDATE welfare_vendors SET email='new@example.test' WHERE id='a'");
  assert.equal((await f.verify()).status,400);assert.equal(f.before()[0].vendor_portal_password,'old-password');
});

test('same-origin JSON, mailbox and IP throttles, disabled configuration',async t=>{
  const f=fixture(t);
  assert.equal((await f.api(f.owner,{Origin:'https://other.test'})).status,403);
  assert.equal((await f.api({action:'request',email:'bad'})).status,400);
  for(let i=0;i<14;i++){
    f.sql.exec('UPDATE welfare_vendor_recovery_limits SET expires=0 WHERE expires<unixepoch()+100');
    await f.api(f.owner);
  }
  assert.equal(f.out.length,5);assert.equal((await f.api(f.owner)).status,429);
  delete f.env.RESEND_API_KEY;assert.equal((await f.api(f.owner)).status,503);
  assert.equal(f.out.length,5);
});

test('LINE verified primary only, never trust supplied email, no cross-brand access or revoked grant',async t=>{
  const f=fixture(t);f.add('b');
  const line={action:'line',brand:'a',email:'attacker@example.test',idToken:'primary'};
  f.sql.prepare("INSERT INTO welfare_vendor_line_bindings(vendor_id,line_user_id,status,source,management_enabled,created_at,updated_at) VALUES('a',?,'active','shared_code',1,'test','test')").run(second);
  for(const idToken of ['operator','bad'])assert.equal((await f.api({...line,idToken,line_user_id:uid})).status,403);
  assert.equal((await f.api({...line,action:'profile'})).name,'品牌 a');assert.equal(f.out.length,0);
  assert.equal((await f.api(line)).success,true);assert.deepEqual(f.out[0].to,['Office@example.test']);
  const {grant,accounts}=await f.verify();assert.deepEqual(accounts.map(a=>a.id),['a']);
  assert.equal((await f.reset(grant,'b')).success,false);
  f.sql.prepare("INSERT INTO welfare_vendor_line_bindings(vendor_id,line_user_id,status,source,management_enabled,created_at,updated_at) VALUES('a',?,'revoked','shared_code',0,'test','test')").run(uid);
  assert.equal((await f.reset(grant)).success,false);assert.equal((await f.api(line)).status,403);
});

test('verified dashboard renders only the primary shortcut and an allowed LIFF redirect',async t=>{
  const f=fixture(t);
  f.sql.exec("DELETE FROM welfare_vendors WHERE id='z'");
  const item={replyToken:'fixture',activitySignatureVerified:true,sourceType:'user',LINE_user_id:uid,eventType:'message',messageType:'text',text:'儀表板'};
  const shortcut=vm.runInNewContext(['getLiffId','buildLiffUrl','vendorAccountButton'].map(fn).join('\n')+'\nvendorAccountButton',{isVendorPrimary});
  const mixed=await withVendorBrandSwitchButton({db:f.env.DB,item,message:{type:'flex',contents:{type:'bubble'}},accountButton:v=>shortcut(f.env,item,v)});
  assert.equal(mixed.contents.footer.contents[0].action.label,'帳密管理');
  const buildDashboard=vendor=>dashboard(f.env.DB,origin,vendor,f.env,item);
  const plan=await buildVendorBrandChatPlan({db:f.env.DB,item,buildDashboard});
  assert.ok(plan.authorized);
  assert.match(JSON.stringify(plan.messages),/帳密管理.*liff\.line\.me\/000000-test\/vendor-account\?brand=a/);
  for(const override of [{LINE_user_id:second},{sourceType:'group'},{activitySignatureVerified:false}]){
    const card=await dashboard(f.env.DB,origin,f.before()[0],f.env,{...item,...override});
    assert.doesNotMatch(JSON.stringify(card),/帳密管理/);
  }
  const landing=await f.serve('/?liff.state='+encodeURIComponent('/vendor-account?brand=a'));
  assert.match(await landing.text(),/TARGET_PATH = "\/vendor-account\?brand=a"/);
});

test('mobile and desktop: login, simulated mail, choose brand, reset, signed LINE entry',async t=>{
  const f=fixture(t);f.add('b');
  const browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:375,height:760},serviceWorkers:'block'});
  page.setDefaultTimeout(3500);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.context().route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.href==='https://static.line-scdn.net/liff/edge/2/sdk.js')return route.fulfill({
      contentType:'application/javascript',body:"window.liff={init:async()=>{},isLoggedIn:()=>true,getIDToken:()=>'primary',isInClient:()=>false}"});
    if(url.origin!==origin||!['/','/vendor-login','/vendor-account','/api/vendor-account'].includes(url.pathname))return route.abort();
    if(req.method()==='POST')assert.equal(req.headers().origin,origin);
    const res=await f.serve(url.pathname+url.search,req.postDataJSON(),req.headers());
    return route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});
  });
  await page.goto(origin+'/vendor-login');
  await page.getByText('忘記帳號／密碼',{exact:true}).click();
  await page.locator('[name=email]').fill('office@example.test');
  assert.equal(await page.locator('#request input:visible').count(),1);
  await page.locator('#request button').click();
  await page.getByText(/若資料符合/).waitFor();
  assert.equal(f.out.length,1);
  await page.goto(f.link());
  await page.locator('#check').click();
  assert.equal(page.url(),origin+'/vendor-account');
  await page.locator('#brands').selectOption('b');
  assert.match(await page.locator('#username').innerText(),/shop-b/);
  assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
  await page.locator('[name=password]').fill('new-password');
  await page.locator('[name=repeat]').fill('does-not-match');
  await page.locator('#reset button').click();
  await page.getByText(/兩次輸入的密碼不一致/).waitFor();
  await page.locator('[name=repeat]').fill('new-password');
  await page.locator('#reset button').click();
  await page.getByText('前往廠商登入').click();
  assert.equal((await f.login('new-password','b')).success,true);
  assert.equal((await f.login('old-password','a')).success,true);
  f.sql.exec('DELETE FROM welfare_vendor_recovery_limits');
  await page.goto(origin+'/?liff.state='+encodeURIComponent('/vendor-account?brand=a'));
  await page.getByText('品牌 a',{exact:true}).waitFor();
  assert.equal(f.out.length,1);
  await page.locator('#mail').click();
  await page.getByText(/若資料符合/).waitFor();
  assert.equal(f.out.length,2);
  await page.setViewportSize({width:1280,height:850});
  await page.goto(f.link());
  await page.locator('#check').click();
  await page.getByText(/登入帳號 shop-a/).waitFor();
  assert.equal(await page.locator('#choice').isVisible(),false);
  delete f.env.VENDOR_RECOVERY_EMAIL_FROM;
  for(const path of ['/vendor-account?brand=a','/vendor-account']){
    await page.goto(origin+path);
    await page.getByText(/自助找回暫未開放/).waitFor();
    assert.equal(await page.locator('button:visible,input:visible').count(),0);
    assert.equal(await page.locator('#back').isVisible(),true);
  }
  assert.equal(f.out.length,2);
  assert.deepEqual(errors,[]);
});
