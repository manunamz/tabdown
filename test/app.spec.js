import { test, expect } from '@playwright/test';

const isPhone = (page) => page.viewportSize().width < 960;

async function showPreview(page) {
  if (isPhone(page)) await page.click('[data-pane=preview]');
  await expect(page.locator('.score svg').first()).toBeVisible({ timeout: 20_000 });
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test('renders the sample as tab and staff with its chord sheet, without errors', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await showPreview(page);
  await expect(page.locator('.sheet .label')).toHaveText('Verse');
  await expect(page.locator('.sheet .chord').first()).toHaveText('Am');
  await expect(page.locator('#warnings li')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('switches between tab, staff and both', async ({ page }) => {
  await showPreview(page);
  for (const view of ['tab', 'score', 'both']) {
    await page.click(`[data-view=${view}]`);
    await expect(page.locator(`[data-view=${view}]`)).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.score svg').first()).toBeVisible({ timeout: 20_000 });
  }
});

test('every sample renders', async ({ page }) => {
  for (const id of ['counts', 'stems', 'seconds', 'untimed', 'letters']) {
    if (isPhone(page)) await page.click('[data-pane=edit]');
    await page.selectOption('#sample', id);
    await showPreview(page);
  }
});

test('draws lyrics under the notes in every view', async ({ page }) => {
  await page.selectOption('#sample', 'demo-lyrics');
  await showPreview(page);
  for (const view of ['tab', 'score', 'both']) {
    await page.click(`[data-view=${view}]`);
    await expect(page.locator('.score svg text', { hasText: 'porch' }).first()).toBeAttached({ timeout: 20_000 });
  }
  await expect(page.locator('#warnings li')).toHaveCount(0);
});

test('rewrites the rhythm row and undoes it', async ({ page }) => {
  const before = await page.inputValue('#editor');
  await page.click('[data-rewrite=stems]');
  await expect(page.locator('#editor')).toHaveValue(/\|_+\|/);
  await expect(page.locator('#sample')).toHaveValue('custom');
  await page.click('#toast button');
  await expect(page.locator('#editor')).toHaveValue(before);
});

test('remembers text and settings across a reload', async ({ page }) => {
  await page.selectOption('#sample', 'counts');
  await page.click('[data-view=tab]');
  await page.reload();
  await expect(page.locator('#sample')).toHaveValue('counts');
  await expect(page.locator('[data-view=tab]')).toHaveAttribute('aria-checked', 'true');
});

test('plays on tap and mutes with the button', async ({ page }) => {
  await showPreview(page);
  await page.click('.score .play');
  await expect(page.locator('.score .play')).toHaveText(/Pause/, { timeout: 30_000 });
  // the cursor follows playback
  await expect(page.locator('.score .at-cursor-beat').first()).toBeVisible();
  await expect(page.locator('.score .at-highlight').first()).toBeAttached();
  await page.click('#mute');
  await expect(page.locator('#mute')).toHaveAttribute('aria-pressed', 'true');
  await page.click('.score .play');
  await expect(page.locator('.score .play')).toHaveText(/Play/);
});

test('saves the tab as ABC', async ({ page }) => {
  await page.selectOption('#sample', 'demo-lyrics');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-abc')]);
  expect(download.suggestedFilename()).toBe('porch-light-chorus-melody.abc');
  const abc = await (await download.createReadStream()).toArray().then(c => Buffer.concat(c).toString());
  expect(abc).toMatch(/^X:1\nT:Porch Light \(chorus melody\)/);
  expect(abc).toMatch(/^w:Leave the porch light on,/m);
});

test('tidies loose typing when leaving the editor, with undo', async ({ page }) => {
  const loose = ['Tuning: E A D G B E', '', '   |   |_| |   |', 'e|-------------0----|', 'B|-----1---1--------|', 'G|-------2----------|', 'D|------------------|', 'A|-0----------------|', 'E|------------------|', '   To-ge-ther we\'re home.', ''].join('\n');
  await page.fill('#editor', loose);
  if (isPhone(page)) await page.click('[data-pane=preview]');
  else await page.locator('#editor').blur();
  await expect(page.locator('#editor')).toHaveValue(/\n   To-ge-ther we're home\.\n?$/);
  await expect(page.locator('#editor')).toHaveValue(/4\/4/);
  if (isPhone(page)) await page.click('[data-pane=edit]');
  await page.click('#toast button');
  await expect(page.locator('#editor')).toHaveValue(loose);
});
