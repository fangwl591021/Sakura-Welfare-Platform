import { lotteryDefaultVideoPath, lotteryVideoAdminPath, maxLotteryVideoBytes } from './activity-lottery-video.js';
import { lotteryStagePath, lotteryStagePageSize } from './activity-lottery-stage-ui.js';
import { checkPrizeRows, readPrizeSheet } from './activity-prize-import.js';

export const activityLotteryPanel = `<div id="activity-lottery-entry" class="ae-attendance-only">
  <button id="activity-lottery-open" class="btn" type="button">抽獎與獎項</button>
</div>`;

export function buildActivityLotteryEntryHtml() {
  return `<!doctype html><html lang="zh-Hant"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>抽獎設定 | SAKURA Welfare</title>
  <style>
  *{box-sizing:border-box}body{margin:0;background:#f3f5f8;color:#182333;font:16px/1.55 system-ui,sans-serif}
  .lottery-picker-bar{position:sticky;top:0;display:flex;align-items:center;justify-content:space-between;gap:12px;background:#fff;border-bottom:1px solid #d2dce7;padding:12px 16px}
  h1{font-size:23px;margin:0}.lottery-picker-bar a,.btn,select{font:inherit;min-height:44px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:inherit;padding:8px 12px}
  .lottery-picker-bar a{display:inline-flex;align-items:center;text-decoration:none}.btn:disabled{opacity:.55}
  main{max-width:680px;margin:auto;padding:20px 16px}section.picker{background:#fff;border:1px solid #d2dce7;border-radius:12px;padding:16px}
  .picker label{display:block;font-weight:700}.picker select{width:100%;margin:6px 0 12px}.picker p{margin:4px 0 12px}
  </style>${activityLotteryStyles}</head><body>
  <header class="lottery-picker-bar"><h1>抽獎設定</h1><a href="/editor-workspace">返回工作區</a></header>
  <main><section class="picker" aria-label="選擇抽獎活動">
    <label for="lottery-picker">選擇活動</label>
    <select id="lottery-picker" disabled><option value="">請選擇活動</option></select>
    <p id="lottery-picker-status" role="status">正在載入可管理的活動…</p>
    ${activityLotteryPanel}
  </section></main>
  ${activityLotteryDialog}
  <script>
  ${installActivityLottery}
  const picker = document.getElementById('lottery-picker');
  const notice = document.getElementById('lottery-picker-status');
  const open = document.getElementById('activity-lottery-open');
  const events = new Map();
  open.disabled = true;
  picker.onchange = () => { open.disabled = !events.has(picker.value); };
  installActivityLottery(async () => ({}), () => events.get(picker.value));
  async function loadEvents() {
    const response = await fetch('/admin-api/activity-checkin?view=lottery_picker', {cache:'no-store', signal:AbortSignal.timeout(15000)});
    if (response.status === 403) throw new Error('此帳號沒有抽獎設定權限，或登入已逾期。請從 LINE 聊天室重新開啟。');
    if (!response.ok) throw new Error('暫時無法載入活動，請重新整理。');
    const result = await response.json();
    const date = new Intl.DateTimeFormat('zh-TW', {dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Taipei'});
    for (const event of result.events) {
      events.set(event.id, event);
      const start = event.start_at ? new Date(event.start_at) : null;
      const time = start && Number.isFinite(start.getTime()) ? ' · ' + date.format(start) : '';
      picker.add(new Option(event.title + time, event.id));
    }
    picker.disabled = events.size === 0;
    notice.textContent = events.size ? '' : '目前沒有可管理的活動。';
  }
  loadEvents().catch(error => { notice.textContent = error.name === 'Error' ? error.message : '暫時無法載入活動，請重新整理。'; });
  </script></body></html>`;
}

