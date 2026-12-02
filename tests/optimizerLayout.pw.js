// With Vite running, open optimizer.html in Playwright CLI, then run
// playwright-cli run-code --filename=tests/optimizerLayout.pw.js
async (page) => {
  const context = await page.context().browser().newContext({
    viewport: { width: 412, height: 480 },
  });
  const fixture = await context.newPage();
  const origin = new URL(page.url()).origin;
  function check(condition, message) {
    if (!condition) throw new Error(message);
  }
  try {
    await fixture.goto(origin + '/optimizer.html');
    const panel = fixture.locator('.sena-glass-panel');
    const input = fixture.locator('.sena-main-textarea');
    const height = () => panel.evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
    await input.waitFor();
    const firstRun = await height();
    await fixture.locator('input[type=password]').fill('local-test-fixture');
    const empty = await height();
    check(empty < 320 && firstRun > empty, 'Empty panel should fit the visible first-run or configured controls');
    check(await input.evaluate((el) => el.clientHeight <= 30), 'Empty editor should occupy a single line');

    await input.fill('第一行\n第二行\n第三行\n第四行\n第五行');
    const medium = await height();
    check(medium > empty + 40 && medium < 468, 'Added lines should grow the panel');
    await input.fill('中文换行与滚动。'.repeat(220));
    check(await height() === 468, 'Long input should stop at the 480 pt window including its insets');
    await input.evaluate((el) => { el.scrollTop = 0; });
    await input.hover();
    await fixture.mouse.wheel(0, 180);
    await fixture.waitForFunction(() => document.querySelector('.sena-main-textarea').scrollTop > 0);
    check(await panel.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), 'Generate should remain visible for long input');
    await input.fill('短文本');
    check(await height() === empty, 'Deleting content should restore the compact height');

    await fixture.route('**/chat/completions', (route) => {
      const output = '@role:software_architect|测试角色\n' + '测试输出。\n'.repeat(100);
      const chunk = JSON.stringify({ choices: [{ delta: { content: output } }] });
      return route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + chunk + '\n\ndata: [DONE]\n\n' });
    });
    await fixture.locator('.sena-generate-btn').click();
    const output = fixture.locator('.sena-output-pre');
    await output.waitFor();
    await fixture.waitForFunction(() => document.querySelector('.sena-output-pre')?.textContent.includes('测试输出'));
    check(await height() === 468, 'Long generated output should respect the same maximum');
    check(await output.evaluate((el) => el.scrollHeight > el.clientHeight && el.clientHeight > 30), 'Generated text should have a usable scroll area');

    await fixture.setViewportSize({ width: 1000, height: 700 });
    await fixture.goto(origin + '/index.html');
    await input.waitFor();
    const previewEmpty = await height();
    await input.fill('预览\n'.repeat(40));
    check(await height() > previewEmpty && await height() <= 468, 'Workbench preview should grow within the same panel limit');
  } finally {
    await context.close();
  }
}
