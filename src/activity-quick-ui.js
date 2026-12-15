import { activityFormWidgets } from './activity-form-ui.js';

const layout = `
*{box-sizing:border-box}body{margin:0;background:#f4f6f9;color:#172d43;font:16px/1.55 system-ui,sans-serif;overflow-wrap:anywhere}
[hidden]{display:none!important}main{max-width:1120px;margin:auto;padding:20px}header,.bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header{justify-content:space-between;margin-bottom:18px}h1,h2,h3,p{margin:0}h1{font-size:clamp(23px,4vw,29px)}h2{font-size:19px}h3{font-size:17px}
a{color:#15568f}button,input,select,textarea,a.btn{font:inherit;color:inherit;min-height:46px;background:white;border:1px solid #bdccdc;border-radius:8px;padding:9px 12px}
button,a.btn{cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font-weight:650;text-decoration:none}
button:hover,a.btn:hover{border-color:#16558c}button:disabled{opacity:.55;cursor:default}
.primary{background:#aa153e;color:white;border-color:#aa153e}.practice{color:#075d53;background:#e2f5ef;border-color:#abd9ce}
input:not([type=checkbox]),select,textarea{width:100%;min-width:0;max-width:100%;display:block;margin-top:5px}
input[type=checkbox]{min-height:0}label{display:block;font-weight:600;min-width:0}input,textarea,select{font-weight:400}
section,aside,.card{background:white;border:1px solid #d7e1ec;border-radius:14px;padding:20px;min-width:0}
section,aside,.stack{display:grid;gap:16px;align-content:start}section+section,.layout,.space{margin-top:16px}
.layout{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:16px;align-items:start}
small,.note{font-size:14px;color:#52677c;display:block}.tag{font-size:14px;font-weight:700;color:#145990;background:#edf5ff;padding:4px 9px;border-radius:5px}
.source{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap}.source h2{margin:7px 0 4px}.source>div{flex:1 1 240px}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}fieldset{margin:0;padding:0;border:0;min-width:0}
summary{cursor:pointer;font-weight:650;padding:6px 0}img{width:190px;max-width:100%;display:block}
.notice{background:#e6f6f1;color:#055e4a;border-left:4px solid #188461;border-radius:6px;padding:12px}
.error{color:#a01737;font-weight:650}.error:empty,output:empty{display:none}output{display:block}
#feedback p{font-weight:600;margin:6px 0}.row{border-top:1px solid #dce4ec;padding-top:14px;display:grid;gap:10px}
.row input{max-width:140px}.af-options{display:flex;gap:10px;flex-wrap:wrap}.af-field small{margin-top:4px}
#fields{gap:15px}#fields .af-field{min-width:0}#fields .af-field:has(textarea){grid-column:1/-1}
#summary{font-variant-numeric:tabular-nums;font-weight:650}.saved{color:#08664c;font-weight:700}
@media(max-width:820px){.layout{grid-template-columns:minmax(0,1fr)}main{padding:12px}section,aside,.card{padding:15px}.grid{grid-template-columns:minmax(0,1fr)}.bar>button,.bar>a.btn{flex:1 1 auto}input[type=datetime-local]{appearance:none;min-width:0}}
`;

const quickPanel = `
<div class="layout">
<section><h2>新活動資料</h2>
<form id="quickForm"><fieldset class="stack" id="details">
<label>新活動名稱<input name="title" required maxlength="150"></label>
<label>新活動日期（台北時間）<input id="day" type="date" required></label>
<p class="note">選日期後，六個時間會依原活動的間隔一起移動。可逐一調整，重新選日期會重新推算。</p>
<div class="grid" id="times"></div>
<div class="notice">只建立草稿。沿用說明、場地、封面、可見對象及最新報名表。請在啟用前核對舊日期、限定名單及超額報到設定。</div>
<button class="primary" type="submit" id="create">建立新草稿</button>
</fieldset></form>
<div id="result" role="status" class="stack"></div></section>
<aside><h2>沿用的報名設定</h2><div id="rules" class="stack"></div>
<details><summary id="fieldCount"></summary><ol id="fieldList"></ol></details>
<p class="note">不複製原本的報名、簽到、抽獎或關鍵字。新草稿有獨立 QR，預設不允許超額報到。</p>
<a class="btn practice" id="try">先用範本獨立測試</a></aside>
</div>`;

