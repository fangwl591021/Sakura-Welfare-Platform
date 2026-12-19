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
#summary{margin-bottom:22px}table{width:100%;border-collapse:collapse;margin:10px 0}th,td{text-align:center;padding:8px;border-bottom:1px solid #dce3ee}td{font-size:20px;font-weight:650}small{color:#536783}
</style></head><body><main><header>櫻Joy聖誕夜<button id="close">返回／關閉</button></header>
<section><h1>活動出席查詢</h1><p>12 月 19 日 18:00 截止（台北時間）</p>
${open ? `<div id="summary" hidden><header>出席人數<button id="refresh" type="button">更新人數</button></header>
<small>人數含本人及家屬，依報名員工國籍歸類。</small><table><thead><tr><th>國籍別</th><th>應到人數</th><th>實到人數</th></tr></thead><tbody></tbody></table><div id="record-counts"></div><small id="summary-note" role="status"></small></div>
<form hidden><label for="keyword">姓名或工號</label><input id="keyword" placeholder="部分中文姓名、外籍本名或完整工號" autocomplete="off" maxlength="100" enterkeyhint="search" required>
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
const summary=document.getElementById('summary'), refresh=document.getElementById('refresh'), note=document.getElementById('summary-note'), rows=summary.querySelector('tbody');
function expire(){closed=true;seq++;summary.hidden=true;rows.replaceChildren();form.hidden=true;input.value='';result.textContent='活動出席查詢已結束。';}
async function loadTotals(){
  if(closed||refresh.disabled||summary.hidden||document.hidden)return;
  refresh.disabled=true;note.textContent='正在更新…';
  try{
    const res=await fetch('/api${lookupPath}',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json','X-Line-Id-Token':liff.getIDToken()||''},body:JSON.stringify({action:'summary'}),signal:AbortSignal.timeout(12000)});
    if(closed||res.status===410||performance.now()>=deadline)return expire();
    if(!res.ok)throw Error();
    const totals=await res.json();
    if(closed)return;
    rows.replaceChildren();
    for(const [key,label] of [['total','總計'],['domestic','本國'],['foreign','外籍'],['unknown','國籍待確認']]){
      const group=totals[key];
      if(key==='unknown'&&!group.expected&&!group.arrived)continue;
      const tr=rows.insertRow();
      for(const value of [label,group.expected,group.arrived])tr.insertCell().textContent=value;
    }
    const time=new Date().toLocaleTimeString('zh-TW',{timeZone:'Asia/Taipei',hour12:false});
    document.getElementById('record-counts').textContent='報名 '+totals.registrations+' 筆｜已簽到 '+totals.checkedIn+' 筆｜未簽到 '+(totals.registrations-totals.checkedIn)+' 筆';
    note.textContent='每 15 秒自動更新｜更新時間 '+time+(totals.missingExpected||totals.missingArrived?'。部分紀錄缺少人數，尚待核對（報名 '+totals.missingExpected+' 筆、簽到 '+totals.missingArrived+' 筆）。':'');
  }catch{if(!closed)note.textContent='更新失敗，請按「更新人數」重試。';}
  finally{refresh.disabled=false;}
}
refresh.onclick=loadTotals;
setInterval(loadTotals,15000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)loadTotals();});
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
  if(!keyword){result.textContent='請輸入部分姓名或完整工號。';return;}
  const current=++seq;
  submit.disabled=true;result.textContent='查詢中…';
  try{
    const res=await fetch('/api${lookupPath}',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json','X-Line-Id-Token':liff.getIDToken()||''},body:JSON.stringify({keyword})});
    const data=await res.json();
    if(current!==seq)return;
    if(res.status===410||performance.now()>=deadline)return expire();
    if(!res.ok){result.textContent=data.message||'暫時無法查詢，請稍後再試。';return;}
    if(data.ambiguous){result.textContent='有多位符合，請多輸入幾個字或改用完整工號查詢。';return;}
    result.replaceChildren();
    statusRow('報名狀態',data.registered?'已報名':'查無報名紀錄',data.registered);
    statusRow('簽到狀態',data.checkedIn?'已完成簽到':data.registered?'尚未簽到':'查無簽到紀錄',data.checkedIn);
    if(!data.registered)result.append('請核對姓名用字或完整工號，仍查不到請洽服務台。');
  }catch{if(current===seq)result.textContent='查詢失敗，請稍後再試。';}
  finally{if(current===seq)submit.disabled=false;}
};
(async()=>{
  try{
    await liff.init({liffId:${JSON.stringify(liffId)}});
    if(closed)return;
    if(!liff.isLoggedIn()||!liff.getIDToken())throw Error();
    form.hidden=false;summary.hidden=false;result.replaceChildren();loadTotals();
  }catch{if(!closed)result.textContent='請回 LINE 聊天室輸入 ss，重新開啟查詢。';}
})();
</script>` : ''}</body></html>`,{status:open?200:410,headers:{'Content-Type':'text/html;charset=UTF-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
}
