import { readBoundedAdminJson } from './editor-access.js';
import { vendorContractCurrentSql } from './vendor-contract-policy.js';
import { readManageableVendorBrand } from './vendor-brand-access.js';

const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const digest = async value => hex(await crypto.subtle.digest('SHA-256',encoder.encode(value)));
const clean = value => typeof value === 'string' ? value.trim() : '';
const validEmail = value => value.length <= 254 && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(value);
const tokenPattern = /^[0-9a-f]{64}$/;
const generic = '若資料符合，系統會寄送 15 分鐘內有效的驗證連結。請查看登記信箱及垃圾郵件。重寄請間隔 1 分鐘，並使用最新的信件。若仍未收到，請洽福委會。';
const invalid = '連結已失效或已使用，請重新申請。';
const unavailable = '目前無法提供自助找回，請洽福委會。';
export function vendorRecoveryReady(env,origin) {
  try {
    return Boolean(clean(env.RESEND_API_KEY)||clean(env.EMAIL_API_KEY)) &&
      Boolean(clean(env.VENDOR_RECOVERY_EMAIL_FROM)||clean(env.WELFARE_SHOP_EMAIL_FROM)) &&
      new URL(origin).protocol==='https:';
  } catch { return false; }
}
const eligible = `v.status IN ('pending','pending_review','approved','active','rejected','needs_supplement','returned')
  AND COALESCE(v.is_hidden,0)=0 AND trim(v.vendor_portal_username)<>'' AND ${vendorContractCurrentSql('v')}`;
const reply = (message,status=200,extra={}) => Response.json({success:status===200,message,...extra},
  {status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});

export async function hashVendorPassword(password, salt=random()) {
  const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:encoder.encode(salt),iterations:100000},key,256);
  return 'vp1$'+salt+'$'+hex(bits);
}

export function isVendorPrimary(vendor,uid) {
  return /^U[0-9a-f]{32}$/i.test(uid) && (clean(vendor?.contact_line_user_id) || clean(vendor?.submitted_by_line_user_id)) === uid;
}

async function allow(db,scope,limit,seconds,now) {
  const result=await db.prepare(`INSERT INTO welfare_vendor_recovery_limits(bucket,expires,hits) VALUES(?,?,1)
    ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 WHERE hits<? RETURNING hits`)
    .bind(await digest(scope),now+seconds,limit).first();
  return !!result;
}

// The recipient and the HTTPS origin are never taken from request headers or form values.
async function issue(env, email, vendorId, uid, origin, send, now) {
  const db=env.DB;
  const address=await db.prepare(`SELECT trim(v.email) AS email FROM welfare_vendors v
    WHERE lower(trim(v.email))=? AND (?='' OR v.id=?) AND ${eligible} LIMIT 1`).bind(email,vendorId,vendorId).first();
  if (!address || !validEmail(address.email) ||
      !await allow(db,'cooldown:'+email,1,60,now) ||
      !await allow(db,'mailbox:'+email,5,3600,now)) return;
  const token=random(), hash=await digest(token);
  const inserted=await db.prepare(`INSERT INTO welfare_vendor_recovery(vendor_id,digest,phase,expires,line_uid)
    SELECT v.id,?,'mail',?,? FROM welfare_vendors v WHERE lower(trim(v.email))=? AND ${eligible}
      AND (?='' OR (v.id=? AND COALESCE(NULLIF(trim(v.contact_line_user_id),''),trim(v.submitted_by_line_user_id))=?))
    ON CONFLICT(vendor_id) DO UPDATE SET digest=excluded.digest,phase='mail',expires=excluded.expires,line_uid=excluded.line_uid`)
    .bind(hash,now+900,uid,email,vendorId,vendorId,uid).run();
  if(!inserted.meta?.changes) return;
  const link=new URL('/vendor-account',origin);
  link.hash=token;
  try {
    const result=await send('https://api.resend.com/emails',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+(env.RESEND_API_KEY||env.EMAIL_API_KEY)},
      body:JSON.stringify({from:env.VENDOR_RECOVERY_EMAIL_FROM || env.WELFARE_SHOP_EMAIL_FROM,to:[address.email],
        subject:'櫻花福委會｜廠商帳密驗證',
        text:['您申請了廠商帳密管理。請於 15 分鐘內開啟以下連結，驗證後可查看登入帳號及設定新密碼。',
          link.href,'此連結僅限本人使用一次，請勿轉傳。若未申請，請忽略此信。'].join('\n\n')})});
    await result.body?.cancel();
    if (result.ok) return;
  } catch { /* Never retry ambiguous delivery or log the message or link. */ }
  console.warn('Vendor recovery mail delivery not confirmed.');
  await db.prepare('DELETE FROM welfare_vendor_recovery WHERE digest=?').bind(hash).run();
}

