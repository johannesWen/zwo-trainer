// Exercise the Workouts sidebar with the same scan results a rider sees after saving.
import assert from 'node:assert/strict';
import { loadPlaywright, loadFixture, helpers, newShotPage, startServer } from './lib.mjs';

async function checkMixed(browser, base) {
  const fixture = loadFixture();
  const id = 'My Workouts';
  const workouts = Array.from({ length: 82 }, (_, i) => ({
    ...fixture.library.plans[0].workouts[0], file: id + '/' + i + '.zwo', built: i > 0,
    title: i ? 'Tempo ' + (82 - i) : 'Tempo import', duration: i * 60 + 60, zone: i === 1 ? 2 : 3,
  }));
  fixture.library.plans.push({ id, name: id, count: workouts.length, kind: 'collection', workouts });
  fixture.library.plans.push({ id: '@custom', name: '@custom', count: 1, kind: 'collection',
    workouts: [{ ...workouts[0], file: '@custom/Other.zwo', title: 'Physical folder ride' }] });
  const { page, context, errors } = await newShotPage(browser, { base, theme: 'dark', fixture,
    tweakRider: (p) => {
      p.settings.mode = 'workouts';
      p.history[0].file = workouts[1].file;
    },
  });
  page.setDefaultTimeout(5000);
  const s = helpers(page, base, 'dark');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const title = (text) => page.getByText(text, { exact: true });
  await s.open();
  assert.ok(await button('All workouts 128').isVisible());
  await button('@custom 1').click();
  assert.ok(await title('Physical folder ride').isVisible());
  await button('My Workouts 82').click();
  assert.ok(await title('Tempo import').isVisible());
  await button('Folder actions').click();
  assert.ok(await button('Use as plan…').isVisible());
  await s.key('Escape');
  await button('My Workouts 81').click();
  assert.equal(await title('Tempo import').count(), 0);
  assert.ok(await title('Tempo 1').isVisible());
  assert.equal(await title('Tempo 81').count(), 0);
  await button('Show more (1 left)').click();
  assert.ok(await title('Tempo 81').isVisible());
  await page.getByRole('searchbox').fill('Tempo 8');
  await page.getByRole('radio', { name: '≤ 30 min' }).click();
  await page.getByRole('combobox').selectOption({ label: 'Shortest' });
  assert.deepEqual(await page.getByText(/^Tempo \d+$/).allTextContents(), ['Tempo 81', 'Tempo 80']);
  await button('Z2').click();
  const group = button('Custom Workouts');
  await group.press('Space');
  assert.equal(await group.getAttribute('aria-expanded'), 'false');
  assert.ok(await button('My Workouts 81').isHidden());
  await button('Favorite').click();
  assert.deepEqual(await page.getByText(/^Tempo \d+$/).allTextContents(), ['Tempo 81']);
  await button('★ Favorites 1').click();
  assert.ok(await title('Tempo 81').isVisible());
  await button('Recently ridden 5').click();
  assert.ok(await title('Tempo 81').isVisible());
  assert.equal(await group.getAttribute('aria-expanded'), 'false');
  await group.press('Enter');
  assert.ok(await button('My Workouts 81').isVisible());
  await button('+ Create workout').click();
  await button('+ Start blank').click();
  await button('+ Steady state').click();
  await button('Save').click();
  await button('My Workouts 82').waitFor();
  assert.ok(await button('My Workouts 83').isVisible());
  assert.ok(await title('New workout').isVisible());
  assert.equal(await title('Tempo import').count(), 0);
  assert.equal(await page.getByRole('searchbox').inputValue(), '');
  assert.deepEqual(errors, []);
  assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
  await context.close();
}

async function checkSaved(browser, base) {
  const { page, context, errors } = await newShotPage(browser, { base, theme: 'light', fixture: loadFixture(),
    tweakRider: (p) => { p.settings.mode = 'workouts'; },
  });
  page.setDefaultTimeout(5000);
  const s = helpers(page, base, 'light');
  const button = (name) => page.getByRole('button', { name, exact: true });
  await s.open();
  assert.equal(await button('Custom Workouts').count(), 0);
  await button('+ Create workout').click();
  await button('+ Start blank').click();
  await button('+ Steady state').click();
  await button('Back').click();
  assert.equal(await button('Custom Workouts').count(), 0);
  await button('+ Create workout').click();
  await button('Resume editing').click();
  await button('Save').click();
  await button('My Workouts 1').waitFor();
  await button('More actions').click();
  await button('Open its folder').click();
  assert.ok(await button('Folder actions').isVisible());
  await button('More actions').click();
  await page.getByRole('button', { name: /^Move workout to/ }).click();
  await page.getByRole('button', { name: /^Move to/ }).click();
  await button('All workouts 45').waitFor();
  assert.equal(await button('Custom Workouts').count(), 0);
  assert.ok(await page.getByRole('heading', { name: 'All workouts' }).isVisible());

  await button('+ Create workout').click();
  await button('Use a template').click();
  await page.getByRole('button', { name: /base-builder-6wk\// }).first().click();
  await button('Edit a copy').click();
  const name = page.getByRole('textbox', { name: 'Name' });
  await name.fill('FTP Test');
  await button('Save').click();
  await button('My Workouts 1').waitFor();
  assert.ok(await button('Base Builder 6wk 18').isVisible());
  await button('Folder actions').click();
  await button('Use as plan…').click();
  await button('Start plan').waitFor();
  await button('Workouts').click();
  await button('Custom Workouts').waitFor();
  assert.equal(await button('My Workouts 1').count(), 2);
  await button('More actions').click();
  await button('Edit a copy').click();
  assert.equal(await name.inputValue(), 'FTP Test (copy)');
  assert.equal(await button('Save a copy').count(), 0);
  await button('Back').click();
  await button('Ride').click();
  await button('Start').waitFor();
  assert.equal(await page.getByText('FTP test', { exact: true }).count(), 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(await page.evaluate(() => window.__shots.unknown), []);
  await context.close();
}

const server = await startServer();
const browser = await loadPlaywright('scripts/shots/builder-library.mjs').chromium.launch();
try {
  await checkMixed(browser, server.base);
  await checkSaved(browser, server.base);
} finally {
  await browser.close();
  server.close();
}
