// Run with npx -y -p playwright node scripts/shots/builder-chart.mjs.
import assert from 'node:assert/strict';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';

async function checkChart(browser, base, theme, language, viewport) {
  const { page, context, errors } = await newShotPage(browser, { base, theme, fixture: loadFixture(), viewport,
    tweakRider: (p) => Object.assign(p.settings, { mode: 'workouts', language, ftp: 200 }),
  });
  page.setDefaultTimeout(4000);
  const s = helpers(page, base, theme);
  await s.open('#/builder');
  await s.click('[data-act=blank]');
  await s.click('[data-type=steady]');
  const metrics = page.locator('.b-metrics');
  const chart = page.locator('.b-chart');
  const details = page.locator('.b-overview summary');
  const extra = page.locator('.b-extra');
  const bottom = async (item) => { const { y, height } = await item.boundingBox(); return y + height; };
  assert.ok(await bottom(metrics) <= (await chart.boundingBox()).y);
  assert.ok(await bottom(chart) <= (await details.boundingBox()).y, 'Details follows the chart');
  assert.equal(await details.innerText(), language === 'fr' ? 'Détails' : 'Details');
  assert.equal(await extra.isVisible(), false);
  await details.press('Enter');
  assert.match(await metrics.innerText(), /5:00.*TSS.*0\.75.*IF.*150.*W/s);
  assert.match(await extra.innerText(), /150 W.*150 W.*45 kJ/s);
  assert.match(await extra.locator('.zones-legend').innerText(), /Z2.*5:00/s);
  await details.press('Space');
  assert.equal(await extra.isVisible(), false);

  const field = (name) => page.locator(`[data-field="${name}"]`);
  const bars = chart.locator('.seg');
  const original = chart.locator('.b-original');
  const tip = chart.getByRole('tooltip');
  const shape = (item) => item.evaluate((el) => el.getBoundingClientRect().toJSON());
  async function grab(index, fraction = .25) {
    const bar = bars.nth(index);
    await chart.scrollIntoViewIfNeeded();
    const box = await shape(bar.locator(':scope > path'));
    const x = box.x + box.width * fraction, y = box.y + box.height * .8;
    await page.mouse.move(x, y);
    await page.mouse.down();
    return { box, move: (dx, dy) => page.mouse.move(x + dx, y - dy) };
  }
  async function checkClean() {
    assert.equal(await tip.count(), 0);
    assert.equal(await original.count(), 0);
  }
  const steady = await grab(0);
  await steady.move(0, steady.box.height * .13);
  assert.equal(await field('p0').inputValue(), '85');
  assert.ok(await tip.isVisible());
  const [before, now] = { en: ['Original', 'Current'], de: ['Ursprünglich', 'Aktuell'], fr: ['Initial', 'Actuel'] }[language];
  assert.match(await tip.innerText(), new RegExp(before + '.*5:00.*75\\s*%.*150 W.*' + now + '.*5:00.*85\\s*%.*170 W', 's'));
  assert.deepEqual(await shape(original), steady.box);
  const opacity = await original.evaluate((el) => Number(getComputedStyle(el).fillOpacity));
  assert.ok(opacity > 0 && opacity < 1);
  await steady.move(0, steady.box.height * 20 / 75);
  assert.deepEqual(await shape(original), steady.box);
  assert.ok((await shape(bars.first())).height > steady.box.height);
  await page.mouse.up();
  await checkClean();
  assert.equal(await field('p0').inputValue(), '95');
  await page.keyboard.press('Control+z');
  assert.equal(await field('p0').inputValue(), '75');
  for (const cancel of ['Escape', 'pointercancel', 'lostpointercapture']) {
    const pending = await grab(0);
    await pending.move(0, pending.box.height / 5);
    assert.equal(await field('p0').inputValue(), '90');
    if (cancel === 'Escape') await page.keyboard.press(cancel);
    else await chart.dispatchEvent(cancel, { pointerId: 1 });
    await checkClean();
    assert.equal(await field('p0').inputValue(), '75');
    await page.mouse.up();
    assert.deepEqual(await shape(bars.first()), steady.box);
  }
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await field('p0').inputValue(), '95');

  await s.click('[data-type=ramp]');
  const [start, end] = { en: ['Start', 'End'], de: ['Start', 'Ende'], fr: ['Début', 'Fin'] }[language];
  const left = await grab(1);
  await left.move(0, -left.box.height * .15);
  assert.match(await tip.innerText(), new RegExp(start + '.*75\\s*%.*150 W.*60\\s*%.*120 W', 's'));
  await page.mouse.up();
  assert.equal(await field('p0').inputValue(), '60');
  assert.equal(await field('p1').inputValue(), '100');
  const right = await grab(1, .75);
  await page.keyboard.down('Shift');
  await right.move(0, right.box.height * .08);
  assert.ok((await shape(tip)).left >= (await shape(bars.first())).left, 'tooltip leaves watt labels clear');
  assert.match(await tip.innerText(), new RegExp(end + '.*100\\s*%.*200 W.*108\\s*%.*216 W', 's'));
  assert.deepEqual(await shape(original), right.box);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  assert.equal(await field('p0').inputValue(), '60');
  assert.equal(await field('p1').inputValue(), '108');
  await field('p1').fill('107');
  await field('p1').press('Tab');
  assert.equal(await field('p1').inputValue(), '107');

  await s.click('[data-type=freeride]');
  await field('sec').fill('13');
  const free = await grab(2);
  await free.move(0, 20);
  await page.mouse.up();
  assert.equal(await field('sec').inputValue(), '13');
  assert.equal(await field('p0').count(), 0);
  const shorter = await grab(2);
  await page.keyboard.down('Shift');
  await shorter.move(-shorter.box.width * 9 / 313, 0);
  assert.match(await tip.innerText(), /5:13.*5:03/s);
  assert.doesNotMatch(await tip.innerText(), /FTP| W|%/);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  assert.equal(await field('sec').inputValue(), '3');
  assert.equal(await field('p0').count(), 0);

  await s.click('[data-type=intervals]');
  const effort = await grab(5);
  await effort.move(effort.box.width * .19, 0);
  assert.match(await tip.innerText(), /3:00.*115\s*%.*230 W.*3:30/s);
  assert.deepEqual(await shape(original), effort.box);
  for (const index of [3, 5, 7]) assert.ok((await shape(bars.nth(index))).width > effort.box.width);
  await page.mouse.up();
  await checkClean();
  assert.equal(await field('sec').inputValue(), '30');
  await page.keyboard.press('Control+z');
  assert.equal(await field('sec').inputValue(), '0');
  await page.keyboard.press('Control+y');
  assert.equal(await field('sec').inputValue(), '30');
  const canceled = await grab(0);
  await canceled.move(0, 20);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await field('repeat').inputValue(), '3');

  await page.reload();
  await s.click('[data-act=resume]');
  assert.equal(await field('p0').inputValue(), '95');
  await bars.nth(5).click();
  assert.equal(await field('sec').inputValue(), '30');
  // Repeated edits must stay within the 48-hour limit for the full workout.
  await field('min').fill('950');
  const long = await grab(5);
  await long.move(long.box.width / 2, 0);
  assert.ok(await tip.isVisible());
  assert.match(await metrics.innerText(), /48:00:00/);
  await page.mouse.up();
  await checkClean();
  await page.reload();
  await s.click('[data-act=resume]');
  assert.match(await metrics.innerText(), /48:00:00/);
  assert.deepEqual(errors, []);
  await context.close();
  console.log('Chart', theme, language, viewport, 'ok');
}

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/builder-chart.mjs').chromium.launch();
try {
  for (const theme of ['light', 'dark']) {
    await checkChart(browser, server.base, theme, 'en', [1400, 900]);
    await checkChart(browser, server.base, theme, 'de', [900, 640]);
    await checkChart(browser, server.base, theme, 'fr', [1920, 1080]);
  }
} finally {
  await browser.close();
  server.close();
}
