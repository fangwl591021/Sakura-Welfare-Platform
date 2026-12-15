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
