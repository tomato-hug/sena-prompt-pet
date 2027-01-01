// Open the local optimizer preview with Vite, then run
// playwright-cli run-code --filename=tests/promptReview.pw.js
async (page) => {
  const origin = new URL(page.url()).origin;
  const context = await page.context().browser().newContext({
    viewport: { width: 412, height: 480 }, locale: 'zh-CN', serviceWorkers: 'block',
  });
  const tab = await context.newPage();
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  let calls = 0;
  let reply = '';
  try {
    await tab.addInitScript(() => {
      localStorage.setItem('sena_model_settings_v3', JSON.stringify({
        providerMode: 'custom', customBaseUrl: location.origin + '/mock/v1',
        customApiKey: 'fixture', customModelName: 'fixture',
      }));
      localStorage.setItem('sena_thinking_depth_map_v1', JSON.stringify({ rigor: 'direct' }));
      localStorage.setItem('sena_locale_v1', 'zh-CN');
      localStorage.setItem('sena_user_prefs_mirror_v1', JSON.stringify({
        onboarding: { status: 'completed', completedVersion: '2.3.1', updatedAtMs: Date.now() }
      }));
      window.testCopies = [];
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async text => window.testCopies.push(text) },
      });
    });
    await tab.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname !== '/mock/v1/chat/completions') return route.continue();
      calls++;
      const content = '@role:research_analyst|研究顾问\n' + reply;
      const body = JSON.stringify({ choices: [{ delta: { content } }] });
      return route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + body + '\n\ndata: [DONE]\n\n' });
    });
    await tab.goto(origin + '/optimizer.html');
    const input = tab.locator('.sena-main-textarea');
    const output = tab.locator('.sena-output-pre');
    const notice = tab.locator('.sena-fidelity-bar');
    const modal = tab.getByRole('dialog', { name: '核对改动' });
    const generate = async (source, result) => {
      reply = result;
      await input.fill(source);
      await tab.locator('.sena-generate-btn').click();
      await output.filter({ hasText: result }).waitFor();
      await tab.locator('.sena-generate-btn:enabled').waitFor();
    };
    const raw = '帮我分析下这几个竞品，老板明早要看，别太长，重点说价格';
    await generate(raw, '老板明早要看的简短竞品分析，价格篇幅不低于 60%。');
    await notice.filter({ hasText: '+ ≥60%' }).waitFor();
    await notice.getByRole('button', { name: '核对改动' }).click();
    await modal.waitFor();
    const revision = modal.getByLabel('改稿 · 可编辑后复制');
    check(await modal.locator('details p').innerText() === raw, 'Review must show the original draft');
    check(await revision.inputValue() === reply, 'Review must show the actual result');
    const edited = '给老板明早看一份简短的竞品价格比较。按同一计费周期核对报价。';
    await revision.fill('  ');
    check(await modal.getByRole('button', { name: '复制改稿' }).isDisabled(), 'Prevent empty copies');
    await revision.fill(edited);
    check(await tab.evaluate(() => window.testCopies.length) === 0, 'Review and edits must not copy');
    await modal.getByRole('button', { name: '复制改稿' }).click();
    await modal.getByRole('button', { name: '已复制' }).waitFor();
    const copies = await tab.evaluate(() => window.testCopies);
    check(copies.length === 1 && copies[0] === edited, 'Copy should use the edited text once');
    await modal.getByRole('button', { name: '关闭' }).click();
    await modal.waitFor({ state: 'detached' });
    check(await input.inputValue() === raw, 'Closing review must not replace the input');
    check(await output.textContent() === reply, 'Edits must stay local to the review');

    await tab.setViewportSize({ width: 340, height: 280 });
    const explicit = '比较竞品的价格，价格篇幅不低于60%';
    await generate(explicit, '简短分析，价格篇幅不高于60%。');
    await notice.filter({ hasText: '≥60% → ≤60%' }).waitFor();
    await notice.getByRole('button', { name: '核对改动' }).click();
    await modal.waitFor();
    check(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'No horizontal overflow at minimum window size');
    check(await modal.evaluate(el => {
      const copyButton = el.querySelector('.sena-copy-btn').getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return copyButton.bottom <= box.bottom && copyButton.right <= box.right;
    }), 'Manual copy must remain visible at minimum window size');
    check(await revision.evaluate(el => el.clientHeight >= 44), 'Editor is usable at minimum window size');
    await revision.press('Escape');
    await modal.waitFor({ state: 'detached' });
    check(await input.inputValue() === explicit, 'Escape must not replace the draft');
    await generate(explicit, '竞品简报，价格篇幅至少160%。');
    await notice.filter({ hasText: '≥60% → ≥160%' }).waitFor();
    check(await notice.getByRole('button').count() === 1, 'A conflict should not offer to append the missing number');
    await notice.getByRole('button', { name: '核对改动' }).click();
    await modal.waitFor();
    await modal.getByRole('button', { name: '关闭' }).click();
    await modal.waitFor({ state: 'detached' });
    await generate(explicit, '竞品简报，价格篇幅至少60%。');
    check(await notice.count() === 0, 'A faithful result must clear earlier warnings');
    check(calls === 4, 'Review must never trigger another model request');
    check(await tab.evaluate(() => window.testCopies.length) === 1, 'Normal generation does not write to the clipboard');
  } finally {
    await context.close();
  }
}
