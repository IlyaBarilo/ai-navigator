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

  for (const workspace of ['steps', 'simple', 'catalog']) {
    await mode(workspace);
    const quiz = await query('тест по информатике');
    for (const topic of ['на тему Python', 'по HTML', 'на тему «Основы CSS»']) {
      assert.deepEqual(await query('тест по информатике ' + topic), quiz, topic);
    }
    const lesson = await query('план урока по информатике');
    assert.deepEqual(await query('план урока по информатике Python'), lesson);
    assert.deepEqual(await query('тест по информатике: HTML'), quiz);
    const slides = await query('презентация');
    assert.deepEqual(await query('презентация на тему HTML'), slides);
    const html = await query('презентация HTML');
    assert(html.length && html.length < slides.length);
    assert.deepEqual(await query('презентация про HTML в формате HTML'), html);
    const pptx = await query('презентация PPTX');
    assert(pptx.length && pptx.length < slides.length);
    assert.deepEqual(await query('презентация на тему HTML в формате PPTX'), pptx);
    assert.deepEqual(await query('презентация по информатике PPTX'), pptx);
    const images = await query('изображения');
    assert((await query('изображения SDXL')).length < images.length);
  }
  console.log('PASS Тема урока не ограничивает технические возможности. Форматы вывода сохранены.');

  for (const workspace of ['steps', 'simple', 'catalog']) {
    await mode(workspace);
    const slides = await query('презентация');
    for (const source of ['из текста', 'из моего текста', 'по тексту', 'на основе текста', 'из фото', 'из PDF', 'из текста по музыке', 'из текста и фото']) {
      assert.deepEqual(await query('презентация ' + source), slides, source);
      assert.deepEqual(await prompts(), ['8', '23']);
    }
    const pptx = await query('презентация PPTX');
    assert.deepEqual(await query('презентация из текста в формате PPTX'), pptx);
    assert((await query('текст и презентация')).includes('deepseek'));
    assert.deepEqual(await query('тест по тексту'), await query('тест'));
    await query('презентация из текста');
    if (workspace === 'steps') {
      await $('#guided-next').click();
      await $('#guided-next').click();
    }
    if (workspace !== 'catalog') {
      const row = $('[data-simple-tool="alice"]');
      assert.equal(await row.locator('.mini-rating').getAttribute('aria-label'), 'Качество 4 из 5');
      assert.equal(await row.locator('.simple-difficulty b').innerText(), '4/5');
      await row.locator('[data-simple-details]').click();
      assert.equal(await $('.targeted-function').getAttribute('data-detail-function'), 'alice-slides');
      await page.keyboard.press('Escape');
    } else {
      assert.equal(await $('[data-tool="alice"] .matched').getAttribute('data-function'), 'alice-slides');
    }
    if (workspace === 'steps') { await $('#guided-back').click(); await $('#guided-back').click(); }
  }
  console.log('PASS Исходный материал не меняет подбор, оценки, подробности и примеры презентаций.');

  for (const workspace of ['steps', 'simple', 'catalog']) {
    await mode(workspace);
    const tests = await query('контрольная работа по математике');
    for (const q of ['составь контрольную работу по математике',
      'подготовь проверочную работу по русскому языку', 'проверочная работа по физике',
      'сделай контрольную по физике', 'нужна проверочная для 6 класса']) {
      assert.deepEqual(await query(q), tests, q);
      assert.deepEqual(await prompts(), ['16']);
    }
    await query('тестирование программы');
    assert(!(await prompts()).includes('16'));
  }
  console.log('PASS Просьбы составить контрольную или проверочную работу приводят к тесту.');

  const notice = $('#simple-query-notice');
  for (const workspace of ['steps', 'simple', 'catalog']) {
    await mode(workspace);
    const check = async () => {
      const area = workspace === 'catalog' ? $('#search-feedback-text') : notice;
      assert(await area.isVisible(), workspace + ' — условие регистрации');
      assert.match(await area.innerText(), /без регистрации/i);
    };
    const regular = await query('презентация');
    for (const term of ['без регистрации', 'без аккаунта', 'без входа']) {
      assert.deepEqual(await query('презентация ' + term), regular);
      await check();
    }
    if (workspace === 'steps') {
      await $('#guided-next').click(); await check();
      await $('#guided-next').click(); await check();
      await $('#guided-back').click(); await $('#guided-back').click();
    }
    await query('презентация');
    assert(!(await page.locator('body').innerText()).includes('без регистрации'));
  }
  console.log('PASS Предупреждение об условии входа видно на всех шагах и убирается после изменения запроса.');

  for (const workspace of ['steps', 'simple', 'catalog']) {
    await mode(workspace);
    const expert = workspace === 'catalog';
    assert.deepEqual(await query('Qwen'), ['qwen']);
    assert.deepEqual(await query('Qwen Coder'), ['qwen-coder']);
    assert.deepEqual(await query('Qwen Code'), []);
    if (workspace === 'steps') {
      assert(await $('#guided-next').isDisabled());
      assert(await $('#guided-change-access').isVisible());
      await $('#guided-change-access').click();
    }
    const hint = $(expert ? '#empty-message' : workspace === 'steps' ? '#guided-input-hint' : '#simple-empty');
    assert.match(await hint.innerText(), /Qwen Code.*«Все»/);
    await $(expert ? '.all-groups' : '[data-simple-access="all"]').click();
    if (workspace === 'steps') await $('#guided-next').click();
    const row = $(expert ? '[data-tool="qwen"]' : '[data-simple-tool="qwen"]');
    assert.equal(await row.locator(expert ? '.open-link' : 'a').getAttribute('href'), 'https://qwen.ai/qwencode');
    assert.equal(await row.locator('.mini-rating').getAttribute('aria-label'), 'Качество 3 из 5');
    assert(!/Бесплатно/.test(await row.innerText()));
    await row.locator(expert ? '.details-button' : '[data-simple-details]').click();
    assert.equal(await $('.targeted-function').getAttribute('data-detail-function'), 'qwen-code');
    await page.keyboard.press('Escape');
    if (workspace === 'steps') { await $('#guided-back').click(); await $('#guided-back').click(); }
    for (const name of ['Квен Код', 'Куэн Код', 'QWEN CODE']) {
      assert.deepEqual(await query(name), ['qwen']);
      assert.equal(await row.locator(expert ? '.matched' : '[data-simple-function]')
        .getAttribute(expert ? 'data-function' : 'data-simple-function'), 'qwen-code');
    }
    assert.deepEqual(await query('Qwen Code бесплатно'), []);
    assert.deepEqual(await query('Qwen Coder'), ['qwen-coder']);
    assert.deepEqual(await query('Qwen'), ['qwen']);
    assert.equal(await row.locator(expert ? '.open-link' : 'a').getAttribute('href'), 'https://chat.qwen.ai/');
    if (workspace === 'steps') await $('#guided-next').click();
    await $(expert ? '[data-group="online-free"]' : '[data-simple-access="free-online"]').click();
    if (workspace === 'steps') await $('#guided-back').click();
  }
  console.log('PASS Qwen Code открывает агента с учётом доступа. Чат и Qwen Coder сохранили свои адреса.');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