export const activityLotteryDialog = `<dialog id="activity-lottery" aria-labelledby="lottery-heading">
  <header class="lottery-header"><div><h2 id="lottery-heading">抽獎與獎項</h2><p id="lottery-event"></p></div><div class="lottery-actions"><button id="lottery-stage-open" type="button">開啟現場投影</button><button id="lottery-close" type="button">關閉／返回活動</button></div></header>
  <p id="lottery-message" role="status" aria-live="polite"></p>
  <div class="lottery-actions"><button id="lottery-refresh" type="button">重新載入</button><button id="lottery-retry" type="button" hidden>重試同一次操作</button></div>
  <section id="lottery-playback" hidden aria-labelledby="lottery-playback-heading">
    <h3 id="lottery-playback-heading">抽獎過場</h3>
    <p id="lottery-stage-playing" hidden>正在現場投影視窗播放過場影片。</p>
    <video id="lottery-player" controls playsinline preload="none" aria-label="抽獎過場影片"></video>
    <div class="lottery-actions"><button id="lottery-skip-video" type="button">略過影片，顯示結果</button></div>
  </section>
  <fieldset id="lottery-workspace" hidden>
    <p id="lottery-attendance" class="lottery-attendance"></p>
    <details open><summary>抽獎設定</summary>
      <form id="lottery-settings" class="lottery-form">
        <label>抽獎資格<select id="lottery-mode"><option value="employee_only">未開放攜眷｜每位員工一個名額</option><option value="with_family">開放攜眷｜依簽到人數與超額設定</option></select></label>
        <label>中獎規則<select id="lottery-policy"><option value="event_once">全場每個名額最多中一次</option><option value="per_prize">每個獎項各可中一次</option></select></label>
        <label class="lottery-check"><input id="lottery-include-over-attendance" type="checkbox"> 超額人員納入攜眷抽獎</label>
        <button id="lottery-save-settings" type="submit">儲存設定</button>
        <p id="lottery-lock"></p>
      </form>
      <details id="lottery-video-options">
        <summary>抽獎過場影片</summary>
        <p id="lottery-video-status" role="status" aria-live="polite"></p>
        <label for="lottery-video-file">上傳本活動的 MP4（20 MB 以下）</label>
        <input id="lottery-video-file" type="file" accept=".mp4,video/mp4">
        <div class="lottery-actions">
          <button id="lottery-upload-video" type="button" disabled>上傳影片</button>
          <button id="lottery-preview-video" type="button">預覽影片</button>
          <button id="lottery-reset-video" type="button" hidden>恢復預設影片</button>
          <label><input id="lottery-video-sound" type="checkbox">播放音效</label>
        </div>
      </details>
    </details>
    <div class="lottery-columns"><section>
      <h3>獎項管理</h3>
      <div id="lottery-import">
        <div class="lottery-actions">
          <button type="button" id="lottery-template">下載 Excel 範本</button>
          <button type="button" id="lottery-upload">上傳 Excel</button>
          <button type="button" id="lottery-image-upload">AI 辨識截圖</button>
          <input hidden type="file" id="lottery-image-file" accept="image/png,image/jpeg,image/webp">
          <input hidden type="file" id="lottery-file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
        </div>
        <p>填寫「獎項名稱」和「名額」，選檔後先預覽。只新增，不覆蓋既有獎項。</p>
        <p>請選只有獎項清單的 PNG、JPG 或 WebP（最多 5 MB）。確認後會將這張圖片傳給阿里雲辨識。</p>
        <p id="lottery-import-note" role="status"></p>
        <div id="lottery-preview" hidden>
          <div class="lottery-scroll"><table>
            <thead><tr><th>列</th><th>獎項名稱</th><th>名額</th><th>檢查</th></tr></thead>
            <tbody id="lottery-preview-rows"></tbody>
          </table></div>
          <div class="lottery-actions">
            <button id="lottery-import-save" type="button" data-primary disabled>確認匯入</button>
            <button id="lottery-import-cancel" type="button">取消匯入</button>
          </div>
        </div>
      </div>
      <form id="lottery-prize-form" class="lottery-form">
        <label>獎項名稱<input id="lottery-prize-name" required maxlength="100"></label>
        <label>名額<input id="lottery-quantity" type="number" min="1" max="1000" step="1" value="1" required></label>
        <div class="lottery-actions"><button id="lottery-prize-save" type="submit">新增獎項</button><button id="lottery-prize-reset" type="button" hidden>取消編輯</button></div>
      </form>
      <div id="lottery-prizes"></div>
    </section><section>
      <h3 id="lottery-results-heading">中獎結果</h3>
      <div class="lottery-actions"><button id="lottery-stage-results" type="button" hidden>投影本獎項結果</button></div>
      <div class="lottery-actions" id="lottery-stage-pages" hidden>
        <button id="lottery-stage-previous" type="button">投影上一頁</button>
        <span id="lottery-stage-page" role="status"></span>
        <button id="lottery-stage-next" type="button">投影下一頁</button>
      </div>
      <div id="lottery-exports" hidden>
        <div id="lottery-winner-exports" class="lottery-actions">
          <label>名單範圍 <select id="lottery-export-scope"><option value="prize">目前獎項</option><option value="event">全場所有獎項</option></select></label>
          <button type="button" data-lottery-export="xlsx" data-export-winners>下載中獎名單 Excel</button>
          <button type="button" data-lottery-export="csv" data-export-winners>下載中獎名單 CSV</button>
        </div>
        <details id="lottery-audit-exports">
          <summary>完整抽獎紀錄</summary>
          <div class="lottery-actions"><button type="button" data-lottery-export="xlsx">下載 Excel</button><button type="button" data-lottery-export="csv">下載 CSV</button></div>
        </details>
      </div>
      <div id="lottery-trial" hidden></div>
      <div id="lottery-results"></div>
      <form id="lottery-redraw" class="lottery-form" hidden>
        <label id="lottery-reason-label" for="lottery-reason">缺席原因</label><input id="lottery-reason" maxlength="200" required>
        <div class="lottery-actions"><button type="submit">確認缺席並補抽</button><button id="lottery-redraw-cancel" type="button">取消</button></div>
      </form>
    </section></div>
  </fieldset>
</dialog>`;

