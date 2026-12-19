import { test, expect, type Page } from '@playwright/test';

async function login(page: Page, name: string) {
  await page.goto('/login');
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.getByText('Sign out', { exact: true })).toBeVisible();
}
async function screen(page: Page, name: string) {
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  if (process.env.PORTAL_SCREENSHOTS) {
    await expect(page.getByText('Loading…', { exact: true })).toHaveCount(0);
    await page.screenshot({ path: 'node_modules/.phase4-views/' + name.replace(/[^a-z]+/gi, '-') + '.png' });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('same-origin login, rotation, CSRF, socket upgrade and logout', async ({ page, baseURL }) => {
  const apiOrigins = new Set<string>();
  let upgraded = false;
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/v1/') || url.pathname.startsWith('/socket.io')) apiOrigins.add(url.origin);
  });
  page.on('websocket', socket => {
    const url = new URL(socket.url());
    if (url.pathname === '/socket.io' && url.host === new URL(baseURL!).host) {
      socket.on('framereceived', frame => {
        if (frame.payload.toString() === '3probe') upgraded = true;
      });
    }
  });
  await login(page, 'Aarav');
  const cookies = () => page.context().cookies();
  const before = (await cookies()).find(c => c.name === 'refresh_token');
  expect(before?.httpOnly && before.sameSite === 'Lax' && before.path === '/api/v1/auth').toBe(true);
  const denied = await page.request.post('/api/v1/auth/logout', { headers: { Origin: 'https://untrusted.example' } });
  expect(denied.status()).toBe(403);
  expect(await page.evaluate(async () => (await fetch('/api/v1/auth/refresh', { method: 'POST' })).status)).toBe(200);
  const after = (await cookies()).find(c => c.name === 'refresh_token');
  expect(!!after && after.value !== before?.value).toBe(true);
  await page.goto('/events/fest-2027');
  await screen(page, 'Participating stalls');
  await expect.poll(() => upgraded).toBe(true);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect.poll(async () => (await cookies()).some(c => ['access_token', 'refresh_token'].includes(c.name))).toBe(false);
  expect((await page.request.get('/api/v1/auth/me')).status()).toBe(401);
  expect([...apiOrigins]).toEqual([baseURL]);
});

test('attendee checkout, vendor handover and authenticated live tracking', async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'Aarav');
  await page.getByRole('link', { name: /College Cultural Fest/ }).first().click();
  await screen(page, 'Participating stalls');
  await page.getByPlaceholder('Search dishes or stalls').fill('no such dish');
  await expect(page.getByText('No matching stalls.')).toBeVisible();
  await page.getByPlaceholder('Search dishes or stalls').clear();
  await page.getByRole('link', { name: /Bombay Frankie.*View menu/ }).click();
  await screen(page, 'Paneer Tikka Frankie');
  await page.getByRole('button', { name: 'Add Paneer Tikka Frankie' }).click();
  await page.getByText('View cart', { exact: false }).last().click();
  await screen(page, 'Cart & pickup window');
  await page.locator('.slots button:enabled').first().click();
  await page.getByRole('button', { name: /Confirm pickup order/ }).click();
  await screen(page, 'Live order status');
  const code = await page.locator('header small').innerText();
  const pin = (await page.locator('.pin').innerText()).match(/\b\d{4}\b/)![0];
  const partner = await browser.newPage({ baseURL: 'http://localhost:3599' });
  try {
    await login(partner, 'Vikram');
    await partner.getByRole('link', { name: /Vendor partner/ }).click();
    await screen(partner, 'Menu availability & event requests');
    await partner.getByLabel('Vendor event').selectOption({ label: 'College Cultural Fest 2027' });
    await partner.getByText('Live orders', { exact: true }).click();
    await screen(partner, 'Live order queue');
    const ticket = partner.locator('.ticket').filter({ hasText: code });
    await expect(ticket).not.toContainText('PIN');
    await ticket.getByText('Accept & start preparing').click();
    await expect(page.locator('.tinted')).toContainText('Preparing');
    await ticket.getByText('Mark ready for pickup').click();
    await expect(page.locator('.tinted')).toContainText('Ready for pickup');
    await partner.getByText('Ready for pickup', { exact: true }).first().click();
    await ticket.getByText('Hand over').click();
    await ticket.getByPlaceholder('4-digit pickup PIN').fill(pin);
    await ticket.getByText('Verify & complete').click();
    await expect(page.locator('.tinted')).toContainText('Completed');
    await partner.getByText('Profile & payouts').click();
    await screen(partner, 'Vendor profile & settlement summary');
    await expect(partner.getByText('Simulated T+1 Preview')).toBeVisible();
  } finally { await partner.close(); }
});

