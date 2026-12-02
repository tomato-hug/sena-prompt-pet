// Run against Vite using playwright-cli run-code --filename=tests/companionPresentation.pw.js.
// Tauri's official event mock drives the desktop pet's real React entry and Canvas.
async (page) => {
  const context = await page.context().browser().newContext({
    viewport: { width: 180, height: 220 }, deviceScaleFactor: 1, reducedMotion: 'reduce',
  });
  const pet = await context.newPage();
  const errors = [];
  pet.on('pageerror', error => errors.push(String(error)));
  const check = (value, message) => { if (!value) throw Error(message); };
  try {
    await pet.clock.install({ time: new Date(2026, 5, 12, 14) });
    await pet.route('**/pet.html', async route => {
      const response = await route.fetch();
      const fixture = `<script type="module">
        import {mockIPC, mockWindows} from '/node_modules/@tauri-apps/api/mocks.js';
        import {emit} from '/node_modules/@tauri-apps/api/event.js';
        import {defaultConfig} from '/src/companion/config.ts';
        const profile = structuredClone(defaultConfig);
        // Reorder equally ranked arrival variants so the deterministic draw chooses curiosity.
        profile.rules.sort((a,b) => Number(b.id === 'arrive.peek') - Number(a.id === 'arrive.peek'));
        Math.random = () => 0;
        mockWindows('pet');
        mockIPC(command => command === 'companion_config_stamp' ? 'fixture' :
          command === 'read_companion_config' ? JSON.stringify(profile) : null, {shouldMockEvents:true});
        window.deliver = (name, value) => emit('sena://' + name, value);
        await import('/src/main-pet.tsx');
      </script>`;
      const html = (await response.text()).replace(/<script type="module" src="\/src\/main-pet\.tsx[^"]*"><\/script>/, () => fixture);
      await route.fulfill({response, body: html});
    });
    await pet.goto(new URL('/pet.html', page.url()).href);
    const canvas = pet.locator('.sena-pet-stage canvas');
    const state = pet.locator('[data-wall-state]');
    await canvas.waitFor();
    await pet.clock.runFor(500);
    const send = seq => pet.evaluate(async seq => {
      await window.deliver('activity-tick', {state:'peeking', observedAtMs:Date.now()});
      await window.deliver('companion-sample', {observedAtMs:Date.now(), sample:{
        seq, count:0, elapsedMs:225, idleMs:0, perched:true, targetChanged:seq === 1, enabled:true,
      }});
    }, seq);
    const face = () => canvas.evaluate(c => Array.from(c.getContext('2d').getImageData(69, 143, 52, 28).data));
    await send(1);
    await pet.clock.runFor(550);
    check(await state.getAttribute('data-emotion') === 'curious',
      'Arrival must select the authored curious response: ' + await state.getAttribute('data-wall-state') + ' / ' + await state.innerText());
    const line = (await state.innerText()).trim();
    check(line.length > 0, 'The curious arrival needs its selected line');
    await pet.clock.runFor(450);
    await send(2);
    check(await state.getAttribute('data-emotion') === 'curious' && (await state.innerText()).trim() === line,
      'The pet dropped its expression before its matching speech finished');
    const expressive = await face();
    await pet.clock.runFor(7000);
    check((await state.innerText()).trim() === '', 'Speech must expire even without another input sample');
    check(await canvas.getAttribute('data-clip') === 'peeking_loop', 'Compare both faces on the same neutral grip');
    const neutral = await face();
    let different = 0;
    for (let p = 0; p < neutral.length; p += 4) {
      if ([0, 1, 2].some(i => Math.abs(neutral[p+i] - expressive[p+i]) > 12)) different++;
    }
    check(different > 32, 'The eye and mouth region must visibly differ on a fixed frame, including reduced motion');
    check(errors.length === 0, errors.join('\n'));
    return { line, differentFacePixels: different };
  } finally { await context.close(); }
}
