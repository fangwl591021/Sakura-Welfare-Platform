import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { coverFixture } from './activity-cover.test.mjs';
import { familyForm, validAnswers } from './activity-form.test.mjs';
import { qrFixture, QR_USER } from './activity-qr-checkin.test.mjs';
import { readActivityAttendanceCandidate, commitActivityAttendance } from '../src/activity-attendance-service.js';
import { checkinByActivityKeyword } from '../src/activity-keyword-checkin.js';

const rosterSql = readFileSync(new URL('../migrations/0035_employee_roster.sql', import.meta.url), 'utf8');
const update = codes => ({ id: 'event-1', title: '測試限定場', audience_scope: ['restricted'], restricted_employee_nos: codes });
function seed(f, uid = 'test-member') {
  f.sqlite.exec(rosterSql);
  f.sqlite.exec(`INSERT INTO employee_roster(employee_no,employee_name) VALUES('0001','測試員工甲'),('0002','測試員工乙'),('0003','測試尚未綁定');
    INSERT INTO welfare_members(line_user_id,employee_no,member_type,status,bind_status) VALUES('another-member','0002','employee','active','bound');`);
  f.sqlite.prepare('UPDATE welfare_members SET employee_no=? WHERE line_user_id=?').run('0001', uid);
}

test('event editing validates, saves and reloads an explicit roster snapshot', async () => {
  const f = coverFixture();
  try {
    seed(f);
    for (const invalid of [update([]), update(['0004']), { ...update(['0001']), audience_scope: ['all', 'restricted'] }]) {
      assert.equal((await f.save(invalid)).success, false);
    }
    assert.equal((await f.save(update(['0003', '0001', '0001']), 'test-employee')).success, false);
    const saved = await f.save(update(['0003', '0001', '0001']));
    assert.equal(saved.success, true);
    assert.deepEqual(JSON.parse(saved.data.event.audience_scope), { mode: 'restricted', employee_nos: ['0001', '0003'] });
    assert.equal((await f.save({ id: 'event-1', title: '原有編輯方式' })).success, true);
    const dashboard = await f.call(new Request('https://activity.test/admin-api/activity-checkin', { headers: { Authorization: 'Bearer test-admin' } }));
    const data = await dashboard.json();
    assert.equal(data.can_manage_audience, true);
    assert.equal(data.events[0].audience_scope, saved.data.event.audience_scope);
  } finally { f.sqlite.close(); }
});

test('list, direct link and submission require the selected employee’s verified LINE binding', async () => {
  const f = coverFixture();
  try {
    seed(f);
    assert.equal((await f.save(update(['0001', '0003']))).success, true);
    const form = await f.call(f.request('/admin-api/activity-form', { action: 'save', event_id: 'event-1', schema: familyForm, revision: 0, confirmed: true }));
    assert.equal(form.status, 200);
    const list = uid => f.call(f.request('/api/activity-registration', null, uid));
    const detail = uid => f.call(f.request('/api/activity-registration?event_id=event-1', null, uid));
    const submit = uid => f.call(f.request('/api/activity-registration', { event_id: 'event-1', revision: 1, answers: validAnswers }, uid));
    const selected = await (await list('test-member')).json();
    assert.deepEqual(selected.events.map(event => event.id), ['event-1']);
    assert.doesNotMatch(JSON.stringify(selected), /employee_nos|0003/);
    assert.deepEqual((await (await list('another-member')).json()).events, []);
    assert.equal((await detail('another-member')).status, 403);
    assert.equal((await submit('another-member')).status, 403);
    assert.equal((await detail('test-member')).status, 200);
    assert.equal((await submit('test-member')).status, 200);
    assert.equal((await f.save(update(['0003']))).success, true);
    assert.equal((await detail('test-member')).status, 403);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM welfare_activity_registrations').get().n, 1);
    f.sqlite.exec("UPDATE welfare_members SET employee_no='0003',bind_status='unbound' WHERE line_user_id='another-member'");
    assert.equal((await detail('another-member')).status, 403);
    f.sqlite.exec("UPDATE welfare_members SET bind_status='bound' WHERE line_user_id='another-member'");
    assert.equal((await detail('another-member')).status, 200);
    f.sqlite.exec("DELETE FROM employee_roster WHERE employee_no='0003'");
    assert.equal((await detail('another-member')).status, 403);
  } finally { f.sqlite.close(); }
});