test('organiser dashboard, discovery, confirmation and published stock', async ({ page, browser }) => {
  await login(page, 'Rohan');
  await page.locator('a[href^="/organiser/events/"]').filter({ hasText: 'College Cultural Fest' }).click();
  await screen(page, 'Confirmed vendor lineup');
  await expect(page.getByAltText('Public event QR code')).toBeVisible();
  await page.getByText('Book more vendors').click();
  await screen(page, 'Discover & book campus vendors');
  await page.getByText('Pure Veg', { exact: true }).click();
  await page.getByText('Create & publish', { exact: true }).click();
  await screen(page, 'Create & publish event');
  await page.goto('/organiser/events/new');
  await screen(page, 'Event details & food requirements');
  const festival = 'Browser festival ' + Date.now();
  await page.getByLabel('Event name').fill(festival);
  const date = new Date(Date.now() + 7 * 86400000).toISOString().slice(0,10);
  await page.getByLabel('Start date').fill(date);
  await page.getByLabel('End date').fill(date);
  await page.getByLabel('Campus venue').fill('Campus');
  await page.getByLabel('Pickup zone').fill('Gate A');
  await page.getByLabel('Daily attendance').fill('300');
  await page.getByText('Save event details').click();
  await screen(page, 'Discover & book campus vendors');
  const stall = page.locator('section.card').filter({ hasText: 'Bombay Frankie' });
  await stall.getByText('Send booking request').click();
  await expect(stall.getByText('Requested', { exact: true })).toBeVisible();
  const vendor = await browser.newPage({ baseURL: 'http://localhost:3599' });
  const attendee = await browser.newPage({ baseURL: 'http://localhost:3599', viewport: { width: 390, height: 844 } });
  try {
    await login(vendor, 'Vikram');
    await vendor.getByRole('link', { name: /Vendor partner/ }).click();
    await vendor.locator('.line.stack').filter({ hasText: festival }).getByText('Accept request').click();
    await stall.getByPlaceholder('Stall code').fill('Z9');
    await stall.getByPlaceholder('Collection point').fill('Gate A');
    await stall.getByText('Confirm vendor').click();
    await expect(stall.getByText('Confirmed', { exact: true })).toBeVisible();
    await page.getByText('Create & publish', { exact: true }).click();
    await page.getByText('Publish food lineup').click();
    await expect(page.getByAltText('Public event QR code')).toBeVisible();
    const publicPage = await page.getByText('Public food page', { exact: true }).first().getAttribute('href');
    await login(attendee, 'Aarav');
    await attendee.goto(publicPage!);
    await attendee.getByRole('link', { name: /Bombay Frankie.*View menu/ }).click();
    const add = attendee.getByRole('button', { name: 'Add Paneer Tikka Frankie' });
    await expect(add).toBeEnabled();
    await vendor.getByLabel('Vendor event').selectOption({ label: festival });
    await vendor.locator('tr').filter({ hasText: 'Paneer Tikka Frankie' }).getByText('In stock').click();
    await expect(add).toBeDisabled();
    await vendor.locator('tr').filter({ hasText: 'Paneer Tikka Frankie' }).getByText('Sold out').click();
    await expect(add).toBeEnabled();
    await vendor.getByText('Live orders', { exact: true }).click();
    await expect(vendor.getByText('No orders in this queue.')).toBeVisible();
    await add.click();
    await attendee.getByText('View cart', { exact: false }).last().click();
    await attendee.locator('.slots button:enabled').first().click();
    await attendee.getByRole('button', { name: /Confirm pickup order/ }).click();
    const pin = (await attendee.locator('.pin').innerText()).match(/\b\d{4}\b/)![0];
    const code = await attendee.locator('header small').innerText();
    const ticket = vendor.locator('.ticket').filter({ hasText: code });
    await expect(ticket).toBeVisible();
    await expect(page.locator('.metrics .card').nth(1).locator('h2')).toHaveText('1');
    await ticket.getByText('Accept & start preparing').click();
    await expect(attendee.locator('.tinted')).toContainText('Preparing');
    await ticket.getByText('Mark ready for pickup').click();
    await expect(attendee.locator('.tinted')).toContainText('Ready for pickup');
    await vendor.getByText('Ready for pickup', { exact: true }).first().click();
    await ticket.getByText('Hand over').click();
    const field = ticket.getByPlaceholder('4-digit pickup PIN');
    await field.fill('0000');
    await ticket.getByText('Verify & complete').click();
    await expect(vendor.getByText('Incorrect pickup PIN.', { exact: false })).toBeVisible();
    await field.fill(pin);
    await ticket.getByText('Verify & complete').click();
    await expect(attendee.locator('.tinted')).toContainText('Completed');
    await expect(page.getByText(code.slice(1) + ' · completed')).toBeVisible();
    await expect(page.getByText('0 active orders')).toBeVisible();
    await vendor.getByRole('button', { name: 'Completed', exact: true }).click();
    await expect(ticket).toBeVisible();
  } finally {
    await attendee.close();
    await vendor.close();
  }
});

