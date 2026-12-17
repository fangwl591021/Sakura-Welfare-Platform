import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { chromium } from 'playwright';
import { contentFixture, source } from './vendor-content-fixture.mjs';

const origin = 'https://fixture.test';

test('new applications require a recoverable Email before upload or persistence', async t => {
  const f = contentFixture();
  t.after(f.close);
  const application = {
    name: 'Registration fixture',
    vendor_portal_username: 'register-test',
    vendor_portal_password: 'fixture-password',
  };
  let uploadCalls = 0;
  f.context.processVendorFileUploads = async (_env, _origin, data) => {
    uploadCalls += 1;
    return data;
  };
  f.context.issueVendorLineCode = async () => ({ success: true, data: {} });
  for (const invalid of [undefined, '   ', 'local@localhost', 'first@example.test,second@example.test']) {
    const result = await f.apply({ ...application, email: invalid });
    assert.equal(result.success, false);
    assert.equal(result.field, 'email');
  }
  assert.equal(uploadCalls, 0);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM welfare_vendors').get().n, 2);

  const result = await f.apply({ ...application, email: ' contact+vendor@example.test ' });
  assert.equal(result.success, true, result.message);
  assert.equal(f.row(result.data.id).email, 'contact+vendor@example.test');
  assert.equal(uploadCalls, 1);
});

test('admin cannot register a vendor or approve an application without its Email', async t => {
  const f = contentFixture();
  t.after(f.close);
  const handler = source.match(/async function handleVendorManagementAction\([^]*?\n\}/)[0];
  vm.runInContext(handler, f.context);
  const call = (action, data) => f.context.handleVendorManagementAction(
    new Request(origin + '/admin-api/vendor-management', { method: 'POST', body: JSON.stringify({ action, data }) }),
    f.db, {}
  );

  const newVendor = await call('vendor.save', { name: 'New vendor without email' });
  assert.equal(newVendor.field, 'email');
  f.sqlite.prepare("UPDATE welfare_vendors SET status='pending' WHERE id='a'").run();
  const approve = await call('vendor.status', { id: 'a', status: 'approved' });
  assert.equal(approve.field, 'email');
  assert.equal(f.row().status, 'pending');
  const saveApproved = await call('vendor.save', { id: 'a', name: f.row().name, status: 'approved', email: '' });
  assert.equal(saveApproved.field, 'email');
  assert.equal(f.row().status, 'pending');

  const oldApprovedRow = f.row('b');
  const saveExisting = await call('vendor.save', {
    ...oldApprovedRow,
    name: 'Existing vendor updated',
    vendor_portal_password: '',
  });
  assert.equal(saveExisting.success, true, saveExisting.message);
  assert.equal(f.row('b').email, '');
  assert.equal(f.row('b').vendor_portal_password, oldApprovedRow.vendor_portal_password);
});

test('served registration form shows the Email error in place and keeps the draft', async t => {
  const ref = process.env.STORE_APP_BUNDLE ? pathToFileURL(process.env.STORE_APP_BUNDLE).href : '../src/index.js';
  const { default: worker } = await import(ref);
  const response = await worker.fetch(new Request(origin + '/vendor-apply'), {}, {});
  assert.equal(response.status, 200);
  const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 393, height: 852 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(8000);
  const errors = [];
  const submissions = [];
  page.on('pageerror', error => errors.push(error.message));
  const html = await response.text();
  await page.context().route('**/*', async route => {
    const req = route.request();
    if (req.url() === origin + '/vendor-apply' && req.method() === 'GET') {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    }
    if (req.url() === origin + '/api/vendor-apply' && req.method() === 'POST') {
      submissions.push(req.postDataJSON());
      return route.fulfill({ json: { success: true, data: { id: 'fixture-registration' } } });
    }
    return route.abort();
  });
  await page.goto(origin + '/vendor-apply');
  const form = page.locator('#vendorApplyForm');
  for (const [name, value] of [
    ['name', 'Registration fixture'],
    ['contact_name', 'Fixture contact'],
    ['phone', '0900000000'],
    ['vendor_portal_username', 'fixture-login'],
    ['vendor_portal_password', 'fixture-password'],
  ]) await form.locator('[name="' + name + '"]').fill(value);
  await form.locator('[data-vendor-content="discount_policy"] [data-rich-editor]').fill('測試優惠九折');
  const email = form.getByLabel('聯絡 Email *', { exact: true });
  const submit = form.getByRole('button', { name: '送出申請', exact: true });
  assert.equal(await email.getAttribute('required'), '');
  await submit.click();
  await page.locator('#vendorContactEmailError').waitFor();
  assert.equal(await email.getAttribute('aria-invalid'), 'true');
  assert.equal(await form.locator('[name=name]').inputValue(), 'Registration fixture');
  assert.equal(submissions.length, 0);
  await email.fill('incorrect');
  await submit.click();
  assert.equal(await email.getAttribute('aria-invalid'), 'true');
  assert.equal(submissions.length, 0);
  await email.fill('contact+vendor@example.test');
  await submit.click();
  await page.locator('#msg').getByText(/fixture-registration/).waitFor();
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0].email, 'contact+vendor@example.test');
  assert.deepEqual(errors, []);
});