export const activityLotteryStyles = `<style>
#activity-lottery-entry{margin:0 0 12px}
#activity-lottery-entry #activity-lottery-open{min-height:48px;padding:10px 18px;font-weight:650}
#activity-lottery{color:#182333;width:min(1000px,calc(100% - 24px));max-width:calc(100% - 24px);max-height:calc(100% - 24px);overflow:auto;border:1px solid #d2dce7;border-radius:14px;padding:20px;background:#fff;box-sizing:border-box}
#activity-lottery::backdrop{background:#111f36a3}
#activity-lottery [hidden]{display:none!important}
.lottery-header,.lottery-actions,.lottery-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.lottery-header{justify-content:space-between;align-items:flex-start}
.lottery-header>div{min-width:0;max-width:100%}
.lottery-header h2,#lottery-event{margin:0 0 6px}
#lottery-event{overflow-wrap:anywhere}
#lottery-message:not(:empty),.lottery-attendance{padding:10px 12px;background:#eef4fb;border-radius:8px;line-height:1.55}
#lottery-workspace{margin:12px 0 0;border:0;padding:0;min-width:0}
#activity-lottery button{box-sizing:border-box;min-width:112px;max-width:100%;min-height:48px;padding:10px 16px;border:1px solid #cbd5e1;border-radius:10px;background:#fff;color:#182333;font:inherit;font-weight:600;line-height:1.35;overflow-wrap:anywhere;cursor:pointer}
#activity-lottery button:enabled:hover{background:#f1f5f9;border-color:#9aacc2}
#activity-lottery button:is([data-primary],#lottery-save-settings,#lottery-prize-save){background:#ab1745;color:#fff;border-color:#ab1745}
#activity-lottery button:is([data-primary],#lottery-save-settings,#lottery-prize-save):enabled:hover{background:#861037;border-color:#861037}
#activity-lottery #lottery-stage-open{background:#eef4fb;color:#20456c;border-color:#aec5dd}
#activity-lottery #lottery-stage-open:enabled:hover{background:#e0ebf8;border-color:#809fbe}
#activity-lottery button:disabled{opacity:.55;cursor:default}
#activity-lottery :is(button,select,input,summary):focus-visible{outline:2px solid #245f9e;outline-offset:2px}
#activity-lottery details,.lottery-columns>section{padding:12px;border:1px solid #dbe2ea;border-radius:10px;min-width:0}
#activity-lottery summary{cursor:pointer;padding-block:6px}
.lottery-columns{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.25fr);gap:12px;margin-top:12px}
.lottery-columns h3{margin:0 0 8px}
#lottery-import{padding:12px;background:#f4f7fb;border-radius:10px;margin:12px 0 18px;overflow-wrap:anywhere}
#lottery-import p{font-size:14px;color:#475569;line-height:1.6;margin:8px 0 0}
#lottery-import .lottery-scroll{max-height:270px;overflow:auto;margin:10px 0}
#lottery-import table{width:100%;min-width:0;border-collapse:collapse;font-size:14px;background:white;white-space:normal}
#lottery-import :is(td,th){text-align:left;padding:6px;border-bottom:1px solid #dbe2ea;white-space:normal}
#lottery-import th{position:sticky;top:0;background:#e4edf8}
#lottery-import [data-error]{color:#9e123d;font-weight:600}
#lottery-preview-rows input{box-sizing:border-box;min-width:0;width:100%;min-height:42px}
.lottery-form{display:grid;align-items:end;gap:12px;margin:8px 0}
.lottery-form>label{display:grid;gap:6px;min-width:0;font-weight:600}
#activity-lottery :is(.lottery-form input,select){box-sizing:border-box;min-width:0;min-height:48px;max-width:100%;padding:9px 12px;border:1px solid #cbd5e1;border-radius:10px;background:#fff;color:#182333;font:inherit}
#activity-lottery select{padding-inline-end:24px;cursor:pointer}
#activity-lottery :is(.lottery-form input,.lottery-form select){width:100%;margin:0}
#activity-lottery .lottery-check{display:flex;align-items:center;min-height:48px;gap:8px}
#activity-lottery .lottery-check input{width:18px;min-height:18px;flex:none;padding:0;accent-color:#9b1940}
#activity-lottery select:disabled,#activity-lottery .lottery-form input:disabled{background:#f1f5f9;color:#475569;cursor:default}
#lottery-settings{grid-template-columns:minmax(0,1.4fr) minmax(0,1fr) auto}
#lottery-lock{grid-column:1/-1;margin:0;color:#475569}
#lottery-video-options{margin-top:12px}
#lottery-video-file{display:block;max-width:100%;margin:6px 0 10px}
#lottery-playback{margin-top:12px}
#lottery-player{display:block;background:#111827;width:100%;max-height:60vh;margin:0 0 10px;border-radius:8px}
.lottery-row{justify-content:space-between;border-top:1px solid #dbe2ea;padding:10px 0;overflow-wrap:anywhere}
.lottery-row p{margin:4px 0 0;color:#475569}
.lottery-row small{display:block;color:#475569}
#lottery-trial{margin:8px 0;background:#fff5d8;border-radius:8px;padding:10px;overflow-wrap:anywhere}
#lottery-exports,#lottery-stage-pages{margin:8px 0}
#lottery-winner-exports label{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0;max-width:100%}
#lottery-stage-page{font-variant-numeric:tabular-nums}
#lottery-audit-exports{margin-top:8px}
@media(max-width:680px){
  #activity-lottery{padding:14px}
  #lottery-settings,.lottery-columns{grid-template-columns:minmax(0,1fr)}
  .lottery-header>.lottery-actions,.lottery-row>.lottery-actions{width:100%}
  #activity-lottery .lottery-actions>button{flex:1 1 124px;min-width:0}
  #lottery-settings>button{width:100%}
  #lottery-winner-exports label{width:100%}
}
</style>`;

