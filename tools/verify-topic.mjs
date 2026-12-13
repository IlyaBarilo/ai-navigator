// Check the public, offline UI with no access to the application closure.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser.mjs';
import { switchMode } from './workspace.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const url = new URL('../ai-navigator.html', import.meta.url).href;
const browser = await launchBrowser(root);
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('request', (r) => { if (!r.url().startsWith('file:')) errors.push(r.url()); });
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: async (text) => { window.copied = text; } },
  }));
  const $ = (s) => page.locator(s);
  const item = $('[data-prompt-item]:visible');
  const area = item.locator('textarea');
  const open = () => item.locator('[data-prompt-topic]').click();
  const undo = () => item.locator('[data-topic-undo]').click();
  const preview = () => $('#topic-preview').textContent();
  const apply = async () => {
    const expected = await preview();
    await $('#topic-apply').click();
    assert.equal(await area.inputValue(), expected);
  };
  const fields = async (topic, subject, grade) => {
    assert.equal(await $('#topic-name').inputValue(), topic);
    assert.equal(await $('#topic-subject').inputValue(), subject);
    assert.equal(await $('#topic-grade').inputValue(), grade);
  };
  const state = () => page.evaluate(() => [location.href, { ...localStorage }, { ...sessionStorage }]);
  await page.goto(url);
  const catalog = JSON.parse(await $('#catalog-data').textContent());
  const examples = catalog.tasks.flatMap((t) => t.prompts);
  const original = (code) => examples.find((p) => p.code === code).text;
  const query = 'План занятия по физике: закон Архимеда, 7 класс';
  for (const workspace of ['steps', 'simple', 'catalog']) {
    await switchMode(page, workspace);
    await $(workspace === 'catalog' ? '#search' : '#simple-query').fill(query);
    if (workspace === 'steps') {
      for (let step = 1; step <= 2; step++) {
        assert(await item.locator('[data-prompt-topic]').isHidden());
        await $('#guided-next').click();
      }
    }
    if (workspace !== 'catalog') await $('#prompt-toggle').click();
    const before = await state();
    assert.equal(await area.inputValue(), original('P015'));
    await open();
    await fields('закон Архимеда', 'Физика', '7');
    assert(await $('#topic-original').isHidden());
    assert.match(await preview(), /Физика.*7 класс.*закон Архимеда.*45 минут/s);
    assert.doesNotMatch(await preview(), /прямоугольник|умножать|5 класс/);
    await $('#topic-name').fill('   ');
    assert(await $('#topic-apply').isDisabled());
    await page.keyboard.press('Escape');
    assert.equal(await area.inputValue(), original('P015'));
    await open();
    await apply();
    assert.equal(await $('#prompt-number').textContent(), 'Пример: 15');
    await item.locator('[data-copy-prompt]').click();
    assert.equal(await page.evaluate(() => window.copied), await area.inputValue());
    await undo();
    assert.equal(await area.inputValue(), original('P015'));
    assert.equal(await item.locator('.copy-status').textContent(), '');
    assert.deepEqual(await state(), before);
  }
  console.log('PASS Предпросмотр, отмена, нумерация и копирование во всех режимах.');

  for (const [q, topic, subject, grade] of [
    ['тест по информатике на тему Python для 7 класса', 'Python', 'Информатика', '7'],
    ['тест по истории на тему Древний Рим для учеников 5 класса', 'Древний Рим', 'История', '5'],
    ['тест по музыке для 5 класса', '', 'Музыка', '5'],
    ['Критерии оценивания проекта по биологии, 9 класс', '', 'Биология', '9'],
    ['тест по русскому языку для 6-го класса по теме «Глагол» бесплатно', 'Глагол', 'Русский язык', '6'],
    ['тест по физике, 11 класс, закон Ома', 'закон Ома', 'Физика', '11'],
    ['тест', '', '', ''],
  ]) {
    await $('#search').fill(q);
    await open();
    await fields(topic, subject, grade);
    assert.equal(await $('#topic-apply').isDisabled(), !topic);
    await $('#topic-cancel').click();
  }
  await switchMode(page, 'simple');
  await $('#simple-query').fill('В мире животных');
  if (await $('#prompt-panel').isHidden()) await $('#prompt-toggle').click();
  await open();
  await fields('В мире животных', '', '');
  await $('#prompt-topic-dialog .dialog-close').click();
  console.log('PASS Предмет, класс, тема в кавычках, свободная тема и неполное описание.');

  await switchMode(page, 'catalog');
  const slides = 'Презентация по истории: Древний Египет, 5 класс';
  await $('#search').fill(slides);
  const before = await state();
  const draft = '\nМой текст\nсо второй строкой и пробелом ';
  await area.fill(draft);
  await open();
  await fields('Древний Египет', 'История', '5');
  const literal = 'Карта <b>реки</b> $& {source} </textarea>';
  await $('#topic-name').fill(literal);
  await page.keyboard.press('Enter');
  assert(await $('#prompt-topic-dialog').isVisible());
  await $('#topic-original summary').click();
  assert.equal(await $('#topic-original-text').textContent(), original('P008'));
  assert.equal(await area.inputValue(), draft);
  await $('#topic-subject').fill('Мой предмет');
  await $('#topic-grade').selectOption('8');
  assert.equal(await $('#topic-preview *').count(), 0);
  assert((await preview()).includes(literal));
  await $('#topic-cancel').click();
  assert.equal(await area.inputValue(), draft);
  await open();
  await fields('Древний Египет', 'История', '5');
  await $('#topic-name').fill(literal);
  await $('#topic-subject').fill('Мой предмет');
  await $('#topic-grade').selectOption('8');
  await apply();
  await open();
  await fields(literal, 'Мой предмет', '8');
  await $('#topic-cancel').click();
  const edited = await area.inputValue() + '\nМоя правка';
  await area.fill(edited);
  assert.deepEqual(await state(), before);
  await $('#prompt-next').click();
  assert.equal(await area.inputValue(), original('P023'));
  await open();
  await fields('Древний Египет', 'История', '5');
  assert.match(await preview(), /presentation\.html.*Печать \/ PDF/s);
  assert.doesNotMatch(await preview(), /цифровой след/i);
  await apply();
  await $('#prompt-previous').click();
  await $('#search').fill('тест');
  await $('#search').fill(slides);
  assert.equal(await area.inputValue(), edited);
  await undo();
  assert.equal(await area.inputValue(), draft);
  await item.locator('[data-topic-redo]').click();
  assert.equal(await area.inputValue(), edited);
  await $('#search').fill('Презентация по физике: сила трения, 7 класс');
  await open();
  await fields('сила трения', 'Физика', '7');
  await apply();
  await undo();
  assert.equal(await area.inputValue(), edited);
  await undo();
  assert.equal(await area.inputValue(), draft);
  await page.reload();
  await switchMode(page, 'catalog');
  await $('#search').fill(slides);
  assert.equal(await area.inputValue(), original('P008'));
  assert(await item.locator('[data-topic-redo]').isHidden());
  console.log('PASS Черновики, повторная подстановка, спецсимволы, смена поиска и перезагрузка.');

  // Cover all current prompts, including the two tool-specific ones.
  const seen = new Set();
  for (const q of [...catalog.queryExamples.flatMap((g) => g.examples.map((e) => e.query)), 'Diffit', 'Twee']) {
    await $('#search').fill(q);
    const count = await $('[data-prompt-item]').count();
    for (let i = 0; i < count; i++) {
      if (i) await $('#prompt-next').click();
      const code = 'P' + (await item.getAttribute('data-prompt-number')).padStart(3, '0');
      seen.add(code);
      assert.equal(await area.inputValue(), original(code));
      await open();
      await $('#topic-name').fill('Пробная тема');
      assert.equal(await $('#topic-source').isVisible(), code === 'P024');
      if (code === 'P024') {
        assert(await $('#topic-apply').isDisabled());
        await $('#topic-source').fill('Учебный фрагмент.\nСтрока {topic} $&');
        assert((await preview()).includes('Учебный фрагмент.\nСтрока {topic} $&'));
      }
      if (code === 'P013') assert.match(await preview(), /Сегодня наша тема/);
      assert((await preview()).includes('Пробная тема'));
      await apply();
      await undo();
      assert.equal(await area.inputValue(), original(code));
    }
  }
  assert.deepEqual(seen, new Set(examples.map((p) => p.code)));
  assert.deepEqual(errors, []);
  console.log('PASS Подстановка и возврат исходного текста во всех примерах без сетевых запросов:', seen.size);
} finally {
  await browser.close();
}
