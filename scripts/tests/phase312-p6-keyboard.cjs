#!/usr/bin/env node
/** P6 deployed-bundle regression. No injected app state or synthetic key events.
 * Run after the user builds/restarts dev, with AIONUI_DEV_PASSWORD set.
 * Optional P6_FOLDER_ID selects an existing test folder. Rename is restored.
 * Follow with dist/phase312-p3-touch.cjs --move and dist/p5-verify.cjs.
 */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '/mnt/Attached2/aionui-workspace/browser-subagent/node_modules/playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const OUT = process.env.P6_OUT || `/home/aionui/browser-subagent-artifacts/p6-keyboard-${Date.now()}`;
const BASE = 'http://127.0.0.1:25809'; // Intentionally no prod/URL override.

(async () => {
  assert(process.env.AIONUI_DEV_PASSWORD, 'Set AIONUI_DEV_PASSWORD');
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();
  const failures = [];
  page.on('pageerror', e => failures.push(String(e)));
  page.on('response', r => {
    const pathname = new URL(r.url()).pathname;
    if (r.status() >= 400 && !((pathname === '/api/auth/user' && r.status() === 401) ||
      (pathname === '/api/auth/refresh' && r.status() === 415))) failures.push(`${r.status()} ${pathname}`);
  });
  page.on('console', m => {
    if (m.type() === 'error' && !m.text().includes('Failed to load resource')) failures.push(m.text());
  });
  const focused = async locator => {
    await page.waitForFunction(el => el === document.activeElement, await locator.elementHandle());
  };
  const expanded = async (el, value) => {
    await page.waitForFunction(({ el, value }) => el.getAttribute('aria-expanded') === value,
      { el: await el.elementHandle(), value: String(value) });
  };
  const open = async trigger => {
    await trigger.press('Enter');
    await expanded(trigger, true);
    const id = await trigger.getAttribute('aria-controls');
    assert(id, 'trigger owns this popup');
    const popup = page.locator(`[id="${id}"]`);
    await popup.waitFor();
    await focused(popup.getByRole('menuitem').first());
    return popup;
  };
  let row, trigger, originalName, originalExpanded, renamed = false;
  try {
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    if (await page.getByPlaceholder('Enter your username').isVisible()) {
      await page.getByPlaceholder('Enter your username').fill(process.env.AIONUI_DEV_USERNAME || 'admin');
      await page.getByPlaceholder('Enter your password').fill(process.env.AIONUI_DEV_PASSWORD);
      await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    }
    row = process.env.P6_FOLDER_ID
      ? page.getByTestId(`conversation-folder-row-${process.env.P6_FOLDER_ID}`)
      : page.locator('[data-testid^="conversation-folder-row-"]').first();
    await row.waitFor();
    originalName = await row.getAttribute('aria-label');
    originalExpanded = await row.getAttribute('aria-expanded');
    assert(['true', 'false'].includes(originalExpanded), 'folder toggle has aria-expanded');
    trigger = row.locator('[aria-haspopup="menu"]');
    await row.click();
    await expanded(row, originalExpanded !== 'true');
    await row.press('Enter');
    await expanded(row, originalExpanded === 'true');
    await page.mouse.move(1800, 900); // Reveal must NOT depend on hover.
    await row.focus();
    await page.keyboard.press('Tab');
    await focused(trigger);
    assert.notEqual(await trigger.evaluate(el => getComputedStyle(el).outlineStyle), 'none', 'visible keyboard focus ring');
    let popup = await open(trigger);
    await page.screenshot({ path: path.join(OUT, '01-folder-open.png') });
    const items = popup.getByRole('menuitem');
    await page.keyboard.press('ArrowDown'); await focused(items.nth(1));
    await page.keyboard.press('ArrowUp'); await focused(items.first());
    await page.keyboard.press('Escape'); await expanded(trigger, false); await focused(trigger);
    popup = await open(trigger);
    await page.keyboard.press('Enter'); // Rename folder, first menu item.
    const input = page.locator('.arco-modal:visible input').first();
    await input.waitFor(); await focused(input);
    await expanded(row, originalExpanded === 'true'); // P1: no accidental toggle.
    await page.screenshot({ path: path.join(OUT, '02-rename-input.png') });
    await page.keyboard.press('Escape');
    await input.waitFor({ state: 'hidden' }); await focused(trigger); await expanded(trigger, false);
    await open(trigger); await page.keyboard.press('Enter');
    await input.waitFor(); await focused(input);
    const probe = `${originalName} P6 probe`;
    await input.fill(probe); await input.press('Enter'); renamed = true;
    await page.getByText('Folder renamed', { exact: true }).waitFor();
    await input.waitFor({ state: 'hidden' }); await focused(trigger);
    await expanded(row, originalExpanded === 'true');
    // Restore through the very same keyboard path, not an API write.
    await open(trigger); await page.keyboard.press('Enter');
    await input.waitFor(); await input.fill(originalName); await input.press('Enter');
    await input.waitFor({ state: 'hidden' }); renamed = false; await focused(trigger);
    // Delete activation is non-destructive: Enter reaches confirmation, Escape cancels.
    await open(trigger); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    await page.locator('.arco-modal:visible').waitFor();
    await expanded(row, originalExpanded === 'true');
    await page.keyboard.press('Escape'); await page.locator('.arco-modal:visible').waitFor({ state: 'hidden' });
    await focused(trigger);
    // Conversation menu shares focus ownership and traversal.
    const convoTrigger = page.locator('[data-testid^="conversation-row-menu-"]').first();
    const convoRow = convoTrigger.locator('xpath=ancestor::*[contains(concat(" ",normalize-space(@class)," ")," conversation-item ")][1]');
    await convoRow.focus(); await page.keyboard.press('Tab'); await focused(convoTrigger);
    popup = await open(convoTrigger);
    await page.keyboard.press('ArrowDown'); await focused(popup.getByRole('menuitem').nth(1));
    await page.screenshot({ path: path.join(OUT, '03-conversation-open.png') });
    await page.keyboard.press('Escape'); await expanded(convoTrigger, false); await focused(convoTrigger);
    // Mouse click path still opens and focuses the intended popup.
    await row.hover(); await trigger.click(); await expanded(trigger, true);
    await page.keyboard.press('Escape'); await focused(trigger);
    assert.deepEqual(failures, [], 'console/network baseline only');
    fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ passed: true, failures,
      pendingSeparateChecks: ['submenu move auto-expand aria assertion', 'P3 hit boxes --move', 'P5 API/DB', 'MCP keyboard walkthrough'] }, null, 2));
    console.log(`PASS P6 keyboard contract; artifacts: ${OUT}`);
  } catch (error) {
    await page.screenshot({ path: path.join(OUT, 'failure.png') }).catch(() => {});
    fs.writeFileSync(path.join(OUT, 'failure.txt'), `${error.stack}\n${JSON.stringify(failures)}`);
    if (renamed) console.error(`RESTORE REQUIRED: rename the selected folder back to ${originalName}`);
    throw error;
  } finally {
    if (row && originalExpanded !== null && !renamed) {
      await page.keyboard.press('Escape').catch(() => {});
      if (await row.getAttribute('aria-expanded').catch(() => null) !== originalExpanded) await row.click().catch(() => {});
    }
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
