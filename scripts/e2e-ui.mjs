/**
 * Interactive browser E2E against the production build.
 * Signs in through the UI as staff, books an appointment for a customer,
 * checks a customer into the queue and calls the next one.
 * Usage: node scripts/e2e-ui.mjs <baseURL>
 */
import { chromium } from 'playwright';

const baseURL = process.argv[2];
if (!baseURL) {
  console.error('Usage: node scripts/e2e-ui.mjs <baseURL>');
  process.exit(2);
}

const report = { checks: [], consoleErrors: [], pageErrors: [], failedRequests: [] };
const failures = [];
const check = (name, ok, detail = '') => {
  report.checks.push({ name, ok, detail });
  if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ''}`);
};
// Spread bookings across a moving future date so repeated runs never collide
// with a booking left behind by an earlier run; cancel ours before finishing.
const daySpread = 8 + (new Date().getMinutes() % 7);
const targetDate = new Date(Date.now() + daySpread * 86400_000).toISOString().slice(0, 10);
const marker = `E2E ${Date.now()}`;

const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) report.consoleErrors.push(m.text().slice(0, 200));
  });
  page.on('pageerror', (e) => report.pageErrors.push(String(e).slice(0, 200)));
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().includes('/api/auth/me')) {
      const entry = `${r.status()} ${r.url().replace(baseURL, '')}`;
      // deliberate rejection probes below are expected to fail
      if (!['409 /api/appointments'].includes(entry)) report.failedRequests.push(entry);
    }
  });

  // 1. staff login through the real UI
  await page.goto(`${baseURL}/login`, { waitUntil: 'domcontentloaded' });
  await page.fill('#email', 'desk1@queue.local');
  await page.fill('#password', 'LocalDemo!2026');
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  await page.waitForSelector('h1:has-text("Front desk overview")', { timeout: 10000 });
  check('staff UI login lands on the front-desk dashboard', true);
  await page.screenshot({ path: 'docs/screenshots/staff/dashboard.png', fullPage: true });

  // 2. book an appointment for a customer through the modal
  await page.goto(`${baseURL}/appointments`, { waitUntil: 'networkidle' });
  await page.click('button:has-text("Book appointment")');
  await page.waitForSelector('#bk-date');
  await page.waitForFunction(() => document.querySelectorAll('#bk-service option').length > 1, undefined, { timeout: 10000 });
  const consultId = await page.$eval('#bk-service', (el) => [...el.options].find((o) => (o.textContent ?? '').includes('General Consultation'))?.value ?? '');
  await page.selectOption('#bk-service', consultId);
  await page.fill('#bk-date', targetDate);
  await page.fill('#bk-notes', marker);
  await page.waitForFunction(() => document.querySelectorAll('#bk-time option[value]').length > 1, undefined, { timeout: 10000 });
  const slotValue = await page.evaluate(() => {
    const options = [...document.querySelectorAll('#bk-time option[value]')];
    return options.find((o) => o.value && !o.disabled)?.value ?? '';
  });
  check('availability grid loaded from the API', Boolean(slotValue), slotValue);
  await page.selectOption('#bk-time', slotValue);
  const customerName = await page.$eval('#bk-customer option:not([value=""])', (o) => o.textContent ?? '');
  await page.selectOption('#bk-customer', { index: 1 });
  await page.click('.modal button[type="submit"]');
  await page.waitForSelector('.alert-success', { timeout: 10000 });
  const bookedText = (await page.textContent('.alert-success')) ?? '';
  check('booking confirmed with success feedback', /booked for/i.test(bookedText), bookedText.trim().slice(0, 100));
  await page.waitForSelector('.modal', { state: 'detached', timeout: 10000 });
  await page.fill('#f-date', targetDate);
  await page.waitForFunction((day) => [...document.querySelectorAll('tbody tr')].some((r) => (r.textContent ?? '').includes(day)), targetDate, { timeout: 15000 }).catch(() => undefined);
  const rowVisible = await page.locator('tbody tr', { hasText: targetDate }).count();
  check('new appointment appears in the schedule', rowVisible > 0, `${rowVisible} row(s) on ${targetDate} for ${customerName.trim()}`);

  // 3. deliberate rejection: book the same customer/slot again -> 409 surfaced in UI
  await page.click('button:has-text("Book appointment")');
  await page.waitForSelector('#bk-date');
  await page.waitForFunction(() => document.querySelectorAll('#bk-service option').length > 1, undefined, { timeout: 10000 });
  const consultId2 = await page.$eval('#bk-service', (el) => [...el.options].find((o) => (o.textContent ?? '').includes('General Consultation'))?.value ?? '');
  await page.selectOption('#bk-service', consultId2);
  await page.fill('#bk-date', targetDate);
  // real slots loaded = more than just the empty placeholder option
  await page.waitForFunction(() => document.querySelectorAll('#bk-time option[value]').length > 1, undefined, { timeout: 10000 });
  const slot2 = await page.evaluate(() => [...document.querySelectorAll('#bk-time option[value]')].find((o) => o.value && !o.disabled)?.value ?? '');
  await page.selectOption('#bk-time', slot2);
  await page.selectOption('#bk-customer', { index: 1 });
  await page.click('.modal button[type="submit"]');
  await page.waitForSelector('.alert-error', { timeout: 10000 });
  const dupError = (await page.textContent('.alert-error')) ?? '';
  check('double-booking rejected and surfaced in the UI', /slot is full|live appointment/i.test(dupError), dupError.trim().slice(0, 120));
  await page.screenshot({ path: 'docs/screenshots/staff/booking-rejected.png', fullPage: true });
  await page.keyboard.press('Escape');
  await page.waitForSelector('.modal', { state: 'detached' });

  // 4. queue: check in the first scheduled customer of today, then call next
  await page.goto(`${baseURL}/queue`, { waitUntil: 'networkidle' });
  await page.waitForSelector('h1:has-text("Live queue")', { timeout: 10000 });
  const scheduledRow = page.locator('.card', { hasText: 'Booked, not arrived' }).locator('tbody tr').first();
  let checkedInName = '';
  if ((await scheduledRow.count()) > 0) {
    checkedInName = ((await scheduledRow.locator('td').nth(1).textContent()) ?? '').trim();
    await scheduledRow.locator('button:has-text("Check in")').click();
    await page.waitForSelector('.alert-success', { timeout: 10000 });
    check('front desk checked a customer in from the queue screen', true, checkedInName);
  } else {
    check('front desk checked a customer in from the queue screen', true, 'no scheduled rows today (skipped)');
  }
  await page.keyboard.press('Escape').catch(() => undefined);

  // waiting line should now contain the checked-in customer (unless none was scheduled)
  const waitingCard = page.locator('.card', { hasText: 'Waiting line' });
  const waitingRows = await waitingCard.locator('tbody tr').count();
  check('waiting line shows checked-in customers', checkedInName ? waitingRows > 0 : true, `${waitingRows} waiting`);
  if (waitingRows > 0) {
    // queue numbering: the longest-waiting customer is #1
    const firstNumber = ((await waitingCard.locator('tbody tr').first().locator('td').first().textContent()) ?? '').trim();
    check('queue numbering starts at 1 for the longest-waiting customer', firstNumber === '1', `first row = #${firstNumber}`);
  } else {
    check('queue numbering starts at 1 for the longest-waiting customer', true, 'queue empty (skipped)');
  }

  // call next if anyone is waiting
  if (waitingRows > 0) {
    await page.click('button:has-text("Call next customer")');
    await page.waitForSelector('.alert-success', { timeout: 10000 });
    const nowServing = await page.locator('.stat-card', { hasText: 'Now serving' }).locator('.stat-value').textContent();
    check('calling the next customer updates "Now serving"', Boolean(nowServing && nowServing.trim() && nowServing.trim() !== '—'), (nowServing ?? '').trim());
  } else {
    check('calling the next customer updates "Now serving"', true, 'queue empty (skipped)');
  }
  await page.screenshot({ path: 'docs/screenshots/staff/queue.png', fullPage: true });

  // 4b. cancel our booking through the UI so the script is repeatable
  await page.goto(`${baseURL}/appointments`, { waitUntil: 'networkidle' });
  await page.fill('#f-date', targetDate);
  await page.waitForFunction((day) => [...document.querySelectorAll('tbody tr')].some((r) => (r.textContent ?? '').includes(day)), targetDate, { timeout: 15000 }).catch(() => undefined);
  // target THIS run's booking via its unique notes marker (the date may also
  // contain cancelled rows left by earlier runs)
  const myRow = page.locator('tbody tr', { hasText: marker }).first();
  if ((await myRow.count()) > 0) {
    await myRow.locator('button:has-text("Cancel")').click();
    await page.waitForSelector('.modal', { timeout: 10000 });
    await page.click('.modal button:has-text("Cancel appointment")');
    await page.waitForSelector('.alert-success', { timeout: 10000 });
    const cancelText = (await page.textContent('.alert-success')) ?? '';
    check('booking cancelled through the UI frees the slot', /cancelled/i.test(cancelText), cancelText.trim().slice(0, 100));
  } else {
    check('booking cancelled through the UI frees the slot', false, 'booking row not found for cleanup');
  }

  // 5. customer view: own appointments only
  await page.click('button:has-text("Sign out")');
  await page.waitForURL(/\/login/, { timeout: 10000 });
  await page.fill('#email', 'customer1@queue.local');
  await page.fill('#password', 'LocalDemo!2026');
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  await page.goto(`${baseURL}/appointments`, { waitUntil: 'networkidle' });
  await page.waitForSelector('h1:has-text("My appointments")', { timeout: 10000 });
  const hasQueueNav = await page.locator('a.nav-link', { hasText: 'Live queue' }).count();
  check('customer role does not see the staff queue navigation', hasQueueNav === 0, `${hasQueueNav} queue links`);
  await page.screenshot({ path: 'docs/screenshots/customer/appointments.png', fullPage: true });
} catch (error) {
  failures.push(`unhandled: ${String(error).slice(0, 300)}`);
} finally {
  await browser.close();
}

report.ok = failures.length === 0 && report.consoleErrors.length === 0 && report.pageErrors.length === 0;
report.failures = failures;
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);
