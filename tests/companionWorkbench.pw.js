// Run with the same Playwright CLI fixture as optimizerLayout.pw.js.
async (page) => {
  const browser = page.context().browser();
  const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, locale: 'zh-CN' });
  const tab = await context.newPage();
  const errors = [];
  const atlases = new Set();
  tab.on('pageerror', e => errors.push(String(e)));
  tab.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith('/sprites/')) atlases.add(path);
  });
  function check(condition, message) { if (!condition) throw new Error(message); }
  try {
    await tab.clock.install({ time: new Date(2026, 5, 12, 14) });
    await tab.goto(new URL('/', page.url()).href);
    const pet = tab.locator('[data-wall-state]');
    const wall = tab.getByRole('button', { name: '扒边伴写' });
    const input = tab.locator('.sena-main-textarea');
    const state = async () => pet.getAttribute('data-wall-state');
    await wall.waitFor();
    await tab.clock.runFor(700);
    check(atlases.size === 1 && atlases.has('/sprites/idle_loop.webp'), 'Initial paint should load only idle_loop');
    await wall.click();
    await tab.clock.runFor(675);
    check(await state() === 'ready', 'Arrival should arm the wall controller');
    await input.focus();
    await tab.keyboard.type('a');
    await tab.clock.runFor(225);
    check(await state() === 'ack', 'A real key should request acknowledgment');
    await tab.keyboard.type('bcd');
    await tab.clock.runFor(225);
    check(await state() === 'rhythm', 'A fresh cluster should enter rhythm');
    await tab.clock.runFor(2500);
    check(await state() === 'listening', 'Two seconds of quiet should request listening');
    await tab.clock.runFor(4000);
    check(await state() === 'resting', 'Six seconds of quiet should request resting');
    await tab.clock.runFor(350);
    check(atlases.has('/sprites/peeking_listen_loop.webp') && atlases.has('/sprites/peeking_rest_loop.webp'), 'Both selected wall strips should be requested');
    await input.evaluate(el => {
      el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, repeat: true }));
      el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ctrlKey: true }));
    });
    await tab.clock.runFor(225);
    check(await state() === 'resting', 'Held keys and shortcuts should leave the pet at rest');
    await input.evaluate(el => {
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      for (let i = 0; i < 12; i++) el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, isComposing: true }));
      el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    await tab.clock.runFor(225);
    check(await state() === 'ack', 'An IME composition should produce just one acknowledgment');

    await tab.getByTitle('设置').click();
    const rehearsal = tab.locator('[data-companion-preview]');
    await rehearsal.getByRole('button', {name: '情境试演'}).click();
    const sceneChoice = rehearsal.getByLabel('情境', {exact: true});
    await sceneChoice.waitFor();
    await tab.clock.runFor(2250);
    check(await state() === 'listening', 'The live pet should be listening before the rehearsal input');
    await sceneChoice.press('ArrowDown');
    await tab.clock.runFor(225);
    check(await state() === 'listening', 'Choosing a rehearsal scene must not count as a live keystroke');
    await rehearsal.getByRole('button', {name: '情境试演'}).click();
    const toggle = tab.getByRole('checkbox', { name: '回应键盘与桌面活动' });
    await toggle.uncheck();
    await tab.clock.runFor(225);
    check(await state() === 'offWall', 'Switch-off must release the wall immediately');
    await input.focus();
    await tab.keyboard.type('xyz');
    await tab.clock.runFor(675);
    check(await state() === 'offWall', 'Disabled input must stay silent');
    const peer = await context.newPage();
    await peer.goto(new URL('/', page.url()).href);
    await peer.getByTitle('设置').click();
    const peerToggle = peer.getByRole('checkbox', {name: '回应键盘与桌面活动'});
    check(!await peerToggle.isChecked(), 'Second-tab switch should start off');
    await peerToggle.check();
    await tab.waitForFunction(() => Array.from(document.querySelectorAll('label')).find(l => l.textContent.includes('回应键盘')).querySelector('input').checked);
    await peer.close();
    await tab.bringToFront();
    check(await toggle.isChecked(), 'The visible switch must follow a change in another tab');
    await wall.click();
    await tab.clock.runFor(450);
    check(await state() === 'ready', 'Re-enable starts a fresh episode');
    await tab.evaluate(() => localStorage.setItem('sena.companion.config.v1', '{}'));
    await tab.clock.runFor(3200);
    check(await tab.getByRole('status').filter({ hasText: '配置读取或校验失败' }).isVisible(), 'Malformed config must be visible in settings');
    check(await state() === 'listening', 'The last valid profile must continue running');
    await tab.evaluate(() => localStorage.removeItem('sena.companion.config.v1'));
    await tab.clock.runFor(3200);
    check(await tab.getByRole('status').filter({ hasText: '配置读取或校验失败' }).count() === 0, 'Valid config should recover without restarting');
    await tab.evaluate(() => window.dispatchEvent(new Event('blur')));
    check(await state() === 'offWall', 'Loss of focus should cancel immediately');
    await tab.getByTitle('设置').click();
    const missing = '/sprites/peeking_rest_loop.webp';
    let failures = 0;
    await tab.route('**' + missing, route => { failures++; return route.abort(); });
    await tab.evaluate(async () => {
      const { saveCustomArtPack } = await import('/src/shared/customArtStore.ts');
      await saveCustomArtPack({mode:'sprite_strip', frameCount:8, updatedAt:1, dataUrls:{all:'data:image/png;base64,AAAA'}});
    });
    await tab.reload();
    await wall.click();
    await tab.clock.runFor(7200);
    check(await state() === 'resting' && failures === 1, 'A missing strip should fail once without wedging the state');
    check(await tab.locator('canvas').getAttribute('data-clip') === 'peeking_rest_loop', 'Broken custom art must still negotiate the resting clip');
    const opaque = await tab.locator('.sena-pet-stage canvas').evaluate(canvas => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      return pixels.filter((value, i) => i % 4 === 3 && value > 100).length;
    });
    check(opaque > 1800, 'A full fallback character must remain visible');
    check(errors.length === 0, errors.join('\n'));
    return { atlases: [...atlases], errors };
  } finally { await context.close(); }
}