const practicePanel = `
<p class="notice space">僅供測試，請使用虛構資料。略過報名和簽到時段，資料只留在這個分頁，重新整理即清空。每次最多 20 筆。</p>
<div class="layout">
<section><div class="bar"><h2>1　模擬報名</h2><button type="button" id="sample">填入範例</button></div>
<form class="stack" id="practiceForm" novalidate autocomplete="off"><fieldset class="stack" id="practiceFields">
<div id="fields" class="grid"></div><div id="feedback" aria-live="polite"></div>
<button class="primary" id="register">加入測試名單</button>
</fieldset></form><output class="error" id="registrationError" role="alert"></output>
</section>
<aside><h2>2　模擬簽到</h2><p id="policy" class="note"></p>
<div id="summary" class="notice"></div><div class="stack" id="records"></div>
<details><summary>用手機掃描測試 QR</summary><img id="testQr" alt="獨立測試 QR"><p class="note">限有活動權限的 LINE 帳號。手機會開始另一份獨立測試，不會帶入本頁名單。</p></details>
<button type="button" id="clear" disabled>清除全部測試資料</button>
</aside></div>
<section class="space"><div class="bar"><h2>3　匯出預覽</h2><button disabled data-format="xlsx">下載測試 Excel</button><button disabled data-format="csv">下載測試 CSV</button></div>
<p class="note">名冊姓名、國籍別與 LINE 名稱均為示範資料。未簽到的實到人數留白。</p>
<div id="preview"></div><output id="downloadError" class="error" role="alert"></output>
</section>`;

const start = String.raw`async function start(widgets, install) {
  const q=id=>document.getElementById(id);
  const query=new URLSearchParams(location.search);
  const embedded=query.get('embedded')==='1'?'&embedded=1':'';
  const id=query.get('event_id');
  const endpoint='/admin-api/activity-practice';
  const calendar='/activity-checkin-admin';
  q('history').href=calendar+'?view=history&filter=all'+embedded;
  if(embedded)q('back').href=calendar+'?embedded=1';
  let token='';
  try {
    let session;
    try { session=JSON.parse(localStorage.getItem('sakura_admin_session')); } catch {}
    if(!session?.token){
      await new Promise((resolve,reject)=>{
        const sdk=document.createElement('script');
        sdk.src='https://static.line-scdn.net/liff/edge/2/sdk.js';
        sdk.onload=resolve;sdk.onerror=()=>reject(Error('LINE 載入失敗，請登入管理後台。'));
        document.head.append(sdk);
      });
      await window.liff.init({liffId:'__SAKURA_LIFF_ID__'});
      if(!window.liff.isLoggedIn()) throw Error('請先登入管理後台或從 LINE 開啟。');
      token=window.liff.getIDToken();
      if(!token) throw Error('無法取得 LINE 身分，請重新登入。');
    }
    async function call(url,body,file=false){
      const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(18000),
        method:body?'POST':'GET',headers:{...(token?{'X-Line-Id-Token':token}:{}),...(body?{'Content-Type':'application/json'}:{})},
        body:body?JSON.stringify(body):undefined});
      if(file && response.ok && response.headers.get('Content-Disposition')?.includes('attachment'))return response.blob();
      const data=await response.json();
      if(!response.ok||!data.success||file)throw Object.assign(Error(data.message||'操作未完成，請重新確認。'),{status:response.status});
      return data;
    }
    const data=await call(endpoint+(id?'?event_id='+encodeURIComponent(id):''));
    q('source').textContent=data.event.title;
    q('meta').textContent=[data.event.start_at.slice(0,16),data.event.location,'表單第 '+data.event.revision+' 版'].filter(Boolean).join(' · ');
    install({q,call,calendar,embedded,endpoint,...widgets(),...data});
    q('loading').hidden=true;q('work').hidden=false;
  } catch(error) {
    q('loading').textContent=error.message||'範本暫時無法讀取。';q('recover').hidden=false;
  }
}`;