test('the direct QR URL and managed cover disclose content only to an eligible viewer', async t => {
  const f = await qrFixture();
  try {
    seed(f, QR_USER);
    const cover = 'workspace/activity/restricted-test.png';
    const url = 'https://activity.test/file/' + encodeURIComponent(cover);
    f.files.set(cover, { body: 'test-image', type: 'image/png' });
    const saved = await f.save({ ...update(['0001']), cover_image_url: url, cover_image_key: cover });
    assert.equal(saved.success, true);
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
      assert.equal(String(_url), 'https://api.line.me/oauth2/v2.1/verify');
      const uid = new URLSearchParams(options.body).get('id_token');
      return Response.json({ sub: uid });
    });
    const qrUrl = 'https://activity.test/api/activity-checkin?event_id=event-1&token=original-qr&uid=' + QR_USER;
    const request = (path, uid) => f.call(new Request(path, { headers: uid ? { Authorization: 'Bearer ' + uid } : {} }));
    for (const uid of [undefined, 'another-member']) {
      assert.equal((await (await request(qrUrl, uid)).json()).success, false);
      assert.equal((await request(url, uid)).status, 404);
    }
    const allowed = await (await request(qrUrl, QR_USER)).json();
    assert.equal(allowed.event.title, '測試限定場');
    assert.doesNotMatch(JSON.stringify(allowed), /employee_nos|original-qr/);
    assert.equal(await (await request(url, QR_USER)).text(), 'test-image');
    assert.equal((await request(url, 'test-admin')).status, 200);
  } finally { f.sqlite.close(); }
});

test('QR and LINE keyword check-in enforce the current list and recheck the roster at write time', async () => {
  const f = await qrFixture();
  try {
    seed(f, QR_USER);
    f.sqlite.prepare('UPDATE welfare_activity_events SET audience_scope=?').run(JSON.stringify({ mode: 'restricted', employee_nos: ['0001'] }));
    const candidate = await readActivityAttendanceCandidate(f.env.DB, 'event-1', QR_USER);
    assert.equal(candidate.success, true);
    f.sqlite.exec("DELETE FROM employee_roster WHERE employee_no='0001'");
    assert.equal((await commitActivityAttendance(f.env.DB, candidate, { actor: 'test', source: 'test' })).code, 'state_changed');
    const rule = f.sqlite.prepare("SELECT * FROM line_keyword_rules WHERE id='activity-checkin:event-1'").get();
    const signatureVerified = true, item = { LINE_user_id: QR_USER, sourceType: 'user', eventType: 'message', messageType: 'text', text: rule.keyword };
    const checkIn = () => checkinByActivityKeyword({ db: f.env.DB, rule, signatureVerified, item });
    assert.equal((await checkIn()).code, 'denied');
    f.sqlite.exec("INSERT INTO employee_roster(employee_no) VALUES('0001')");
    assert.equal((await checkIn()).code, 'checked_in');
    assert.equal((await (await f.qrCall(f.confirm)).json()).code, 'already_checked_in');
    assert.equal(f.count(), 1);
  } finally { f.sqlite.close(); }
});

test('the served activity editor includes the picker and valid inline scripts', async () => {
  const f = coverFixture();
  try {
    const response = await f.call(new Request('https://activity.test/activity-checkin-admin'));
    const html = await response.text();
    assert.match(html, /限定對象（手動選人）/);
    assert.match(html, /id="activityAudienceSelectAll"/);
    for (const [, script] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(script);
  } finally { f.sqlite.close(); }
});
