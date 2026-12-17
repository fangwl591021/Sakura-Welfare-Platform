import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
const require=createRequire(process.env.WELFARE_DEPENDENCIES||import.meta.url);
const {build}=require('esbuild'),{Miniflare}=require('miniflare');

test('isolated workerd D1 grants, triggers, PBKDF2 and login with outbound delivery intercepted',{timeout:45000},async t=>{
  const script=process.env.STORE_APP_BUNDLE?readFileSync(process.env.STORE_APP_BUNDLE,'utf8'):
    (await build({entryPoints:['src/index.js'],bundle:true,write:false,format:'esm',platform:'browser',target:'es2022'})).outputFiles[0].text;
  const origin='https://portal.test',outbound=[],mail=[];
  const mf=new Miniflare({modules:true,script,compatibilityDate:'2026-05-08',d1Databases:{DB:'test-'+crypto.randomUUID()},d1Persist:false,
    bindings:{SAKURA_PUBLIC_ORIGIN:origin,VENDOR_PORTAL_SECRET:'test-only',RESEND_API_KEY:'fake',VENDOR_RECOVERY_EMAIL_FROM:'sender@example.test'},
    outboundService:async request=>{
      if(request.url==='https://api.resend.com/emails' && request.method==='POST'){
        mail.push(await request.json());
        return Response.json({id:'mocked'});
      }
      outbound.push(request.url);
      return new Response('blocked',{status:403});
    }});
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');
  await db.prepare("CREATE TABLE welfare_vendors(id TEXT PRIMARY KEY,name TEXT,email TEXT,tax_id TEXT,status TEXT,is_hidden INTEGER DEFAULT 0,contract_end TEXT,contract_terminated_at TEXT,submitted_by_line_user_id TEXT,contact_line_user_id TEXT,vendor_portal_username TEXT,vendor_portal_password TEXT,vendor_portal_password_updated_at TEXT)").run();
  await db.prepare('CREATE TABLE welfare_vendor_line_bindings(vendor_id TEXT,line_user_id TEXT,status TEXT)').run();
  const migration=readFileSync(new URL('../migrations/0060_vendor_account_recovery.sql',import.meta.url),'utf8');
  for(const statement of migration.replace(/^--.*$/gm,'').split(/;\s*(?=CREATE|$)/).filter(s=>s.trim()))await db.prepare(statement).run();
  for(const id of ['a','b'])await db.prepare("INSERT INTO welfare_vendors(id,name,email,status,vendor_portal_username,vendor_portal_password)VALUES(?,?,'vendor@example.test','approved',?,'before-test')").bind(id,id,'shop-'+id).run();
  const call=async(body,path='/api/vendor-account')=>(await mf.dispatchFetch(origin+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)})).json();
  assert.equal((await call({action:'request',email:'vendor@example.test'})).success,true);
  for(let i=0;i<60&&!mail.length;i++)await pause(50);
  assert.equal(mail.length,1);
  const token=mail[0].text.match(/vendor-account#([a-f0-9]{64})/)[1];
  const {grant,accounts}=await call({action:'verify',token});
  assert.equal(accounts.length,2);
  const password='isolated-only-123';
  assert.equal((await call({action:'reset',brand:'a',password,token:grant})).success,true);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM welfare_vendor_recovery').first()).n,0);
  assert.equal((await call({username:'shop-a',password},'/api/vendor-login')).success,true);
  assert.equal((await call({username:'shop-b',password:'before-test'},'/api/vendor-login')).success,true);
  assert.deepEqual(outbound,[]);
});