const quick = String.raw`function quick({q,call,calendar,embedded,event,schema,node}) {
  const form=q('quickForm'), field=name=>form.elements.namedItem(name);
  field('title').value=(event.title.slice(0,142)+'（新活動）');
  const labels={start_at:'活動開始',end_at:'活動結束',registration_start_at:'接受報名',registration_end_at:'報名截止',checkin_start_at:'開放簽到',checkin_end_at:'簽到截止'};
  for(const [key,label] of Object.entries(labels)){
    const wrap=node('label',label);
    wrap.append(node('input',null,{type:'datetime-local',name:key,required:''}));q('times').append(wrap);
  }
  // Shift Taipei wall dates in UTC arithmetic, regardless of the device time zone.
  function wall(raw){
    if(!raw)return NaN;
    const value=raw.replace(' ','T');
    const zoned=/(Z|[+-]\d\d:\d\d)$/.test(value);
    return Date.parse(zoned?value:value+'Z')+(zoned?28800000:0);
  }
  q('day').onchange=()=>{
    const base=wall(event.start_at);
    const days=Date.parse(q('day').value+'T00:00:00Z')-Math.floor(base/86400000)*86400000;
    for(const key of Object.keys(labels)){
      const time=wall(event[key])+days;
      field(key).value=Number.isFinite(time)?new Date(time).toISOString().slice(0,16):'';
    }
  };
  q('fieldCount').textContent='查看 '+schema.fields.length+' 個報名欄位';
  for(const f of schema.fields)q('fieldList').append(node('li',f.label+(f.required?'（必填）':'')));
  for(const rule of schema.rules)q('rules').append(node('p',rule.message));
  if(!schema.rules.length)q('rules').textContent='此範本未設定人數驗證規則。';
  q('try').href=calendar+'?view=practice&event_id='+encodeURIComponent(event.id)+embedded;
  let request=null, busy=false;
  form.onsubmit=async e=>{
    e.preventDefault();if(busy)return;
    if(!request){
      if(!confirm('建立新的未公開草稿？不會變更原活動或通知員工。'))return;
      request={action:'copy_event',data:{id:event.id,request_id:crypto.randomUUID(),quick:{...Object.fromEntries(new FormData(form)),revision:event.revision}}};
    }
    busy=true;q('details').disabled=true;q('result').textContent='正在建立草稿…';
    try{
      const {draft}=await call('/admin-api/activity-checkin?view=history',request);
      const target=encodeURIComponent(draft.id);
      q('result').replaceChildren(node('p','已建立草稿「'+draft.title+'」。',{class:'saved'}),
        node('a','編輯新草稿',{class:'btn primary',href:calendar+'?event_id='+target+embedded+'#eventForm'}),
        node('a','測試新草稿',{class:'btn practice',href:calendar+'?view=practice&event_id='+target+embedded}));
      q('result').scrollIntoView({block:'nearest'});
    } catch(error){
      busy=false;
      if(error.status>=400&&error.status<500){
        request=null;q('details').disabled=false;q('result').textContent=error.message;
      }else{
        const retry=node('button','核對並重試同一筆');
        retry.onclick=()=>form.requestSubmit();
        q('result').replaceChildren(node('p','未收到結果，請勿另建。重試會沿用同一編號。'),retry);
      }
    }
  };
}`;
const practice = String.raw`function practice({q,call,endpoint,event,schema,qr,node,renderForm,showExport}){
  let entries=[], busy=false, read;
  const url=endpoint+'?event_id='+encodeURIComponent(event.id);
  const allowOver=event.allow_attendance_over_registration===1;
  q('policy').textContent=allowOver?'本活動允許實到超過報名人數。':'實到人數含本人，不可超過已填的報名人數。';
  q('testQr').src=qr;
  const title=id=>schema.fields.find(field=>field.id===id).label;
  function feedback(){
    const answers=read();
    q('feedback').replaceChildren();
    for(const rule of schema.rules){
      const sum=rule.type==='sum';
      const keys=sum?rule.fields:[rule.other];
      const values=keys.map(k=>answers[k]);
      const filled=[...values,answers[rule.target]].every(v=>/^\d+$/.test(v));
      const expected=sum?values.reduce((acc,n)=>acc+Number(n),rule.constant):Number(values[0]);
      const correct=filled && (sum?Number(answers[rule.target])===expected:Number(answers[rule.target])<=expected);
      const description=title(rule.target)+(sum?' ＝ '+[rule.constant,...keys.map(title)].join(' ＋ '):' ≤ '+title(rule.other));
      const line=node('p',description);
      line.append(node('small',!filled?'待填寫，沒有參加者請填 0。':
        (correct?'✓ 符合':'請修正')+' · '+(sum?'應為 ':'上限 ')+expected+' 人，已填 '+answers[rule.target]+' 人。',
        {class:correct?'saved':filled?'error':''}));
      q('feedback').append(line);
    }
    q('registrationError').textContent='';
  }
  function fillSample(){
    const n=entries.length+1;
    const answers={employee_id:'TEST'+String(n).padStart(3,'0'),employee_name:'測試員工 '+n,department_name:'測試部門',
      employee_phone:'0000000000',total_attendees:4,companions_0_12:2,companions_12_65:1,companions_66_plus:0,
      gift_exchange_participants:3,has_performance:'否'};
    for(const f of schema.fields){
      if(Object.hasOwn(answers,f.id))continue;
      answers[f.id]=f.type==='number'?f.min:f.type==='select'?f.options[0]:f.type==='multiselect'?[f.options[0]]:f.type==='tel'?'0000000000':'測試資料';
    }
    read=renderForm(q('fields'),schema,answers);
    feedback();
  }
  q('sample').onclick=fillSample;
  q('fields').addEventListener('input',feedback);
  q('fields').addEventListener('change',feedback);
  function lock(value){
    busy=value;q('practiceFields').disabled=value;q('sample').disabled=value;
    q('register').disabled=value||entries.length>=20;
    q('clear').disabled=value||!entries.length;
    for(const b of document.querySelectorAll('[data-format],#records button,#records input'))b.disabled=value||!entries.length;
  }
  function draw(data){
    const rows=q('records');rows.replaceChildren();
    q('downloadError').textContent='';
    const counts=data?.counts||[];
    const checked=entries.filter(entry=>entry.actual!==null).length;
    const registered=counts.every(c=>c.count!==null)?counts.reduce((n,c)=>n+c.count,0):'未提供';
    const attended=counts.some((c,i)=>entries[i].actual!==null&&c.actual===null)?'未記錄':counts.reduce((n,c)=>n+(c.actual||0),0);
    q('summary').textContent='報名 '+entries.length+' 筆／'+registered+' 人 · 已簽到 '+checked+' 筆／'+attended+' 人';
    if(!entries.length){
      rows.textContent='先加入一筆測試報名，即可調整實到人數。';
      q('preview').textContent='加入測試名單後，會顯示 Excel 和 CSV 的欄位與資料。';
      return;
    }
    showExport(q('preview'),data);
    entries.forEach((entry,i)=>{
      const item=node('div',null,{class:'row'});
      const {count,limit,actual}=counts[i];
      item.append(node('h3','測試帳號 '+(i+1)+(count===null?'':'　報名 '+count+' 人')));
      if(entry.actual!==null){
        item.append(node('p',actual===null?'已模擬簽到，沒有登記人數。':
          '已模擬簽到 · 實到 '+actual+' 人'+(count===null?'':' · 差異 '+(actual>count?'+':'')+(actual-count)+' 人'),{class:'saved'}));
      }else{
        const wrap=node('div',null,{class:'bar'});
        const input=node('input',null,{type:'number',min:'1',step:'1',max:limit||10000,value:count||1,'aria-label':'實到人數（含本人）'});
        if(limit!==null)wrap.append(node('span','實到人數（含本人）'),input);
        const check=node('button','模擬簽到',{type:'button',class:'practice'});
        const error=node('output',null,{role:'alert',class:'error'});
        check.onclick=()=>change(entries.map((row,j)=>i===j?{...row,actual:Number(input.value),checked:new Date().toISOString()}:row),error);
        wrap.append(check);item.append(wrap,error);
      }
      rows.append(item);
    });
  }
  const payload=(items,format)=>({format,entries:items,revision:event.revision,allowOver});
  async function change(next,error){
    if(busy)return;
    const adding=next.length>entries.length;
    lock(true);error.textContent='';
    try{
      const data=await call(url,payload(next,'preview'));
      entries=next;draw(data);
      if(adding){
        fillSample();
        q('records').lastElementChild.scrollIntoView({block:'nearest'});
      }
    }catch(e){error.textContent=e.message||'測試未完成，請重試。';}
    finally{lock(false);}
  }
  q('practiceForm').onsubmit=e=>{
    e.preventDefault();if(busy||entries.length>=20)return;
    change([...entries,{answers:read(),created:new Date().toISOString(),actual:null}],q('registrationError'));
  };
  q('clear').onclick=()=>{
    if(busy||!confirm('清除這個分頁的全部測試資料？'))return;
    entries=[];draw();fillSample();lock(false);
  };
  for(const button of document.querySelectorAll('[data-format]')){
    button.onclick=async()=>{
      if(busy||!entries.length)return;
      lock(true);q('downloadError').textContent='';
      try{
        const format=button.dataset.format;
        const blob=await call(url,payload(entries,format),true);
        const link=node('a',null,{href:URL.createObjectURL(blob),download:'測試用-報名簽到表.'+format});
        document.body.append(link);link.click();link.remove();
        setTimeout(()=>URL.revokeObjectURL(link.href),60000);
      }catch(e){q('downloadError').textContent=e.message;}
      finally{lock(false);}
    };
  }
  draw();fillSample();lock(false);
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
}`;

export function buildActivityQuickHtml(testOnly) {
  const title=testOnly?'活動獨立測試':'快速建立活動';
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} | SAKURA Welfare</title><style>${layout}</style></head><body><main>
<header><h1>${title}</h1><a id="back" class="btn" href="/activity-checkin-admin">返回活動行事曆</a></header>
<div id="loading" role="status">正在核對權限並讀取範本…</div>
<div id="recover" hidden><a class="btn" href="/sakura-admin">管理員登入</a> <a class="btn" href="?view=history">活動列表總覽</a></div>
<div id="work" hidden><div class="card source"><div><span class="tag">${testOnly?'獨立測試 · 不寫入正式紀錄':'活動範本'}</span>
<h2 id="source"></h2><p class="note" id="meta"></p></div><a id="history" class="btn">另選活動</a></div>
${testOnly?practicePanel:quickPanel}</div></main>
<script>(${start})(${activityFormWidgets},${testOnly?practice:quick});</script></body></html>`;
}
