import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const bundle = process.env.STORE_APP_BUNDLE;
const { default: worker } = await import(bundle ? pathToFileURL(bundle).href : '../src/index.js');
const origin = 'https://isolated-activity-save.test';
const pageUrl = origin + '/activity-checkin-admin';

test('activity save shows failures beside the button and keeps the draft for retry', { timeout: 60000 }, async t => {
  const response = await worker.fetch(new Request(pageUrl), {}, {});
  assert.equal(response.status, 200);
  const html = await response.text();
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  try {
    for (const width of [390, 1366]) await t.test(`viewport ${width}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 750 } });
      const errors = [];
      const saves = [];
      const validation = '報名截止時間不可早於報名開始時間。';
      let outcome = 'expired';
      let event;
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => localStorage.setItem('sakura_admin_session', '{"token":"synthetic"}'));
      await page.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/activity-checkin-admin') return route.fulfill({ contentType: 'text/html;charset=utf-8', body: html });
        if (url.pathname === '/admin-api/activity-checkin' && request.method() === 'POST') {
          const { data, action } = request.postDataJSON();
          assert.equal(action, 'save_event');
          assert.equal(request.headers().authorization, 'Bearer synthetic');
          saves.push(data);
          if (outcome === 'expired') return route.fulfill({ status: 403, json: { success: false, message: '請先登入管理後台。' } });
          if (outcome === 'validation') return route.fulfill({ json: { success: false, message: validation } });
          event = { ...data, id: 'synthetic-activity', audience_scope: JSON.stringify(data.audience_scope) };
          return route.fulfill({ json: { success: true, data: { event } } });
        }
        if (url.pathname === '/admin-api/activity-checkin') {
          if (outcome === 'refresh-failed') return route.fulfill({ status: 503, json: { success: false, message: '活動列表暫時無法載入。' } });
          return route.fulfill({ json: { success: true, events: event ? [event] : [], selected_event_id: event?.id || '',
            attendance: [], summary: { event_total: event ? 1 : 0, active_total: 0, checkin_total: 0 } } });
        }
        if (url.pathname === '/admin-api/activity-form') {
          return route.fulfill({ json: { success: true, schema: { version: 1, fields: [], rules: [] }, revision: 0, registrations: [] } });
        }
        return route.fulfill({ status: 204 });
      });
      try {
        await page.goto(pageUrl);
        await page.locator('#af-dashboard-notice').waitFor({ state: 'hidden' });
        const form = page.locator('#eventForm');
        const title = form.locator('[name=title]');
        const location = form.locator('[name=location]');
        const description = form.locator('[name=description]');
        const audience = form.locator('[name=audience_scope][value=employee]');
        const submit = form.getByRole('button', { name: '儲存並產生 QR' });
        const status = form.locator('#activity-save-status');
        await submit.click();
        await status.getByText('請填寫活動名稱。').waitFor({ state: 'attached' });
        assert.equal(saves.length, 0);
        await title.fill('隔離活動草稿');
        await location.fill('測試會場');
        await description.fill('保留已輸入的內容');
        await audience.check();
        for (const [failure, expected] of [['expired', '請先登入管理後台。'], ['validation', validation]]) {
          outcome = failure;
          await submit.click();
          await status.getByText(expected, { exact: true }).waitFor();
          assert.equal(await status.getAttribute('data-state'), 'error');
          const messageBox = await status.boundingBox();
          const buttonBox = await submit.boundingBox();
          assert.ok(messageBox.y >= 0 && messageBox.y < 750);
          assert.ok(messageBox.y - buttonBox.y - buttonBox.height < 30);
          assert.equal(await title.inputValue(), '隔離活動草稿');
          assert.equal(await location.inputValue(), '測試會場');
          assert.equal(await description.inputValue(), '保留已輸入的內容');
          assert.equal(await audience.isChecked(), true);
        }
        outcome = 'refresh-failed';
        await submit.click();
        await status.getByText('活動已儲存，活動列表暫時無法更新。').waitFor();
        assert.equal(await form.locator('[name=id]').inputValue(), 'synthetic-activity');
        outcome = 'success';
        await submit.click();
        await status.getByText('活動已儲存。', { exact: true }).waitFor();
        assert.deepEqual(saves.map(data => data.id), ['', '', '', 'synthetic-activity']);
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    });
  } finally {
    await browser.close();
  }
});

test('roster searches names and employee numbers without changing activity totals', { timeout: 60000 }, async t => {
  const response = await worker.fetch(new Request(pageUrl), {}, {});
  assert.equal(response.status, 200);
  const html = await response.text();
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  try {
    for (const width of [390, 1366]) await t.test(`viewport ${width}`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 750 } });
      const requests = [], errors = [];
      let releaseSlow, slowStarted;
      const slowGate = new Promise(resolve => { releaseSlow = resolve; });
      const slowSeen = new Promise(resolve => { slowStarted = resolve; });
      const event = { id: 'event-test', title: '合成活動', status: 'active', audience_scope: '["employee"]' };
      const schema = { version: 1, fields: [
        { id: 'employee_name', label: '員工姓名', type: 'text' },
        { id: 'employee_no', label: '工號', type: 'text' }
      ], rules: [] };
      const rows = [
        ...Array.from({ length: 49 }, (_, i) => ({ id: 'extra-' + i, employee_name: '合成人員' + i,
          employee_no: 'extra-' + i, display_name: 'Synthetic', schema, answers: {},
          created_at: '2026-01-01T00:00:00Z', checked_in: false })),
        { id: 'one', employee_name: '測試小明', employee_no: '000123', display_name: 'LINE A', schema,
          answers: { employee_name: '測試小明', employee_no: '000123' }, created_at: '2026-01-01T00:00:00Z', checked_in: true, checked_at: '2026-01-01T01:00:00Z' },
        { id: 'two', employee_name: '測試小華', employee_no: '000456', display_name: 'LINE B', schema,
          answers: { employee_name: '測試小華', employee_no: '000456' }, registered_count: 4, created_at: '2026-01-02T00:00:00Z', checked_in: false }
      ];
      let attendanceReads = 0;
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => localStorage.setItem('sakura_admin_session', '{"token":"synthetic"}'));
      await page.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/activity-checkin-admin') return route.fulfill({ contentType: 'text/html;charset=utf-8', body: html });
        if (url.pathname === '/admin-api/activity-checkin') {
          assert.equal(request.method(), 'GET');
          if (url.searchParams.get('view') === 'attendance_list') {
            assert.equal(url.searchParams.get('event_id'),event.id);
            attendanceReads++;
            return route.fulfill({json:{success:true,event_id:event.id,checkin_count:1,
              attendance:[{employee_name:'簽到測試'+attendanceReads, nationality:'台灣',checked_at:'2026-12-19',line_user_id:'synthetic'}]}});
          }
          return route.fulfill({ json: { success: true, events: [event], selected_event_id: event.id,
            attendance: [], summary: { event_total: 1, active_total: 1, checkin_total: 0 } } });
        }
        if (url.pathname === '/admin-api/activity-form') {
          if (request.method() === 'POST') {
            const payload=request.postDataJSON();
            if(width===390 && !payload.employee_card_checked)return route.fulfill({status:409,json:{success:false,code:'employee_card_required',message:'請現場核對員工證的姓名與工號，再確認簽到。'}});
            assert.deepEqual(payload, {action:'manual_checkin',event_id:event.id,registration_id:'two',attendance_count:3,confirmed:true,
              ...(width===390?{employee_card_checked:true,card_employee_name:'測試小華',card_employee_no:'000456'}:{})});
            Object.assign(rows.at(-1), {checked_in:true, attendance_count:3, checked_at:'2026-12-19T10:00:00Z'});
            return route.fulfill({json:{success:true,message:'簽到成功'}});
          }
          assert.equal(request.method(), 'GET');
          assert.equal(request.headers().authorization, 'Bearer synthetic');
          const keyword = url.searchParams.get('roster_keyword') || '';
          requests.push(keyword);
          if (keyword === '慢查') { slowStarted(); await slowGate; }
          const matches = rows.filter(row => keyword === '慢查' ? row.id === 'one' : !keyword || row.employee_name.includes(keyword) || row.employee_no.includes(keyword));
          const pages = Math.max(1, Math.ceil(matches.length / 50));
          const currentPage = Math.min(Number(url.searchParams.get('roster_page') || 1), pages);
          return route.fulfill({ json: { success: true, event, schema, revision: 1, registration_count: 51, can_manual_checkin:true,
            checked_in_count: 1, not_checked_in_count: 50, roster_revision: 'synthetic-revision',
            roster_page: currentPage, roster_page_size: 50, roster_pages: pages, roster_match_count: matches.length,
            registrations: matches.slice((currentPage - 1) * 50, currentPage * 50) } });
        }
        return route.fulfill({ status: 204 });
      });
      try {
        await page.clock.install();
        await page.goto(pageUrl);
        await page.locator('#af-roster-count').filter({ hasText: '51 筆' }).waitFor();
        await page.locator('#af-attendance-refresh').click();
        await page.locator('#attendanceRows').filter({hasText:'簽到測試1'}).waitFor();
        assert.match(await page.locator('#af-attendance-count').innerText(),/1 筆/);
        await page.clock.fastForward(15000);
        await page.locator('#attendanceRows').filter({hasText:'簽到測試2'}).waitFor();
        assert.match(await page.locator('#af-attendance-time').innerText(),/最後更新/);
        await page.locator('#af-roster-open').click();
        const input = page.locator('#af-roster-keyword'), results = page.locator('#af-responses');
        await page.waitForFunction(() => document.querySelectorAll('#af-responses .af-response-row').length === 50);
        assert.equal(await results.locator('.af-response-row').count(), 50);
        assert.equal(await results.locator('summary span').filter({ hasText: '測試小華' }).count(), 0);
        await input.fill('小明');
        await input.press('Enter');
        await page.locator('#af-roster-match').filter({ hasText: '找到 1 筆' }).waitFor();
        await results.locator('summary span').filter({ hasText: '測試小明' }).waitFor();
        assert.equal(await results.locator('summary span').filter({ hasText: '測試小華' }).count(), 0);
        assert.match(await page.locator('#af-roster-match').textContent(), /1/);
        assert.match(await page.locator('#af-roster-dialog-count').textContent(), /51/);
        assert.match(await results.textContent(), /000123/);
        assert.match(await results.textContent(), /已簽到/);
        assert.match(await results.locator('.af-attendance-summary').first().textContent(), /報名 51 筆.*已簽到 1 筆.*未簽到 50 筆/);
        await input.fill('000456');
        await page.locator('#af-roster-search-submit').click();
        await results.locator('summary span').filter({ hasText: '測試小華' }).waitFor();
        assert.equal(await results.locator('summary span').filter({ hasText: '測試小明' }).count(), 0);
        assert.match(await results.textContent(), /000456/);
        assert.match(await results.textContent(), /未簽到/);
        await input.fill('沒有這個人');
        await page.locator('#af-roster-search-submit').click();
        await page.locator('#af-roster-match').filter({ hasText: '找不到符合' }).waitFor();
        assert.equal(await results.locator('.af-response-row').count(), 0);
        await page.locator('#af-roster-search-clear').click();
        await results.locator('summary span').filter({ hasText: '測試小明' }).waitFor();
        assert.equal(await input.inputValue(), '');
        assert.equal(await results.locator('.af-response-row').count(), 50);
        assert.deepEqual(requests.slice(-4), ['小明', '000456', '沒有這個人', '']);
        await input.fill('慢查');
        await input.press('Enter');
        await slowSeen;
        await input.fill('000456');
        await page.locator('#af-roster-search-submit').click();
        await results.locator('summary span').filter({ hasText: '測試小華' }).waitFor();
        const slowResponse = page.waitForResponse(r => new URL(r.url()).searchParams.get('roster_keyword') === '慢查');
        releaseSlow();
        await (await slowResponse).finished();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await results.locator('summary span').filter({ hasText: '測試小華' }).count(), 1);
        assert.equal(await results.locator('summary span').filter({ hasText: '測試小明' }).count(), 0);
        assert.equal(await page.locator('#af-roster-dialog').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
        const manual = results.getByRole('button', {name:'手動核准簽到'});
        await manual.click();
        const panel = results.locator('.af-manual-panel');
        assert.match(await panel.innerText(), /測試小華｜工號 000456/);
        assert.equal(await panel.getByRole('spinbutton').inputValue(), '4');
        await panel.getByRole('button',{name:'返回名單'}).click();
        await manual.click();
        await panel.getByRole('spinbutton').fill('3');
        await panel.getByRole('button',{name:'確認簽到'}).click();
        if(width===390){
          const approve=panel.getByRole('button',{name:'名冊人工核准簽到'});
          await approve.waitFor();assert.ok(await approve.isDisabled());
          await panel.getByRole('checkbox',{name:/核對員工證/}).check();
          await approve.click();
        }
        await results.locator('[data-attendance="checked-in"]').filter({hasText:'實到人數：3 人'}).waitFor();
        assert.equal(await manual.count(), 0);
        assert.equal(await input.inputValue(), '000456');
        assert.deepEqual(errors, []);
      } finally {
        releaseSlow();
        await page.close();
      }
    });
  } finally {
    await browser.close();
  }
});
