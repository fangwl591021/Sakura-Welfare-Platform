import { cutoff, lookupOpen, lookupPath } from './activity-day-lookup.js';

export function lookupPage(liffId, now = Date.now()) {
  const open = lookupOpen(now);
  return new Response(`<!doctype html><html lang="zh-Hant"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>活動出席查詢｜櫻Joy聖誕夜</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f5f7fa;color:#17273d;font:16px/1.6 system-ui,sans-serif}
main{max-width:500px;margin:auto;padding:18px}header,article{display:flex;align-items:center;justify-content:space-between;gap:10px}
header{font-weight:700;color:#aa143c}section{margin:18px 0;background:white;padding:20px;border:1px solid #dce3ee;border-radius:18px}
h1{font-size:25px;margin:0}p{color:#536783;margin:4px 0 20px}input,button{font:inherit;border-radius:10px;border:1px solid #bdcbdd;background:white;padding:10px 14px;min-height:46px;color:inherit}
label,button{font-weight:650}input{width:100%;margin:6px 0 12px;font-size:18px}form div{display:flex;gap:10px}
button[type=submit]{background:#ae153e;color:white;border:0;flex:1}button:disabled{opacity:.55}
article{padding:14px 0;border-top:1px solid #e1e7ef}strong{font-size:21px;color:#9a4600}strong.yes{color:#03774f}
#result{margin-top:18px}#result:empty{display:none}
</style></head><body><main><header>櫻Joy聖誕夜<button id="close">返回／關閉</button></header>
<section><h1>活動出席查詢</h1><p>12 月 19 日 18:00 截止（台北時間）</p>
${open ? `<form hidden><label for="keyword">姓名或工號</label><input id="keyword" placeholder="請輸入完整姓名或工號" autocomplete="off" maxlength="100" enterkeyhint="search" required>
<div><button type="submit">查詢</button><button type="reset">清除</button></div></form>` : ''}
<div id="result" role="status" aria-live="polite">${open ? '正在確認 LINE 身分…' : '活動出席查詢已結束。'}</div></section></main>
<script>
document.getElementById('close').onclick=()=>{
  if(window.liff?.isInClient?.()) liff.closeWindow();
  else if(history.length>1) history.back(); else window.close();
};
</script>
${open ? `<script src="https://static.line-scdn.net/liff/edge/2/sdk.js"></script>
<script>
const form=document.querySelector('form'), input=document.getElementById('keyword'), result=document.getElementById('result'), submit=form.querySelector('[type=submit]');
let closed=false, seq=0;
function expire(){closed=true;seq++;form.hidden=true;input.value='';result.textContent='活動出席查詢已結束。';}
const deadline=performance.now()+${cutoff-now};
setTimeout(expire,Math.max(0,deadline-performance.now()));
function clearResult(){seq++;submit.disabled=false;if(!closed) result.replaceChildren();}
input.oninput=clearResult;
form.onreset=()=>{clearResult();input.focus();};
window.addEventListener('pagehide',()=>{form.reset();});
window.addEventListener('pageshow',()=>{if(performance.now()>=deadline)expire();});
function statusRow(label,value,yes){
  const row=document.createElement('article'), badge=document.createElement('strong');
  badge.textContent=value;if(yes)badge.className='yes';row.append(label,badge);result.append(row);
}
form.onsubmit=async e=>{
  e.preventDefault();
  if(closed||performance.now()>=deadline)return expire();
  const keyword=input.value.trim();
  if(keyword.length<2){result.textContent='請輸入完整姓名或工號，至少 2 個字。';return;}
  const current=++seq;
  submit.disabled=true;result.textContent='查詢中…';
  try{
    const res=await fetch('/api${lookupPath}',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json','X-Line-Id-Token':liff.getIDToken()||''},body:JSON.stringify({keyword})});
    const data=await res.json();
    if(current!==seq)return;
    if(res.status===410||performance.now()>=deadline)return expire();
    if(!res.ok){result.textContent=data.message||'暫時無法查詢，請稍後再試。';return;}
    if(data.ambiguous){result.textContent='有同名或多筆符合的資料，請改用完整工號查詢。';return;}
    result.replaceChildren();
    statusRow('報名狀態',data.registered?'已報名':'查無報名紀錄',data.registered);
    statusRow('簽到狀態',data.checkedIn?'已完成簽到':data.registered?'尚未簽到':'查無簽到紀錄',data.checkedIn);
    if(!data.registered)result.append('請核對完整姓名或工號，仍查不到請洽服務台。');
  }catch{if(current===seq)result.textContent='查詢失敗，請稍後再試。';}
  finally{if(current===seq)submit.disabled=false;}
};
(async()=>{
  try{
    await liff.init({liffId:${JSON.stringify(liffId)}});
    if(closed)return;
    if(!liff.isLoggedIn()||!liff.getIDToken())throw Error();
    form.hidden=false;result.replaceChildren();
  }catch{if(!closed)result.textContent='請回 LINE 聊天室輸入 ss，重新開啟查詢。';}
})();
</script>` : ''}</body></html>`,{status:open?200:410,headers:{'Content-Type':'text/html;charset=UTF-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
}
