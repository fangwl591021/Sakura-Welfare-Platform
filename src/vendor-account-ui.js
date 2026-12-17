export function vendorAccountPage(liffId, line, ready) {
  const nonce=crypto.randomUUID();
  const script=line && ready ? '<script src="https://static.line-scdn.net/liff/edge/2/sdk.js"></script>' : '';
  return new Response(`<!doctype html><html lang="zh-Hant"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>廠商帳密管理｜櫻花福委會</title>
<style>
[hidden]{display:none!important}
*{box-sizing:border-box}body{margin:0;background:#f4f6f9;color:#172638;font:16px/1.6 system-ui,sans-serif}
header{display:flex;justify-content:space-between;align-items:center;background:#fff;padding:12px 5%;border-bottom:1px solid #d9e2ef}
main{background:white;border:1px solid #d9e2ef;padding:clamp(18px,5vw,32px);margin:5vh auto;width:min(94%,480px);border-radius:16px;overflow-wrap:anywhere}
h1{font-size:25px;margin:0 0 12px}p{color:#475569;margin:0 0 16px}a{color:#9e163b}
label{display:block;margin:12px 0;font-weight:600}input,button{font:inherit;padding:11px 12px;border-radius:9px;width:100%;min-height:48px}
select,input{display:block;margin-top:5px;border:1px solid #b4c5d9}select{width:100%;min-height:48px;font:inherit;border-radius:9px;background:white}button{background:#ac1742;color:white;font-weight:700;border:0;cursor:pointer}
button:disabled{opacity:.55}#status:not(:empty){margin-top:16px;padding:12px;background:#edf6ff;border-radius:8px}#status.error{color:#991537;background:#fff1f2}
strong{display:block;padding:12px;background:#f2f6fb;border-radius:8px;margin:10px 0}
</style></head><body><header><b>櫻花福委會</b><a href="/vendor-login" id="back">${line?'返回／關閉':'返回廠商登入'}</a></header>
<main><h1 id="title">廠商帳密管理</h1>
<form id="request" hidden>
<p>輸入廠商登記的電子信箱。驗證後即可查看帳號或重設密碼，無需統一編號。</p>
<label>登記信箱<input name="email" type="email" autocomplete="email" maxlength="254" required></label>
<p>若同一信箱管理多個品牌，驗證後再選擇品牌。</p>
<button>寄送驗證信</button></form>
<section id="line" hidden><strong id="brand"></strong><p>驗證信將寄到此品牌原登記的聯絡人信箱。請在 15 分鐘內開啟信中連結。</p><button id="mail">寄送驗證信</button></section>
<section id="verify" hidden><p>連結僅限使用一次。確認後可查看帳號，自行決定是否重設密碼。</p><button id="check">驗證並查看帳號</button></section>
<section id="account" hidden><label id="choice" hidden>選擇品牌<select id="brands"></select></label><strong id="username"></strong>
<p>只想找回帳號，可直接<a href="/vendor-login">返回登入</a>。每封信限重設一個品牌，重設後該品牌的舊登入憑證將失效。</p>
<form id="reset"><label>新密碼（8 至 128 個字元）<input type="password" minlength="8" maxlength="128" autocomplete="new-password" name="password" required></label>
<label>再次輸入新密碼<input type="password" autocomplete="new-password" name="repeat" required></label>
<button>確認重設密碼</button></form></section>
<div id="status" role="status" aria-live="polite"></div>
<p style="margin-top:18px"><a href="/vendor-account" id="retry" hidden>重新申請驗證信</a></p>
<small>若未登記信箱或無法收信，請洽福委會核對身分。</small>
</main>${script}
<script nonce="${nonce}">
const $=id=>document.getElementById(id), lineMode=${line?'true':'false'};
let token='',grant='',busy=false;
function openMailLink(){
  if(lineMode||!location.hash)return;
  token=location.hash.slice(1);
  history.replaceState(null,'',location.pathname);
  grant='';$('reset').reset();$('request').hidden=$('account').hidden=$('retry').hidden=true;
  $('verify').hidden=false;notice('');
}
window.addEventListener('hashchange',openMailLink);
const brand=new URLSearchParams(location.search).get('brand');
function notice(message,error=false){
  $('status').className=error?'error':''; $('status').textContent=message;
}
async function post(action,values,done){
  if(busy)return;
  busy=true;
  const buttons=document.querySelectorAll('button');
  $('brands').disabled=true;buttons.forEach(b=>b.disabled=true);notice('處理中…');
  try{
    const res=await fetch('/api/vendor-account',{method:'POST',redirect:'error',cache:'no-store',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...values})});
    const result=await res.json();
    if(!res.ok||!result.success){notice(result.message,true);if(!lineMode)$('retry').hidden=false;return;}
    notice(result.message);done(result);
  }catch{notice('無法確認結果，請檢查網路。若已送出重設，請先嘗試使用新密碼登入。',true);}
  finally{busy=false;$('brands').disabled=false;buttons.forEach(b=>b.disabled=false);}
}
function sent(){ $('request').hidden=$('line').hidden=true;$('retry').hidden=lineMode; }
$('request').onsubmit=e=>{e.preventDefault();post('request',Object.fromEntries(new FormData(e.target)),sent);};
$('check').onclick=()=>post('verify',{token},result=>{
  token='';grant=result.grant;$('verify').hidden=true;$('account').hidden=false;
  const brands=$('brands'),accounts=result.accounts;
  brands.replaceChildren(...accounts.map(a=>new Option(a.name+' ｜ '+a.username,a.id)));
  $('choice').hidden=accounts.length===1;
  if(accounts.length>1)brands.insertBefore(new Option('請選擇要管理的品牌','',true,true),brands.firstChild);
  brands.onchange=()=>{
    const selected=accounts.find(a=>a.id===brands.value);
    $('reset').reset();$('reset').hidden=$('username').hidden=!selected;
    $('username').textContent=selected?selected.name+' ｜ 登入帳號 '+selected.username:'';
  };
  brands.onchange();
});
$('reset').onsubmit=e=>{
  e.preventDefault();const form=new FormData(e.target),password=form.get('password');
  if(password!==form.get('repeat'))return notice('兩次輸入的密碼不一致。',true);
  post('reset',{token:grant,password,brand:$('brands').value},()=>{
    grant='';e.target.reset();$('account').hidden=true;$('retry').hidden=true;
    const link=document.createElement('a');link.href='/vendor-login';link.textContent='前往廠商登入';$('status').append(link);
  });
};
async function initLine(){
  $('back').onclick=e=>{if(window.liff?.isInClient()){e.preventDefault();liff.closeWindow();}};
  notice('核對 LINE 身分中…');
  try{
    await liff.init({liffId:${JSON.stringify(liffId).replaceAll('<','\\u003c')}});
    if(!liff.isLoggedIn()||!liff.getIDToken())throw Error();
    const proof=()=>({brand,idToken:liff.getIDToken()});
    await post('profile',proof(),result=>{
      $('brand').textContent=result.name;$('line').hidden=false;
      $('mail').onclick=()=>post('line',proof(),sent);
    });
  }catch{notice('請從官方帳號聊天室重新輸入「儀表板」，再點選「帳密管理」。',true);}
}
if(!lineMode && location.hash)openMailLink();
else if(!${ready?'true':'false'}){
  if(!lineMode)$('title').textContent='忘記帳號／密碼';
  notice('自助找回暫未開放。請透過福委會 LINE 官方帳號聯絡客服，提供店家名稱及聯絡人，請勿傳送密碼。');
}
else if(lineMode)initLine();
else{$('title').textContent='忘記帳號／密碼';$('request').hidden=false;}
window.addEventListener('pagehide',()=>{grant=token='';$('brands').replaceChildren();$('brands').onchange=null;$('username').textContent='';$('reset').reset();$('account').hidden=true;});
</script></body></html>`, {headers:{
    'Content-Type':'text/html;charset=UTF-8','Cache-Control':'no-store, no-cache, must-revalidate',
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',
    'Content-Security-Policy':`default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'${line?' https://static.line-scdn.net':''}; connect-src 'self'${line?' https://api.line.me https://liff.line.me https://access.line.me':''}`
  }});
}
