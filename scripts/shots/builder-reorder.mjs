// Run with npx -y -p playwright node scripts/shots/builder-reorder.mjs.
import assert from 'node:assert/strict';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';

async function checkReorder(browser, base, theme) {
  const { page, context, errors } = await newShotPage(browser, { base, theme, fixture: loadFixture(),
    viewport: theme === 'light' ? [1360, 880] : [900, 640],
    tweakRider: (p) => { p.settings.mode = 'workouts'; },
  });
  page.setDefaultTimeout(5000);
  const s = helpers(page, base, theme);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const list = page.locator('.b-rows');
  const rows = list.locator('.b-block');
  const order = () => rows.locator('b').allTextContents();
  async function grab(index) {
    const handle = rows.nth(index).locator('.b-handle');
    await handle.hover();
    await page.mouse.down();
  }
  async function point(index, fraction) {
    const { x, y, height } = await rows.nth(index).boundingBox();
    await page.mouse.move(x + 32, y + height * fraction);
  }

  await s.open('#/builder');
  await button('+ Start blank').click();
  await button('+ Warm-up').click();
  await button('+ Intervals').click();
  await button('Add message').click();
  const cue = page.getByRole('textbox', { name: 'Message' });
  await cue.fill('Push');
  await button('+ Cool-down').click();
  await list.scrollIntoViewIfNeeded();
  await grab(1);
  await point(2, .75);
  const opacity = (locator) => locator.evaluate((el) => Number(getComputedStyle(el).opacity));
  const copy = page.locator('.b-block[inert]');
  const source = rows.nth(1);
  assert.ok(await opacity(source) < 1);
  assert.ok(await opacity(copy) > 0 && await opacity(copy) < 1);
  assert.equal(await copy.innerText(), await source.innerText());
  assert.equal(await copy.evaluate((el) => getComputedStyle(el).pointerEvents), 'none');
  const line = page.locator('.b-drop');
  async function checkLine(index, after) {
    const row = await rows.nth(index).boundingBox();
    const marker = await line.boundingBox();
    assert.ok(marker.height >= 2 && marker.height <= 5 && marker.width >= row.width - 4);
    assert.ok(Math.abs(marker.y + marker.height / 2 - row.y - (after ? row.height : 0)) <= 2);
    assert.equal(await line.evaluate((el) => getComputedStyle(el).backgroundColor),
      await rows.locator('[aria-pressed=true]').evaluate((el) => getComputedStyle(el.parentElement).borderColor));
  }
  await checkLine(2, true);
  const start = await copy.boundingBox();
  await point(0, .25);
  assert.ok((await copy.boundingBox()).y < start.y);
  await checkLine(0, false);
  await page.mouse.up();
  assert.deepEqual(await order(), ['3 × Intervals', 'Warm-up', 'Cool-down']);
  const efforts = page.locator('.b-chart .seg.current');
  assert.equal(await efforts.count(), 3);
  assert.equal(await cue.inputValue(), 'Push');
  const firstX = (await efforts.first().boundingBox()).x;
  await grab(0);
  await point(2, .25);
  await checkLine(2, false);
  await page.mouse.up();
  assert.deepEqual(await order(), ['Warm-up', '3 × Intervals', 'Cool-down']);
  await grab(1);
  await point(2, .75);
  await page.mouse.up();
  assert.deepEqual(await order(), ['Warm-up', 'Cool-down', '3 × Intervals']);
  assert.ok((await efforts.first().boundingBox()).x > firstX);
  for (const cancel of ['Escape', 'pointercancel', 'return']) {
    await rows.first().getByRole('button').hover();
    await page.mouse.down();
    await point(2, .75);
    if (cancel === 'Escape') await page.keyboard.press('Escape');
    if (cancel === 'pointercancel') await list.dispatchEvent('pointercancel', { pointerId: 1 });
    if (cancel !== 'return') assert.equal(await copy.count(), 0);
    await point(0, .5);
    await page.mouse.up();
    assert.equal(await copy.count(), 0);
    assert.equal(await line.count(), 0);
    assert.equal(await opacity(rows.first()), 1);
    assert.deepEqual(await order(), ['Warm-up', 'Cool-down', '3 × Intervals']);
    assert.ok(await rows.last().getByRole('button', { pressed: true }).isVisible());
  }
  await button('Undo').click();
  assert.deepEqual(await order(), ['Warm-up', '3 × Intervals', 'Cool-down']);
  await button('Redo').click();
  assert.deepEqual(await order(), ['Warm-up', 'Cool-down', '3 × Intervals']);
  await page.reload();
  await button('Resume editing').click();
  assert.deepEqual(await order(), ['Warm-up', 'Cool-down', '3 × Intervals']);
  await rows.last().getByRole('button').press('Enter');
  await button('Move up').press('Enter');
  assert.deepEqual(await order(), ['Warm-up', '3 × Intervals', 'Cool-down']);
  const focused = () => list.getByRole('button', { pressed: true })
    .evaluate((el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none');
  assert.ok(await focused());
  await button('Move down').press('Space');
  assert.ok(await focused());
  assert.deepEqual(await order(), ['Warm-up', 'Cool-down', '3 × Intervals']);
  assert.equal(await cue.inputValue(), 'Push');

  for (let n = 0; n < 10; n++) await button('+ Ramp').click();
  await list.scrollIntoViewIfNeeded();
  await grab(12);
  const { x, y, height } = await list.boundingBox();
  await page.mouse.move(x + 24, y + 3);
  await s.tick(1200);
  await checkLine(0, false);
  await page.mouse.up();
  assert.equal((await order())[0], 'Ramp');
  await grab(1);
  await page.mouse.move(x + 24, y + height - 3);
  await s.tick(1200);
  await checkLine(12, true);
  await page.mouse.up();
  assert.equal((await order()).at(-1), 'Warm-up');
  if (theme === 'dark') {
    // At the end of the list, scrolling the page can move the list out from under the pointer.
    await list.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await grab(11);
    await point(12, .75);
    await checkLine(12, true);
    await page.mouse.wheel(0, 300);
    await line.waitFor({ state: 'hidden', timeout: 1500 });
    await page.mouse.up();
    assert.equal((await order()).at(-1), 'Warm-up');
  }
  assert.deepEqual(errors, []);
  await context.close();
  console.log('Reorder', theme, 'ok');
}

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/builder-reorder.mjs').chromium.launch();
try {
  for (const theme of ['light', 'dark']) await checkReorder(browser, server.base, theme);
} finally {
  await browser.close();
  server.close();
}
