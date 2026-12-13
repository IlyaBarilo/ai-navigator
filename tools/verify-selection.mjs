// Exercise the standalone UI without exposing the private application scope.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchBrowser } from './browser.mjs';
import { switchMode } from './workspace.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const url = pathToFileURL(path.join(root, 'ai-navigator.html')).href;
const browser = await launchBrowser(root);
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => { if (!r.url().startsWith('file:')) errors.push(r.url()); });
  const $ = (selector) => page.locator(selector);
  const mode = (name) => switchMode(page, name);
  const query = async (q) => {
    const expert = await $('#search').isVisible();
    await $(expert ? '#search' : '#simple-query').fill(q);
    return $(expert ? '#cards [data-tool]' : '#simple-results [data-simple-tool]')
      .evaluateAll((els) => els.map((el) => el.dataset.tool || el.dataset.simpleTool));
  };
  const prompts = () => $('#prompt-list [data-task-prompt]').evaluateAll(
    (els) => els.map((el) => el.dataset.promptNumber),
  );
  await page.goto(url);
  for (const workspace of ['steps', 'simple', 'catalog']) {
    await mode(workspace);
    for (const [task, number] of [['тест', '16'], ['план урока', '15'], ['рабочий лист', '18'], ['презентация', '8']]) {
      const expected = await query(task);
      assert(expected.length);
      assert.deepEqual(await query(task + ' по музыке для 5 класса'), expected, workspace + ' ' + task);
      assert.equal((await prompts())[0], number);
    }
    assert.equal((await query('создать музыку'))[0], 'suno');
    assert((await query('тест и музыка')).includes('suno'));
  }
  console.log('PASS Предмет урока и создание музыки различаются во всех режимах.');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
