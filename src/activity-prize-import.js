// Also embedded in the admin page for local previews. Keep this function self-contained.
export function checkPrizeRows(rows, existing) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 100) throw new Error('每次請匯入 1 至 100 筆獎項。');
  const names = new Set(existing.map(p => p.name.normalize('NFKC').trim().toLowerCase()));
  const seen = new Map();
  return rows.map((row, index) => {
    const name = typeof row?.name === 'string' ? row.name.trim() : '';
    const quantity = row?.quantity;
    const key = name.normalize('NFKC').trim().toLowerCase();
    const line = Number.isSafeInteger(row?.line) && row.line > 1 ? row.line : index + 2;
    let error = '';
    if (!name || name.length > 100 || /[\u0000-\u001f]/.test(name)) error = '請填寫 1 至 100 字的單行獎項名稱';
    else if (names.has(key)) error = '此活動已有同名獎項';
    else if (seen.has(key)) error = '與第 ' + seen.get(key) + ' 列重複';
    else seen.set(key, line);
    if (!error && (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000)) error = '名額須為 1 至 1,000 的整數';
    return { line, name, quantity, error };
  });
}

// Read only the XML parts needed by the two-column template in the user's browser.
export const readPrizeSheet = String.raw`async function readPrizeSheet(file) {
  if (!/\.xlsx$/i.test(file.name) || file.size > 2097152) throw new Error('請選擇 2 MB 以內的 Excel 活頁簿（.xlsx）。');
  const bytes = await file.arrayBuffer();
  const view = new DataView(bytes), decoder = new TextDecoder('utf-8', {fatal:true});
  const u16 = p => view.getUint16(p,true), u32 = p => view.getUint32(p,true);
  const bad = () => { throw new Error('無法讀取 Excel，請使用範本另存為未加密的 .xlsx 檔。'); };
  let end = bytes.byteLength - 22;
  while (end >= Math.max(0, bytes.byteLength-65557) && u32(end) !== 0x06054b50) end--;
  if (end < 0 || u32(end) !== 0x06054b50 || u16(end+10) > 256) bad();
  const parts = new Map();
  let p = u32(end+16);
  for (let i=0; i<u16(end+10); i++) {
    if (u32(p) !== 0x02014b50 || u16(p+8)&1) bad();
    const name = decoder.decode(new Uint8Array(bytes,p+46,u16(p+28)));
    if (parts.has(name)) bad();
    parts.set(name,p);
    p += 46 + u16(p+28) + u16(p+30) + u16(p+32);
  }
  let budget = 4194304;
  async function xml(name) {
    const pos = parts.get(name);
    if (pos === undefined) bad();
    const local = u32(pos+42), size = u32(pos+24), method = u16(pos+10);
    if (size > budget || u32(local) !== 0x04034b50 || ![0,8].includes(method)) bad();
    budget -= size;
    const start = local+30+u16(local+26)+u16(local+28);
    const input = new Uint8Array(bytes,start,u32(pos+20));
    let content = input;
    if (method === 8) {
      if (typeof DecompressionStream !== 'function') throw new Error('請改用新版 Chrome 或 Safari 開啟此頁。');
      const reader = new Blob([input]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      content = new Uint8Array(size);
      let offset = 0;
      for (;;) {
        const {done,value} = await reader.read();
        if (done) break;
        if (offset + value.length > size) { await reader.cancel(); bad(); }
        content.set(value,offset);
        offset += value.length;
      }
      if (offset !== size) bad();
    }
    if (content.length !== size) bad();
    const source = decoder.decode(content);
    if (/<!DOCTYPE/i.test(source)) bad();
    const doc = new DOMParser().parseFromString(source,'application/xml');
    if (doc.querySelector('parsererror')) bad();
    return doc;
  }
  const all = (root,tag) => Array.from(root.getElementsByTagNameNS('*',tag));
  const sheets = all(await xml('xl/workbook.xml'),'sheet');
  if (sheets.length !== 1) throw new Error('請只保留一張獎項工作表，避免漏匯其他分頁。');
  const id = sheets[0].getAttribute('r:id') || Array.from(sheets[0].attributes).find(a => a.localName === 'id')?.value;
  const rel = all(await xml('xl/_rels/workbook.xml.rels'),'Relationship').find(r => r.getAttribute('Id') === id);
  const target = rel?.getAttribute('Target')?.replace(/^\/xl\//,'');
  if (!/^worksheets\/[^/]+\.xml$/.test(target || '') || rel.hasAttribute('TargetMode')) bad();
  const sheet = await xml('xl/'+target);
  const text = root => all(root,'t').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');
  const strings = parts.has('xl/sharedStrings.xml') ? all(await xml('xl/sharedStrings.xml'),'si').map(text) : [];
  const rows = [];
  let hasHeader = false;
  for (const row of all(sheet,'row')) {
    const line = Number(row.getAttribute('r')), cells = new Map();
    if (!Number.isSafeInteger(line) || line < 1) bad();
    for (const cell of all(row,'c')) {
      const ref = /^([A-Z]+)(\d+)$/.exec(cell.getAttribute('r'));
      if (!ref || Number(ref[2]) !== line) bad();
      const type = cell.getAttribute('t') || 'n';
      if (all(cell,'f').length || !['s','n','str','inlineStr'].includes(type)) {
        throw new Error('第 ' + line + ' 列請使用純文字或數字，不可使用公式或錯誤值。');
      }
      let value = type === 'inlineStr' ? text(cell) : (all(cell,'v')[0]?.textContent || '');
      if (type === 's') {
        if (!/^\d+$/.test(value) || strings[Number(value)] === undefined) bad();
        value = strings[Number(value)];
      }
      if (!value.trim()) continue;
      if (!['A','B'].includes(ref[1]) || cells.has(ref[1])) throw new Error('第 ' + line + ' 列只可填寫 A、B 兩欄。');
      cells.set(ref[1],value.trim());
    }
    if (!cells.size) continue;
    const name = cells.get('A') || '', qty = cells.get('B') || '';
    if (!hasHeader) {
      if (line !== 1 || name !== '獎項名稱' || qty !== '名額') throw new Error('請將 A1 設為「獎項名稱」、B1 設為「名額」。');
      hasHeader = true;
    } else {
      if (rows.length >= 100) throw new Error('每次最多匯入 100 筆獎項，請分次匯入。');
      rows.push({line, name, quantity:/^\d+(?:\.0+)?$/.test(qty) ? Number(qty) : qty});
    }
  }
  if (!rows.length) throw new Error('未找到獎項，請從第 2 列開始填寫。');
  return rows;
}`;
