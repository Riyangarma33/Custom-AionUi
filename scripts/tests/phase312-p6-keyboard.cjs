#!/usr/bin/env node
/** P6 deployed-bundle regression. No injected app state or synthetic key events.
 * Run after the user builds/restarts dev, with AIONUI_DEV_PASSWORD set.
 * Optional P6_FOLDER_ID selects an existing test folder. Rename is restored.
 * Follow with dist/phase312-p3-touch.cjs --move and dist/p5-verify.cjs.
 */
const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE || '/mnt/Attached2/aionui-workspace/browser-subagent/node_modules/playwright'
);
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
  const baselineConsole = [];
  let authenticated = false;
  page.on('pageerror', (e) => failures.push(String(e)));
  page.on('response', (r) => {
    const pathname = new URL(r.url()).pathname;
    if (
      r.status() >= 400 &&
      !(
        (pathname === '/api/auth/user' && r.status() === 401) ||
        (pathname === '/api/auth/refresh' && r.status() === 401)
      )
    )
      failures.push(`${r.status()} ${pathname}`);
  });
  page.on('console', (m) => {
    if (m.type() !== 'error' || m.text().includes('Failed to load resource')) return;
    // Previously recorded login-redirect bootstrap abort, not a menu failure.
    // Retain it in the report; never allowlist it after authentication.
    if (
      !authenticated &&
      m.text() === '[cron] Failed to repair cron job timezones during app bootstrap: TypeError: Failed to fetch'
    ) {
      baselineConsole.push(m.text());
    } else failures.push(m.text());
  });
  const focused = async (locator) => {
    await page.waitForFunction((el) => el === document.activeElement, await locator.elementHandle());
  };
  const expanded = async (el, value) => {
    await page.waitForFunction(({ el, value }) => el.getAttribute('aria-expanded') === value, {
      el: await el.elementHandle(),
      value: String(value),
    });
  };
  const open = async (trigger) => {
    await trigger.press('Enter');
    await expanded(trigger, true);
    const id = await trigger.getAttribute('aria-controls');
    assert(id, 'trigger owns this popup');
    const popup = page.locator(`[id="${id}"]`);
    await popup.waitFor();
    await focused(popup.getByRole('menuitem').first());
    return popup;
  };
  let projectHeader, originalProjectExpanded;
  let row,
    trigger,
    originalName,
    originalExpanded,
    renamed = false;
  let moveSubjectId,
    originalGroupId,
    needsMoveRestore = false;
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
    authenticated = true;
    originalName = await row.getAttribute('aria-label');
    originalExpanded = await row.getAttribute('aria-expanded');
    assert(['true', 'false'].includes(originalExpanded), 'folder toggle has aria-expanded');
    // P6b: select the project containing the existing folder fixture. No new
    // folders/chats are saved, and both collapse states are restored in finally.
    projectHeader = row
      .locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " workspace-collapse ")][1]')
      .locator('.workspace-header');
    // Anchor by the header's label before collapsing: the descendant folder
    // fixture unmounts while collapsed and cannot remain the locator anchor.
    const projectName = await projectHeader.getAttribute('aria-label');
    assert(projectName, 'project header exposes its workspace name');
    projectHeader = page.locator('.workspace-header').and(page.getByRole('button', { name: projectName, exact: true }));
    originalProjectExpanded = await projectHeader.getAttribute('aria-expanded');
    assert.equal(originalProjectExpanded, 'true', 'fixture project is expanded');
    const projectPlus = projectHeader.getByRole('button', { name: 'New chat in this project', exact: true });
    const projectTrigger = projectHeader.locator('[aria-label="Project actions"]');
    await projectHeader.click();
    await expanded(projectHeader, false);
    await projectHeader.press('Enter');
    await expanded(projectHeader, true);
    await projectHeader.press('Space');
    await expanded(projectHeader, false);
    await projectHeader.press('Space');
    await expanded(projectHeader, true);
    await page.mouse.move(1800, 900);
    // Shift+Tab from + reaches the header; the forward chain is header → + → ⋮.
    await projectHeader.focus();
    await page.keyboard.press('Tab');
    await focused(projectPlus);
    await page.keyboard.press('Shift+Tab');
    await focused(projectHeader);
    assert.notEqual(
      await projectHeader.evaluate((el) => getComputedStyle(el).outlineStyle),
      'none',
      'header focus ring'
    );
    for (const chip of [projectPlus, projectTrigger]) {
      assert.equal(
        await chip.evaluate((el) => getComputedStyle(el).display),
        'flex',
        'focus-within reveals project chip without hover'
      );
    }
    await page.screenshot({ path: path.join(OUT, '05-project-focus-reveal.png') });
    await page.keyboard.press('Tab');
    await focused(projectPlus);
    await page.keyboard.press('Tab');
    await focused(projectTrigger);
    let projectPopup = await open(projectTrigger);
    await focused(projectPopup.getByRole('menuitem', { name: 'New folder', exact: true }));
    await page.keyboard.press('ArrowDown');
    await focused(projectPopup.getByRole('menuitem', { name: 'Archive project', exact: true }));
    await page.keyboard.press('Escape');
    await expanded(projectTrigger, false);
    await focused(projectTrigger);
    await expanded(projectHeader, true);
    // Tab closes via the same shared hook (do not trap document traversal).
    await open(projectTrigger);
    await page.keyboard.press('Tab');
    await expanded(projectTrigger, false);
    await expanded(projectHeader, true);
    await projectHeader.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await focused(projectTrigger);
    projectPopup = await open(projectTrigger);
    await page.keyboard.press('Enter');
    let createDialog = page.getByRole('dialog').filter({ hasText: 'New folder' });
    await createDialog.waitFor();
    await focused(createDialog.locator('input').first());
    await expanded(projectHeader, true);
    await page.keyboard.press('Escape');
    await createDialog.waitFor({ state: 'hidden' });
    await focused(projectTrigger);
    await expanded(projectHeader, true);
    // Mouse parity and the portal-bubbled click guard (no redundant item halt).
    await projectHeader.hover();
    await projectTrigger.click();
    await expanded(projectTrigger, true);
    projectPopup = page.locator(`[id="${await projectTrigger.getAttribute('aria-controls')}"]`);
    await projectPopup.getByRole('menuitem', { name: 'New folder', exact: true }).click();
    createDialog = page.getByRole('dialog').filter({ hasText: 'New folder' });
    await createDialog.waitFor();
    await focused(createDialog.locator('input').first());
    await expanded(projectHeader, true);
    await createDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await createDialog.waitFor({ state: 'hidden' });
    await focused(projectTrigger);
    await expanded(projectHeader, true);
    await page.screenshot({ path: path.join(OUT, '06-project-menu-return.png') });
    trigger = row.locator('[aria-haspopup="menu"]');
    await row.click();
    await expanded(row, originalExpanded !== 'true');
    await row.press('Enter');
    await expanded(row, originalExpanded === 'true');
    await page.mouse.move(1800, 900); // Reveal must NOT depend on hover.
    const folderPlus = row.getByRole('button', { name: 'New chat in this folder', exact: true });
    await row.focus();
    await page.keyboard.press('Tab');
    await focused(folderPlus);
    assert.equal(
      await folderPlus.evaluate((el) => getComputedStyle(el).display),
      'flex',
      'folder + reveals without hover'
    );
    await page.keyboard.press('Enter');
    await page.waitForURL('**/guid');
    const folderNav = await page.evaluate(() => window.history.state.usr);
    assert.equal(folderNav.group_id, (await row.getAttribute('data-testid')).replace('conversation-folder-row-', ''));
    assert(folderNav.workspace, 'folder + carries the project workspace');
    // Navigate only: do not create a persisted chat in this keyboard harness.
    await page.goBack();
    await row.waitFor();
    await row.focus();
    await page.keyboard.press('Tab');
    await focused(folderPlus);
    await page.keyboard.press('Tab');
    await focused(trigger);
    assert.notEqual(
      await trigger.evaluate((el) => getComputedStyle(el).outlineStyle),
      'none',
      'visible keyboard focus ring'
    );
    let popup = await open(trigger);
    await page.screenshot({ path: path.join(OUT, '01-folder-open.png') });
    const items = popup.getByRole('menuitem');
    await page.keyboard.press('ArrowDown');
    await focused(items.nth(1));
    await page.keyboard.press('ArrowUp');
    await focused(items.first());
    await page.keyboard.press('Escape');
    await expanded(trigger, false);
    await focused(trigger);
    popup = await open(trigger);
    await page.keyboard.press('Enter'); // Rename folder, first menu item.
    const input = page.locator('.arco-modal:visible input').first();
    await input.waitFor();
    await focused(input);
    await expanded(row, originalExpanded === 'true'); // P1: no accidental toggle.
    await page.screenshot({ path: path.join(OUT, '02-rename-input.png') });
    await page.keyboard.press('Escape');
    await input.waitFor({ state: 'hidden' });
    await focused(trigger);
    await expanded(trigger, false);
    await open(trigger);
    await page.keyboard.press('Enter');
    await input.waitFor();
    await focused(input);
    const probe = `${originalName} P6 probe`;
    await input.fill(probe);
    await input.press('Enter');
    renamed = true;
    await page.getByText('Folder renamed', { exact: true }).waitFor();
    await input.waitFor({ state: 'hidden' });
    await focused(trigger);
    await expanded(row, originalExpanded === 'true');
    // Restore through the very same keyboard path, not an API write.
    await open(trigger);
    await page.keyboard.press('Enter');
    await input.waitFor();
    await input.fill(originalName);
    await input.press('Enter');
    await input.waitFor({ state: 'hidden' });
    renamed = false;
    await focused(trigger);
    // Delete activation is non-destructive: Enter reaches confirmation, Escape cancels.
    await open(trigger);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.locator('.arco-modal:visible').waitFor();
    await expanded(row, originalExpanded === 'true');
    await page.keyboard.press('Escape');
    await page.locator('.arco-modal:visible').waitFor({ state: 'hidden' });
    await focused(trigger);
    // Conversation menu shares focus ownership and traversal.
    const convoTrigger = page.locator('[data-testid^="conversation-row-menu-"]').first();
    const convoRow = convoTrigger.locator(
      'xpath=ancestor::*[contains(concat(" ",normalize-space(@class)," ")," conversation-item ")][1]'
    );
    await page.mouse.move(1800, 900);
    await convoRow.focus();
    // Both the absolute wrapper AND its chip must reveal on focus-within.
    // A pointer-only, opacity-zero drag handle must not intercept this Tab.
    await page.keyboard.press('Tab');
    await focused(convoTrigger);
    popup = await open(convoTrigger);
    await page.keyboard.press('ArrowDown');
    await focused(popup.getByRole('menuitem').nth(1));
    await page.screenshot({ path: path.join(OUT, '03-conversation-open.png') });
    await page.keyboard.press('Escape');
    await expanded(convoTrigger, false);
    await focused(convoTrigger);
    // Move a real member out, collapse its folder, and keyboard-move it back.
    // Use the folder's own member, not whichever project happens to sort first.
    if ((await row.getAttribute('aria-expanded')) !== 'true') await row.press('Enter');
    const member = row.locator('xpath=..').locator('[data-testid^="conversation-row-menu-"]').first();
    assert(await member.count(), 'P6 test folder needs at least one member');
    moveSubjectId = (await member.getAttribute('data-testid')).replace('conversation-row-menu-', '');
    originalGroupId = (await row.getAttribute('data-testid')).replace('conversation-folder-row-', '');
    const snapshot = async () => {
      const response = await page.request.get(`${BASE}/api/conversations?limit=10000`);
      assert(response.ok());
      const json = await response.json();
      const item = json.data.items.find((item) => item.id === moveSubjectId);
      assert(item, 'move subject exists');
      return item;
    };
    const beforeMove = await snapshot();
    assert.equal(beforeMove.extra.group_id, originalGroupId);
    const keyboardMove = async (label) => {
      const chip = page.getByTestId(`conversation-row-menu-${moveSubjectId}`);
      const memberRow = page.locator(`[id="c-${moveSubjectId}"]`);
      await page.mouse.move(1800, 900);
      await memberRow.focus();
      await page.keyboard.press('Tab');
      await focused(chip);
      const menu = await open(chip);
      // Arco SubMenu's focusable header is not role=menuitem.
      const submenu = menu.locator('[aria-haspopup="true"]').filter({ hasText: 'Move to folder' });
      // Reach the submenu using arrows, not programmatic focus (its Arco
      // header has aria-haspopup but no menuitem role).
      for (let i = 0; i < 20 && !(await submenu.evaluate((el) => el === document.activeElement)); i++) {
        await page.keyboard.press('ArrowDown');
      }
      await focused(submenu);
      await page.keyboard.press('ArrowRight');
      const submenuId = await submenu.getAttribute('aria-controls');
      const flyout = page.locator(`[id="${submenuId}"]`);
      const target = flyout.getByRole('menuitem', { name: label, exact: true });
      await target.waitFor();
      await focused(flyout.locator('[role="menuitem"]:not(.arco-dropdown-menu-disabled)').first());
      for (let i = 0; i < 20 && !(await target.evaluate((el) => el === document.activeElement)); i++) {
        await page.keyboard.press('ArrowDown');
      }
      await focused(target);
      await page.keyboard.press('Enter');
    };
    needsMoveRestore = true;
    await keyboardMove('Project root');
    await page.getByText('Moved to project root', { exact: true }).waitFor();
    await page.waitForFunction((id) => document.querySelector(`[id="c-${id}"]`), moveSubjectId);
    await row.press('Enter');
    await expanded(row, false);
    await keyboardMove(originalName);
    await page.getByText('Moved to folder', { exact: true }).waitFor();
    await expanded(row, true);
    const restored = await snapshot();
    assert.equal(restored.extra.group_id, originalGroupId);
    assert.equal(restored.modified_at, beforeMove.modified_at, 'P5: organisation must not bump activity');
    needsMoveRestore = false;
    await page.screenshot({ path: path.join(OUT, '04-move-auto-expanded.png') });
    // Re-collapsing stays respected: no unconditional reveal on normal refetch.
    await row.press('Enter');
    await expanded(row, false);
    await page.waitForTimeout(1000);
    await expanded(row, false);
    // Mouse click path still opens and focuses the intended popup.
    await row.hover();
    await trigger.click();
    await expanded(trigger, true);
    await page.keyboard.press('Escape');
    await focused(trigger);
    // P7 mobile sheet: current destination is checked/inert; Escape and
    // backdrop dismiss, and New folder replaces (not stacks on) the sheet.
    await page.setViewportSize({ width: 390, height: 844 });
    const drawerToggle = page
      .locator('.app-titlebar__button')
      .filter({ has: page.locator('svg') })
      .first();
    if (!(await row.isVisible())) await drawerToggle.click();
    await row.waitFor({ state: 'visible' });
    if ((await row.getAttribute('aria-expanded')) !== 'true') await row.press('Enter');
    const mobileChip = page.getByTestId(`conversation-row-menu-${moveSubjectId}`);
    const openMoveSheet = async () => {
      await mobileChip.click();
      await page.getByRole('menuitem', { name: 'Move to folder', exact: true }).click();
      await page.getByTestId('mobile-action-sheet-new-folder').waitFor();
    };
    await openMoveSheet();
    const currentEntry = page.getByTestId(`mobile-action-sheet-${originalGroupId}`);
    assert.equal(await currentEntry.getAttribute('aria-disabled'), 'true');
    assert.equal(await currentEntry.locator('.i-icon-check').count(), 1, 'current folder has trailing check');
    // aria-disabled correctly blocks Playwright's normal click. Wait for the
    // 260ms slide-in, then send real pointer input to prove the no-op guard.
    await page.waitForTimeout(350);
    const currentBox = await currentEntry.boundingBox();
    assert(currentBox && currentBox.y >= 0, 'current entry is on-screen');
    await page.mouse.click(currentBox.x + currentBox.width / 2, currentBox.y + currentBox.height / 2);
    await page.getByTestId('mobile-action-sheet-new-folder').waitFor();
    await page.keyboard.press('Escape');
    await page.getByTestId('mobile-action-sheet-new-folder').waitFor({ state: 'hidden' });
    await openMoveSheet();
    // Above the sheet, inside its full-screen backdrop (drawer stays open).
    await page.mouse.click(380, 80);
    await page.getByTestId('mobile-action-sheet-new-folder').waitFor({ state: 'hidden' });
    await openMoveSheet();
    await page.getByTestId('mobile-action-sheet-new-folder').click();
    createDialog = page.getByRole('dialog').filter({ hasText: 'New folder' });
    await createDialog.waitFor();
    assert.equal(
      await page.getByTestId('mobile-action-sheet-new-folder').count(),
      0,
      'move sheet unmounted before modal'
    );
    await createDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await createDialog.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 1920, height: 1080 });
    assert.deepEqual(failures, [], 'console/network baseline only');
    fs.writeFileSync(
      path.join(OUT, 'result.json'),
      JSON.stringify(
        {
          passed: true,
          failures,
          baselineConsole,
          pendingSeparateChecks: [
            'P3 hit boxes --move',
            'P5 API/DB + reverse folder-to-project-header pointer drop',
            'MCP keyboard walkthrough + focused-header/dropActive screenshot',
            'Project + click/Enter route parity',
          ],
        },
        null,
        2
      )
    );
    console.log(`PASS P6/P6b keyboard contract; artifacts: ${OUT}`);
  } catch (error) {
    await page.screenshot({ path: path.join(OUT, 'failure.png') }).catch(() => {});
    fs.writeFileSync(path.join(OUT, 'failure.txt'), `${error.stack}\n${JSON.stringify(failures)}`);
    if (renamed) console.error(`RESTORE REQUIRED: rename the selected folder back to ${originalName}`);
    throw error;
  } finally {
    if (needsMoveRestore && moveSubjectId && originalGroupId) {
      // Failure-only cleanup; normal restoration above exercises real keys.
      const response = await page.request
        .patch(`${BASE}/api/conversations/${moveSubjectId}`, {
          data: { extra: { group_id: originalGroupId }, merge_extra: true, touch: false },
        })
        .catch(() => null);
      if (!response?.ok()) console.error(`RESTORE REQUIRED: move ${moveSubjectId} back to ${originalGroupId}`);
    }
    if (row && originalExpanded != null && !renamed) {
      await page.keyboard.press('Escape').catch(() => {});
      if ((await row.getAttribute('aria-expanded').catch(() => null)) !== originalExpanded)
        await row.click().catch(() => {});
    }
    if (projectHeader && originalProjectExpanded != null) {
      await page.keyboard.press('Escape').catch(() => {});
      if ((await projectHeader.getAttribute('aria-expanded').catch(() => null)) !== originalProjectExpanded) {
        await projectHeader.click().catch(() => {});
      }
    }
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