export const installActivityLottery = String.raw`function installActivityLottery(headers, selectedEvent) {
  const el = id => document.getElementById('lottery-' + id);
  const dialog = document.getElementById('activity-lottery');
  const open = document.getElementById('activity-lottery-open');
  if (!dialog || !open) return;
  const workspace = el('workspace'), status = el('message');
  let data = null, activeId = '', busy = false, pending = null, editing = '', redraw = null, visiblePrize = '';
  let customVideo = null, videoStatusRead = 0, playbackId = 0, videoRequest = null, objectUrl = '';
  let stage = null, stageReady = false, stagePlayback = null, stageWatcher;
  let projectedResult = null, projectedPage = 0;
  const stagePageSize = ${lotteryStagePageSize};
  const endpoint = '/admin-api/activity-lottery';
  const videoEndpoint = '${lotteryVideoAdminPath}';
  const defaultVideo = '${lotteryDefaultVideoPath}';
  const maxVideoSize = ${maxLotteryVideoBytes};
  const query = () => endpoint + '?event_id=' + encodeURIComponent(activeId);
  const videoQuery = () => videoEndpoint + '?event_id=' + encodeURIComponent(activeId);
  const date = value => new Date(value).toLocaleString('zh-TW', { timeZone:'Asia/Taipei', hourCycle:'h23' });
  const node = (tag, text) => { const n = document.createElement(tag); n.textContent = text; return n; };
  const parseExcel = ${readPrizeSheet};
  const validateRows = ${checkPrizeRows.toString()};
  const importNote = el('import-note'), preview = el('preview'), confirmImport = el('import-save');
  let importRows = [], importRevision = null;
  function clearPreview(message = '', error = false) {
    importRows = []; importRevision = null;
    el('file').value = ''; el('image-file').value = ''; el('preview-rows').replaceChildren();
    preview.hidden = true; confirmImport.disabled = true;
    importNote.textContent = message; importNote.toggleAttribute('data-error',error);
  }
  el('import-cancel').onclick = () => clearPreview();
  el('template').onclick = async () => {
    lock(true);
    try {
      const response = await request(query() + '&template=prizes');
      if (!response.ok || !response.headers.get('Content-Type')?.includes('spreadsheetml')) await checked(response);
      const link = node('a',''), url = URL.createObjectURL(await response.blob());
      link.href = url; link.download = '抽獎獎項範本.xlsx';
      document.body.append(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(url),60000);
    } catch { status.textContent = '無法下載範本，請重新載入後再試。'; }
    finally { lock(false); }
  };
  el('upload').onclick = () => el('file').click();
  el('image-upload').onclick = () => el('image-file').click();
  function editImageRows(prizes) {
    const items = [];
    function validate() {
      const rows = validateRows(items.map(({name,quantity},i)=>({line:i+2,name:name.value,quantity:quantity.valueAsNumber})),data.prizes);
      rows.forEach((row,i)=>{items[i].message.textContent=row.error || '可新增'; items[i].message.toggleAttribute('data-error',!!row.error);});
      const valid = rows.every(row=>!row.error);
      confirmImport.disabled = !valid;
      importRows = valid ? rows.map(({line,name,quantity})=>({line,name,quantity})) : [];
      importNote.textContent = '辨識到 ' + rows.length + ' 項，請對照截圖，核對名稱與名額後再確認匯入。';
    }
    for (const prize of prizes) {
      const tr = node('tr',''), name = document.createElement('input'), quantity = document.createElement('input'), message = node('td','');
      const line = items.length+2;
      name.value = prize.name; name.setAttribute('aria-label','第 '+line+' 列獎項名稱');
      quantity.type='number'; quantity.min='1'; quantity.max='1000'; quantity.step='1'; quantity.value=prize.quantity ?? '';
      quantity.setAttribute('aria-label','第 '+line+' 列名額');
      tr.append(node('td',String(line)));
      for (const input of [name,quantity]) {
        const cell=node('td',''); cell.append(input); tr.append(cell); input.oninput=validate;
      }
      tr.append(message); el('preview-rows').append(tr); items.push({name,quantity,message});
    }
    preview.hidden=false; importRevision=data.revision; validate();
  }
  el('image-file').onchange = async () => {
    const file=el('image-file').files[0];
    if (!file || busy || pending) return;
    clearPreview();
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || !file.size || file.size>5*1024*1024)
      return clearPreview('請選擇 5 MB 以內的 PNG、JPG 或 WebP 圖片。',true);
    if (!window.confirm('將「'+file.name+'」傳給阿里雲辨識獎項與名額？確認後才會傳送。')) return clearPreview('已取消辨識。');
    lock(true); importNote.textContent='AI 正在辨識獎項清單…';
    try {
      const base64=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result).split(',')[1]); reader.onerror=()=>reject(new Error('無法讀取圖片。')); reader.readAsDataURL(file);
      });
      const result=await checked(await request(query()+'&preview=prize-image',{confirmed_provider:'aliyun',file:{type:file.type,base64}},60000));
      editImageRows(result.prizes);
    } catch(error) { clearPreview(error.message || '截圖辨識失敗。',true); }
    finally {lock(false);}
  };
  el('file').onchange = async () => {
    const file = el('file').files[0];
    if (!file || busy || pending) return;
    clearPreview('正在檢查獎項…'); lock(true);
    try {
      const rows = validateRows(await parseExcel(file),data.prizes);
      const failures = rows.filter(row => row.error).length;
      for (const {line,name,quantity,error} of rows) {
        const tr = node('tr','');
        tr.toggleAttribute('data-error',!!error);
        for (const value of [line,name || '未填',quantity === '' ? '未填' : quantity,error || '可新增']) tr.append(node('td',String(value).slice(0,110)));
        el('preview-rows').append(tr);
      }
      preview.hidden = false;
      importNote.toggleAttribute('data-error',!!failures);
      importNote.textContent = file.name + ' · ' + rows.length + ' 項，' + (failures
        ? failures + ' 筆有誤，請修正後重新上傳。尚未匯入。'
        : '共 ' + rows.reduce((sum,row)=>sum+row.quantity,0) + ' 個名額。請核對後確認匯入。');
      if (!failures) {
        importRevision = data.revision;
        importRows = rows.map(({line,name,quantity})=>({line,name,quantity}));
        confirmImport.disabled = false;
      }
    } catch (error) { clearPreview(error.constructor === Error ? error.message : '檔案無法讀取，請使用 Excel 範本重新上傳。',true); }
    finally { lock(false); }
  };
  confirmImport.onclick = () => {
    if (busy || pending || !importRows.length) return;
    if (data.revision !== importRevision) return clearPreview('獎項已更新，請重新上傳核對。',true);
    send({action:'import_prizes',prizes:importRows,confirmed:true});
  };
  const hasStage = () => stageReady && stage && !stage.closed;
  function stageFrame(phase, prizeId = visiblePrize) {
    const prize = data?.prizes.find(p => p.id === prizeId);
    const rows = phase === 'trial' ? data?.trial : phase === 'result' ? data?.winners.filter(winner => winner.prizeId === prizeId && winner.status !== 'absent') : [];
    const winners = (rows || []).filter(row => /^\d{4,}(?:-\d+)?$/.test(row.code)).map(row => {
      const chars = Array.from(row.ordinal ? row.label.replace(/-\d+$/, '') : row.label);
      return { name: (chars.length > 1 ? chars[0] : '') + '＊＊', code: row.code };
    });
    return { event: el('event').textContent, prize: prize?.name || '', phase: winners.length ? phase : 'waiting', winners };
  }
  function showOnStage(frame, playback = {}) {
    if (hasStage()) stage.postMessage({type:'lottery-stage-frame', frame, ...playback}, location.origin);
  }
  const stagePageCount = () => Math.ceil((projectedResult?.winners.length || 0) / stagePageSize);
  function updateStagePages() {
    const count = stagePageCount();
    el('stage-pages').hidden = !hasStage() || count < 2;
    el('stage-previous').disabled = projectedPage < 1;
    el('stage-next').disabled = projectedPage + 1 >= count;
    el('stage-page').textContent = count > 1 ? (projectedPage + 1) + '／' + count + ' 頁' : '';
  }
  function setStageResult(frame, render = true) {
    projectedResult = frame;
    projectedPage = 0;
    if (render) showOnStage(frame);
    updateStagePages();
  }
  function moveStagePage(delta) {
    const page = projectedPage + delta;
    if (hasStage() && page >= 0 && page < stagePageCount()) {
      projectedPage = page;
      showOnStage(projectedResult, {page:projectedPage});
    }
    updateStagePages();
  }
  el('stage-previous').onclick = () => moveStagePage(-1);
  el('stage-next').onclick = () => moveStagePage(1);
  el('stage-open').onclick = () => {
    if (stage && !stage.closed) { stage.focus(); return; }
    stageReady = false;
    stage = window.open('${lotteryStagePath}', '_blank', 'popup,width=1200,height=760');
    if (!stage) status.textContent = '瀏覽器擋住投影視窗，請在電腦瀏覽器允許彈出視窗後再開啟。';
  };
  window.addEventListener('message', event => {
    if (!dialog.open || !stage || event.source !== stage || event.origin !== location.origin) return;
    if (event.data?.type === 'lottery-stage-ready') {
      stageReady = true;
      setStageResult(stageFrame('waiting'));
      updateStageResultButton();
    }
    if (event.data?.type === 'lottery-stage-finished' && stagePlayback && event.data.round === stagePlayback.round) {
      setStageResult(stagePlayback.frame, false);
      stagePlayback = null;
      finishVideo();
    }
  });
  function updateStageResultButton() {
    el('stage-results').hidden = !hasStage() || !stageFrame('result').winners.length;
  }
  el('stage-results').onclick = () => {
    if (hasStage()) setStageResult(stageFrame('result'));
    else updateStageResultButton();
  };
  function button(label, onClick, disabled = false) {
    const b = node('button', label); b.type = 'button'; b.onclick = onClick; b.disabled = disabled; return b;
  }
  function lock(value) {
    busy = value;
    workspace.disabled = value || !!pending;
    el('retry').disabled = value;
    el('retry').hidden = !pending;
    el('refresh').disabled = value || !el('playback').hidden;
    el('close').disabled = value;
  }
  async function request(url, body, timeout = 35000) {
    const auth = await headers();
    return fetch(url, { cache:'no-store', signal:AbortSignal.timeout(timeout), method:body ? 'POST' : 'GET',
      headers:{...auth, ...(body ? {'Content-Type':'application/json'} : {})}, ...(body ? {body:JSON.stringify(body)} : {}) });
  }
  async function checked(response) {
    const result = await response.json();
    if (!response.ok || !result.success) throw Object.assign(new Error(result.message || '操作未完成。'), { definite:response.status < 500 });
    return result;
  }
  function renderVideoStatus(message) {
    el('video-status').textContent = message || (customVideo === null ? '正在讀取影片設定…'
      : customVideo ? '目前使用本活動的自訂影片。' : '目前使用系統預設影片。');
    el('reset-video').hidden = customVideo !== true;
    el('upload-video').disabled = !el('video-file').files.length;
  }
  async function videoFetch(url, method = 'GET', file, signal = AbortSignal.timeout(45000)) {
    const auth = await headers();
    return fetch(url, { method, cache:'no-store', signal,
      headers:{...auth, ...(file ? {'Content-Type':'video/mp4'} : {})}, ...(file ? {body:file} : {}) });
  }
  async function readVideoStatus() {
    const requestId = ++videoStatusRead;
    try {
      const result = await checked(await videoFetch(videoQuery() + '&view=status','GET',undefined,AbortSignal.timeout(7000)));
      if (requestId === videoStatusRead && dialog.open) { customVideo = result.custom; renderVideoStatus(); }
    } catch {
      if (requestId === videoStatusRead && dialog.open && customVideo === null) renderVideoStatus('暫時無法讀取影片設定，仍可使用系統預設影片。');
    }
  }
  function finishVideo(message) {
    playbackId++;
    clearInterval(stageWatcher);
    if (stagePlayback) setStageResult(stagePlayback.frame);
    stagePlayback = null;
    el('stage-playing').hidden = true;
    if (videoRequest) videoRequest.abort();
    videoRequest = null;
    const video = el('player');
    video.onended = null; video.onerror = null;
    if (video.hasAttribute('src')) { video.pause(); video.removeAttribute('src'); video.load(); }
    if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = ''; }
    el('playback').hidden = true;
    el('refresh').disabled = busy;
    workspace.hidden = !data;
    updateStageResultButton();
    updateStagePages();
    if (message) status.textContent = message;
  }
  async function playVideo(preview = false, phase = '') {
    const token = ++playbackId, video = el('player');
    const failure = () => { if (token === playbackId) finishVideo('影片無法播放，已回到抽獎頁面。'); };
    workspace.hidden = true; el('playback').hidden = false; el('refresh').disabled = true;
    el('skip-video').textContent = preview ? '結束預覽' : '略過影片，顯示結果';
    el('skip-video').focus();
    const frame = !preview && hasStage() ? stageFrame(phase) : null;
    if (frame) {
      stagePlayback = {round: token, frame};
      video.hidden = true; el('stage-playing').hidden = false;
      setStageResult(stageFrame('waiting'));
    }
    let clip = null;
    if (customVideo === null) await readVideoStatus();
    if (token !== playbackId || !dialog.open) return;
    if (customVideo === true) {
      const controller = new AbortController();
      videoRequest = controller;
      try {
        const response = await videoFetch(videoQuery(),'GET',undefined,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]));
        if (response.ok) {
          clip = await response.blob();
          if (token !== playbackId || !dialog.open) return;
        }
      } catch { /* Use the bundled default when custom media is temporarily unavailable. */ }
    }
    if (token !== playbackId || !dialog.open) return;
    if (frame && hasStage()) {
      showOnStage(frame, { clip, sound:el('video-sound').checked, round:token });
      stageWatcher = setInterval(() => {
        if (!hasStage()) finishVideo('投影已關閉，結果仍可在管理頁查看。');
      }, 750);
      return;
    }
    stagePlayback = null; el('stage-playing').hidden = true;
    video.hidden = false;
    if (clip) objectUrl = URL.createObjectURL(clip);
    video.muted = !el('video-sound').checked;
    video.onended = () => { if (token === playbackId) finishVideo(); };
    video.onerror = failure;
    video.src = objectUrl || defaultVideo;
    try { await video.play(); }
    catch (error) {
      if (token !== playbackId) return;
      if (error.name !== 'NotAllowedError') { failure(); return; }
      video.muted = true;
      try { await video.play(); } catch { failure(); }
    }
  }
  async function changeVideo(file) {
    if (busy || !data) return;
    if (file && (!/\.mp4$/i.test(file.name) || file.size < 12 || file.size > maxVideoSize)) {
      renderVideoStatus('請選擇 20 MB 以下的 MP4 影片。'); return;
    }
    videoStatusRead++;
    lock(true);
    renderVideoStatus(file ? '影片上傳中…' : '正在恢復預設影片…');
    try {
      const result = await checked(await videoFetch(videoQuery(),file ? 'PUT' : 'DELETE',file));
      customVideo = result.custom; el('video-file').value = '';
      renderVideoStatus(file ? '已上傳，本活動將使用自訂影片。' : '已恢復系統預設影片。');
    } catch (error) { renderVideoStatus(error.message || '影片操作未確認，請重新載入後核對。'); }
    finally { lock(false); }
  }
  function resetPrize() {
    editing = ''; el('prize-form').reset(); el('prize-reset').hidden = true; el('prize-save').textContent = '新增獎項';
  }
  function closeRedraw() { redraw = null; el('redraw').hidden = true; el('redraw').reset(); }
  function updateWinnerExport() {
    const winners = data?.winners || [];
    const byPrize = el('export-scope').value === 'prize';
    const eligible = winners.some(row => row.status !== 'absent' && (!byPrize || row.prizeId === visiblePrize));
    el('winner-exports').hidden = !winners.length;
    for (const control of el('winner-exports').querySelectorAll('button')) control.disabled = !eligible;
  }
  el('export-scope').onchange = updateWinnerExport;
  function settingsChanged() {
    return el('mode').value !== data.mode || el('policy').value !== data.policy
      || (el('mode').value === 'with_family' && el('include-over-attendance').checked !== (data.includeOverAttendance === true));
  }
  function paintAttendance() {
    const { attendance, attendancePreview, frozenAt, mode } = data;
    const includeOver = el('include-over-attendance');
    includeOver.disabled = !!frozenAt || el('mode').value !== 'with_family';
    if (!includeOver.disabled && includeOver.checked !== (data.includeOverAttendance === true)) {
      el('attendance').textContent = '儲存抽獎設定後會更新可抽名額。';
      return;
    }
    const preview = attendancePreview?.mode === el('mode').value ? attendancePreview : null;
    const count = preview || attendance, family = (preview?.mode || mode) === 'with_family';
    el('attendance').textContent = (preview ? '預覽（尚未儲存）｜' : frozenAt ? '已鎖定｜' : '目前｜')
      + '可列入名單 ' + count.people + ' 人（員工 ' + count.groups + ' 人、眷屬 ' + count.companions + ' 人）'
      + (family && count.unknown ? '。有 ' + count.unknown + ' 筆簽到未記錄實到人數，各計入員工本人 1 人。' : '');
  }
  function paint() {
    const { event, attendance, frozenAt, prizes, winners, trial, policy, mode } = data;
    workspace.hidden = false;
    const family = mode === 'with_family';
    el('event').textContent = event.title;
    el('mode').value = mode; el('policy').value = policy;
    el('include-over-attendance').checked = data.includeOverAttendance === true;
    paintAttendance();
    for (const id of ['mode','policy','save-settings']) el(id).disabled = !!frozenAt;
    el('lock').textContent = frozenAt ? '首次開獎於 ' + date(frozenAt) + ' 鎖定名單與中獎規則。' : '首次正式開獎時會鎖定這場活動的簽到名單與規則。';
    if (!visiblePrize || !prizes.some(p => p.id === visiblePrize)) visiblePrize = prizes[0]?.id || '';
    const prizeList = el('prizes'), results = el('results');
    prizeList.replaceChildren(); results.replaceChildren();
    if (!prizes.length) prizeList.append(node('p','請先新增獎項。'));
    for (const prize of prizes) {
      const row = node('div',''); row.className = 'lottery-row';
      const description = node('div',''); description.append(node('strong',prize.name), node('p','已抽 ' + prize.drawn + '／' + prize.quantity + ' 位 · 目前可抽 ' + prize.eligible + ' 人'));
      const actions = node('div',''); actions.className = 'lottery-actions';
      const needed = prize.quantity - prize.drawn;
      if (prizes.length > 1) {
        const select = button('查看結果', () => { visiblePrize = prize.id; data.trial = null; closeRedraw(); paint(); }, visiblePrize === prize.id);
        actions.append(select);
      }
      if (needed) {
        actions.append(button('編輯', () => {
          editing=prize.id; el('prize-name').value=prize.name; el('quantity').value=prize.quantity; el('prize-save').textContent='儲存獎項'; el('prize-reset').hidden=false; el('prize-name').focus();
        }, needed !== prize.quantity));
        actions.append(button('試抽', () => {
          if (settingsChanged()) {
            status.textContent = '抽獎設定尚未儲存，請先儲存後再試抽。'; return;
          }
          visiblePrize = prize.id; closeRedraw(); send({action:'trial',prize_id:prize.id});
        }, needed > prize.eligible));
        const draw = button('正式抽出 ' + needed + ' 位', () => {
          if (settingsChanged()) {
            status.textContent = '抽獎設定尚未儲存，請先儲存後再正式抽獎。'; return;
          }
          const unknown = !frozenAt && family && attendance.unknown;
          const notes = unknown ? '\n其中 ' + unknown + ' 筆缺少實到人數，各只計員工本人一名。' : '';
          if (!window.confirm('確認從 ' + prize.eligible + ' 個名額抽出「' + prize.name + '」' + needed + ' 位？' + notes)) return;
          visiblePrize = prize.id; closeRedraw();
          send({action:'draw',prize_id:prize.id,confirmed:true,confirmedUnknown:!!unknown});
        }, needed > prize.eligible);
        draw.dataset.primary = ''; actions.append(draw);
      }
      row.append(description,actions); prizeList.append(row);
    }
    const active = prizes.find(prize => prize.id === visiblePrize);
    el('results-heading').textContent = active ? active.name + '｜中獎結果' : '中獎結果';
    el('exports').hidden = !winners.length;
    updateWinnerExport();
    el('trial').hidden = !trial;
    el('trial').textContent = trial ? '試抽（未存檔） ' + trial.map(row => row.label + '〔' + row.code + '〕').join('、') : '';
    const rows = winners.filter(row => row.prizeId === visiblePrize);
    updateStageResultButton();
    const byId = new Map(rows.map(row => [row.id,row]));
    if (!rows.length) results.append(node('p','尚無正式中獎結果。'));
    for (const winner of rows) {
      const row = node('div',''); row.className = 'lottery-row';
      const label = node('div','');
      label.append(node('strong', winner.label + '〔' + winner.code + '〕'),
        node('small',(winner.ordinal ? '眷屬' : '員工') + ' · ' + {drawn:'待領獎',claimed:'已領獎',absent:'缺席'}[winner.status]
        + (winner.replaces ? ' · 補抽 ' + byId.get(winner.replaces)?.code : '') + (winner.reason ? ' · ' + winner.reason : '')));
      row.append(label);
      if (winner.status === 'drawn') {
        const actions = node('div',''); actions.className = 'lottery-actions';
        actions.append(button('確認領獎', () => {
          if (window.confirm('確認「' + winner.label + '〔' + winner.code + '〕」已領獎？')) send({action:'claim',prize_id:winner.prizeId,winner_id:winner.id});
        }), button('缺席補抽', () => {
          redraw = winner; el('reason-label').textContent = winner.label + '〔' + winner.code + '〕的缺席原因';
          el('redraw').hidden = false; el('reason').focus();
        }, active.eligible < 1));
        row.append(actions);
      }
      results.append(row);
    }
  }
  async function load() {
    clearPreview();
    lock(true); status.textContent = '正在載入抽獎資料…';
    try { data = await checked(await request(query())); pending = null; closeRedraw(); resetPrize(); paint(); status.textContent = ''; }
    catch (error) { status.textContent = error.message; }
    finally { lock(false); if (data) await readVideoStatus(); }
  }
  async function send(values) {
    if (busy || (!pending && !values)) return;
    const body = pending || {...values, event_id:activeId, revision:data.revision, rosterVersion:data.rosterVersion, request_id:crypto.randomUUID()};
    lock(true); status.textContent = '處理中…';
    try {
      data = await checked(await request(endpoint,body)); pending = null;
      if (body.action === 'save_prize') resetPrize();
      if (body.action === 'import_prizes') clearPreview('已匯入 ' + body.prizes.length + ' 項獎項。');
      else if (!preview.hidden && data.revision !== importRevision) clearPreview('活動已更新，請重新上傳核對。');
      closeRedraw(); paint();
      status.textContent = data.replayed ? '已讀回前次操作結果。' : body.action === 'trial' ? '試抽完成。'
        : ({draw:'正式中獎名單已儲存。',redraw:'已保留原紀錄並補抽一位。',claim:'已確認領獎。'})[body.action] || '已儲存。';
      if (!data.replayed && ['trial','draw','redraw'].includes(body.action)) void playVideo(false, body.action === 'trial' ? 'trial' : 'result');
      else if (data.replayed && ['draw','redraw'].includes(body.action)) setStageResult(stageFrame('result'));
    } catch (error) {
      pending = error.definite || body.action === 'trial' ? null : body;
      status.textContent = pending ? '尚未確認操作結果。請重試同一次操作，或重新載入核對。' : error.message;
      if (body.action === 'import_prizes') {
        importNote.textContent = status.textContent;
        importNote.setAttribute('data-error','');
      }
    } finally { lock(false); }
  }
  open.onclick = () => {
    const selected = selectedEvent();
    if (!selected) { window.alert('請先選擇活動。'); return; }
    data = null; activeId = selected.id; pending = null; visiblePrize = ''; workspace.hidden = true; customVideo = null; videoStatusRead++;
    el('video-file').value = ''; el('video-options').open = false; renderVideoStatus();
    el('export-scope').value = 'prize'; el('audit-exports').open = false;
    el('event').textContent = selected.title; dialog.showModal(); load();
  };
  el('close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    stageReady = false; stage?.close(); stage = null;
    projectedResult = null;
    finishVideo();
  });
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  el('refresh').onclick = load;
  el('retry').onclick = () => send();
  el('prize-reset').onclick = resetPrize;
  el('redraw-cancel').onclick = closeRedraw;
  el('skip-video').onclick = () => finishVideo();
  el('video-file').onchange = () => { el('upload-video').disabled = !el('video-file').files.length; };
  el('upload-video').onclick = () => { const file = el('video-file').files[0]; if (file) void changeVideo(file); };
  el('reset-video').onclick = () => { if (window.confirm('確定移除本活動的自訂影片並恢復預設？')) void changeVideo(); };
  el('preview-video').onclick = () => { if (!busy) void playVideo(true); };
  el('mode').onchange = paintAttendance;
  el('include-over-attendance').onchange = paintAttendance;
  el('settings').onsubmit = event => {
    event.preventDefault(); send({action:'save_settings',mode:el('mode').value,policy:el('policy').value,includeOverAttendance:el('include-over-attendance').checked});
  };
  el('prize-form').onsubmit = event => {
    event.preventDefault(); send({action:'save_prize',prize_id:editing,name:el('prize-name').value,quantity:Number(el('quantity').value)});
  };
  el('redraw').onsubmit = event => {
    event.preventDefault();
    if (redraw) send({action:'redraw',prize_id:redraw.prizeId,winner_id:redraw.id,reason:el('reason').value,confirmed:true});
  };
  for (const b of el('exports').querySelectorAll('button')) b.onclick = async () => {
    lock(true);
    try {
      const format = b.dataset.lotteryExport;
      const list = b.hasAttribute('data-export-winners') ? '&list=winners' : '';
      const prize = list && el('export-scope').value === 'prize' ? '&prize_id=' + encodeURIComponent(visiblePrize) : '';
      const response = await request(query() + '&export=' + format + list + prize);
      if (!response.ok) await checked(response);
      const filename = response.headers.get('Content-Disposition')?.split("filename*=UTF-8''")[1];
      const url = URL.createObjectURL(await response.blob()), link = node('a','');
      link.href = url; link.download = filename ? decodeURIComponent(filename) : (list ? '中獎名單.' : '抽獎紀錄.') + format;
      document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url),60000);
    } catch (error) { status.textContent = error.message; }
    finally { lock(false); }
  };
}`;