export async function vendorRecovery(request,env,ctx,{origin,verifyLine,send=fetch}) {
  if(request.method!=='POST') return reply('不支援此操作。',405);
  if(request.headers.get('Origin')!==new URL(request.url).origin ||
     !/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||'')) return reply('請從廠商帳密管理頁操作。',403);
  let body;
  try { body=await readBoundedAdminJson(request,8192); } catch { return reply('資料格式錯誤。',400); }
  const db=env.DB, now=Math.floor(Date.now()/1000);
  const action=body?.action;
  try {
    if(action==='request'||action==='line'||action==='profile') {
      if(!vendorRecoveryReady(env,origin)) return reply(unavailable,503);
      await db.prepare('DELETE FROM welfare_vendor_recovery_limits WHERE expires<=?').bind(now).run();
      if(!await allow(db,'ip:'+(request.headers.get('CF-Connecting-IP')||'unknown'),15,900,now)) return reply('申請次數過多，請稍後再試。',429);
      await db.prepare('DELETE FROM welfare_vendor_recovery WHERE expires<=?').bind(now).run();
      let work;
      if(action==='line'||action==='profile') {
        const uid=(await verifyLine(env,clean(body.idToken)))?.lineUserId;
        const id=clean(body.brand);
        const v=uid && id && await readManageableVendorBrand(db,uid,id);
        if(!v || !isVendorPrimary(v,uid)) return reply('限此品牌的主要聯絡人使用，請重新從 LINE 儀表板進入。',403);
        if(!validEmail(clean(v.email)) || !clean(v.vendor_portal_username)) return reply(unavailable,409);
        if(action==='profile') return reply('已核對 LINE 身分。',200,{name:v.name});
        work=issue(env,clean(v.email).toLowerCase(),id,uid,origin,send,now);
      } else {
        const email=clean(body.email).toLowerCase();
        if(!validEmail(email)) return reply('請填寫有效的登記信箱。',400);
        work=issue(env,email,'','',origin,send,now);
      }
      ctx.waitUntil(work.catch(()=>console.warn('Vendor recovery request could not be completed.')));
      return reply(generic);
    }
    if(!['verify','reset'].includes(action)||!tokenPattern.test(clean(body.token))) return reply(invalid,400);
    const hash=await digest(clean(body.token));
    const lineCheck=`(r.line_uid='' OR (v.status IN ('approved','active')
      AND COALESCE(NULLIF(trim(v.contact_line_user_id),''),trim(v.submitted_by_line_user_id))=r.line_uid
      AND NOT EXISTS (SELECT 1 FROM welfare_vendor_line_bindings b
        WHERE b.vendor_id=v.id AND b.line_user_id=r.line_uid AND b.status<>'active')))`;
    if(action==='verify') {
      const grant=random(), grantHash=await digest(grant);
      const verified=await db.prepare("UPDATE welfare_vendor_recovery SET digest=?,phase='verified' WHERE digest=? AND phase='mail' AND expires>unixepoch()")
        .bind(grantHash,hash).run();
      if(!verified.meta?.changes) return reply(invalid,400);
      const {results:accounts}=await db.prepare(`SELECT v.id,v.name,v.vendor_portal_username AS username
        FROM welfare_vendor_recovery r JOIN welfare_vendors v ON v.id=r.vendor_id
        WHERE r.digest=? AND r.phase='verified' AND r.expires>unixepoch() AND ${eligible} AND ${lineCheck}
        ORDER BY v.name,v.id`).bind(grantHash).all();
      if(!accounts.length) return reply(invalid,400);
      return reply('信箱驗證成功。',200,{grant,accounts});
    }
    const id=clean(body.brand);
    if(!id || !await db.prepare("SELECT 1 FROM welfare_vendor_recovery WHERE vendor_id=? AND digest=? AND phase='verified' AND expires>unixepoch()").bind(id,hash).first()) return reply(invalid,400);
    const password=clean(body.password);
    if(password.length<8||password.length>128||password!==body.password) return reply('請輸入 8 至 128 個字元，前後不可空白。',400);
    const encoded=await hashVendorPassword(password);
    // The trigger consumes the grant in the same transaction as the credential change.
    const result=await db.prepare(`UPDATE welfare_vendors AS v SET vendor_portal_password=?,vendor_portal_password_updated_at=datetime('now','+8 hours')
      WHERE v.id=? AND ${eligible} AND EXISTS (SELECT 1 FROM welfare_vendor_recovery r
        WHERE r.vendor_id=v.id AND r.digest=? AND r.phase='verified' AND r.expires>unixepoch() AND ${lineCheck})`).bind(encoded,id,hash).run();
    return result.meta?.changes ? reply('密碼已更新，請使用新密碼重新登入。') : reply(invalid,400);
  } catch { return reply(unavailable,503); }
}