test('loading, failed event request, retry and empty search', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let failing = true;
  await page.route('**/api/v1/events/fest-2027/public', async route => {
    if (!failing) return route.continue();
    await route.fulfill({ status: 503, json: { detail: 'Test unavailable' } });
  });
  await page.goto('/events/fest-2027');
  await expect(page.getByRole('status').first()).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'Test unavailable' })).toContainText('Test unavailable');
  failing = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await screen(page, 'Participating stalls');
  await page.getByPlaceholder('Search dishes or stalls').fill('unmatched dish');
  await expect(page.getByText('No matching stalls.')).toBeVisible();
});

test('vendor profile, serving capacity and event pricing persist and reach attendees', async ({ page, browser }) => {
  await login(page, 'Vikram');
  await page.getByRole('link', { name: /Vendor partner/ }).click();
  await page.getByLabel('Vendor event').selectOption({ label: 'College Cultural Fest 2027' });
  await page.getByText('Profile & payouts').click();
  const capacity = page.getByLabel('Plates / hour');
  const prep = page.getByLabel('Avg prep (min)');
  const name = page.getByLabel('Vendor display name');
  const price = page.getByLabel('Price for Paneer Tikka Frankie');
  const old = await Promise.all([capacity, prep, name, price].map(field => field.inputValue()));
  const attendee = await browser.newPage({ baseURL: 'http://localhost:3599', viewport: { width: 390, height: 844 } });
  const saveProfile = async (values: string[]) => {
    await capacity.fill(values[0]!);
    await prep.fill(values[1]!);
    await name.fill(values[2]!);
    await page.getByText('Save profile & capacity').click();
    await expect(page.getByText('Profile saved', { exact: false })).toBeVisible();
    await page.getByLabel('Dismiss').click();
  };
  const savePrice = async (amount: string) => {
    await price.fill(amount);
    await price.locator('..').getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Menu updated')).toBeVisible();
    await page.getByLabel('Dismiss').click();
  };
  try {
    await login(attendee, 'Aarav');
    await attendee.goto('/events/fest-2027');
    await attendee.getByRole('link', { name: /Bombay Frankie.*View menu/ }).click();
    await expect(attendee.getByText('Paneer Tikka Frankie')).toBeVisible();
    await saveProfile(['360','7','Bombay Frankie Test']);
    await expect(page.getByText('90 orders per window')).toBeVisible();
    await savePrice('145.50');
    await expect(attendee.getByText('₹145.50')).toBeVisible();
    await page.reload();
    await expect(name).toHaveValue('Bombay Frankie Test');
    await expect(capacity).toHaveValue('360');
    await expect(prep).toHaveValue('7');
    await expect(price).toHaveValue('145.5');
    await attendee.getByLabel('Add Paneer Tikka Frankie').click();
    await attendee.getByText('View cart', { exact: false }).last().click();
    await expect(attendee.getByText('90 slots left').first()).toBeVisible();
    await expect(attendee.getByText('Pay ₹160.50', { exact: false })).toBeVisible();
  } finally {
    await attendee.close();
    await saveProfile(old);
    await savePrice(old[3]!);
  }
});
