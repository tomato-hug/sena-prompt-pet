// Exercise the optimizer's real settings UI at the smallest supported native width.
async (page) => {
  const totals = {};
  for (const locale of ['zh-CN', 'en']) {
    const context = await page.context().browser().newContext({
      viewport: { width: 340, height: 480 }, reducedMotion: 'reduce',
    });
    try {
      await context.addInitScript(lang => {
        localStorage.setItem('sena_locale_v1', lang);
        localStorage.setItem('sena.companion.enabled', 'false');
      }, locale);
      const tab = await context.newPage();
      const failures = [];
      tab.on('pageerror', e => failures.push(String(e)));
      await tab.goto(new URL('/optimizer.html', page.url()).href);
      const { config, ui, settings } = await tab.evaluate(async lang => {
        const { defaultConfig } = await import('/src/companion/config.ts');
        const { I18N_DICT } = await import('/src/shared/i18n.ts');
        return { config: defaultConfig, ui: I18N_DICT[lang].companionPreview, settings: I18N_DICT[lang].settingsTip };
      }, locale);
      const check = (value, message) => { if (!value) throw Error(message); };
      await tab.getByTitle(settings, { exact: true }).click();
      const area = tab.locator('[data-companion-preview]');
      check(await area.locator('canvas').count() === 0, 'Opening settings must not start the rehearsal renderer');
      await area.getByRole('button', {name: ui.title}).click();
      const scenes = area.getByLabel(ui.scene, {exact: true});
      const lines = area.getByLabel(ui.line, {exact: true});
      const caption = area.locator('.sena-preview-line');
      const fields = area.locator('.sena-preview-performance dd');
      let checked = 0;
      for (const scene of Object.keys(ui.scenes)) {
        await scenes.selectOption(scene);
        const entries = config.dialogue.filter(line => line.scenes.includes(scene));
        check(await lines.locator('option').count() === entries.length, 'Unavailable line in ' + scene);
        for (const line of entries) {
          await lines.selectOption(line.id);
          const rule = config.rules.find(r => r.scene === scene && line.emotions.includes(r.emotion));
          check(await caption.innerText() === line.text[locale], 'Wrong text for ' + line.id);
          check(await fields.nth(0).innerText() === ui.emotions[rule.emotion], 'Wrong expression for ' + line.id);
          check((await fields.nth(1).innerText()).endsWith(ui.gestures[rule.gesture]), 'Wrong gesture for ' + line.id);
          checked++;
        }
        await area.getByRole('button', {name: ui.next, exact: true}).click();
        check(await lines.inputValue() === entries[0].id, 'Next must wrap to the first entry');
      }
      await scenes.selectOption('break');
      const previous = await fields.nth(1).innerText();
      await area.getByRole('button', {name: ui.nextAction}).click();
      check(await fields.nth(1).innerText() !== previous, 'An alternative compatible gesture should be selectable');
      await area.getByRole('button', {name: ui.replay}).click();
      check(await area.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Rehearsal must fit a 340 pt window');
      await area.getByRole('button', {name: ui.title}).click();
      check(await area.locator('canvas').count() === 0, 'Closing rehearsal should release its renderer');
      check(failures.length === 0, failures.join('\n'));
      totals[locale] = checked;
    } finally { await context.close(); }
  }
  return totals;
}
