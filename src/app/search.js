// Original small, editable synonym index. No remote search or third-party dictionary.
const searchOptions = D.search || {};
const synonymGroups = (searchOptions.synonymGroups || []).map((g) => ({
  canonical: normalize(g.canonical),
  words: new Set((g.words || []).map(normalize)),
  prefixes: (g.prefixes || []).map(normalize),
}));
const stopWords = new Set((searchOptions.stopWords || []).map(normalize));
function searchWords(value) {
  return (normalize(value).match(/[\p{L}\p{N}]+/gu) || [])
    .filter((w) => !stopWords.has(w))
    .map((w) => {
      const synonym = synonymGroups.find(
        (g) =>
          w === g.canonical || g.words.has(w) || g.prefixes.some((prefix) => w.startsWith(prefix)),
      );
      return synonym ? synonym.canonical : w;
    });
}
// Original local query planner. Lesson context is separate from tool/feature constraints.
const queryFilters = searchOptions.queryFilters || [],
  technicalTerms = new Set((searchOptions.technicalTerms || []).flatMap(searchWords));
// A generic capability fragment such as Agent is not an independent product name.
const genericCapabilityQueries = new Set(D.categories.map((c) => searchWords(c.name).join(' ')));
const toolQueries = D.tools.flatMap((t) =>
  [
    ...new Set(
      [t.name, ...t.aliases]
        .flatMap((label) => label.split(/[·→+]/)[0].split('/'))
        .map((label) => searchWords(label).join(' '))
        .filter(
          (label) =>
            label &&
            (!genericCapabilityQueries.has(label) || label === searchWords(t.name).join(' ')),
        ),
    ),
  ].map((label) => ({ tool: t, terms: label.split(' ') })),
);
const nameWords = new Set(toolQueries.flatMap((x) => x.terms));
// A named capability belongs to its product, but cannot be replaced by a sibling.
const capabilityQueries = D.tools.flatMap((tool) => tool.functions.flatMap((capability) =>
  (capability.searchAliases || []).map((alias) => ({
    tool, capability, phrase: ' ' + phraseWords(alias) + ' ', terms: searchWords(alias),
  }))));
const functionSearchCache = new WeakMap();
let cachedQuery = null,
  cachedSearchPlan = null;
const mostSpecific = (candidates) =>
  candidates.filter(
    (c) =>
      !candidates.some(
        (other) =>
          other.terms.length > c.terms.length && c.terms.every((w) => other.terms.includes(w)),
      ),
  );
// Keep technical terms in the lesson context when they are the subject being taught.
// Check each occurrence separately: "презентация про HTML в формате HTML".
function precededBy(markers = [], fillers = []) {
  const phrases = markers.map((s) => phraseWords(s).split(' '));
  const skip = new Set(fillers.map(normalize));
  return (raw, index) => {
    while (index && skip.has(raw[index - 1])) index--;
    return phrases.some((terms) =>
      terms.length <= index && terms.every((term, i) => raw[index - terms.length + i] === term));
  };
}
const inTopic = precededBy(searchOptions.topicMarkers, searchOptions.topicFillers);
const afterSubject = precededBy(searchOptions.lessonSubjects, searchOptions.topicFillers);
const sourceOptions = searchOptions.presentation || {};
const isSource = precededBy(sourceOptions.sourcePrefixes, sourceOptions.sourceFillers);
function materialCandidates(raw, candidates) {
  const materials = candidates.filter((c) => sourceOptions.sourceTasks?.includes(c.task.id));
  if (!materials.length) return [];
  const words = raw.map((word) => searchWords(word)[0]);
  const inputs = new Set();
  for (const [i, word] of words.entries()) {
    if (!materials.some((c) => c.terms.includes(word))) continue;
    if (isSource(raw, i) || (inputs.has(i - 2) && sourceOptions.sourceJoiners?.includes(raw[i - 1])))
      inputs.add(i);
  }
  // An explicit second mention outside the source phrase is still a requested task.
  return materials.filter((c) => words.every((word, i) => !c.terms.includes(word) || inputs.has(i)));
}
function presentationRequest(raw, tasks) {
  const options = searchOptions.presentation || {},
    hasPhrase = (phrase) => {
      const terms = normalize(phrase).match(/[\p{L}\p{N}]+/gu) || [];
      return terms.length && raw.some((_, i) => terms.every((word, j) => raw[i + j] === word));
    },
    mentioned = (options.formats || []).filter((f) => f.aliases.some(hasPhrase)),
    requested = mentioned.filter((f) => f.aliases.some((alias) => {
      const terms = normalize(alias).match(/[\p{L}\p{N}]+/gu) || [];
      return raw.some((_, i) => {
        if (!terms.every((word, j) => raw[i + j] === word)) return false;
        return !isSource(raw, i);
      });
    })),
    active = tasks.some((t) => t.id === 'slides') ||
      (!tasks.length && requested.some((f) => f.id === 'pptx'));
  return {
    active: active && (requested.length > 0 || (options.editableAliases || []).some(hasPhrase) || (options.directAliases || []).some(hasPhrase)),
    formats: active ? requested.map((f) => f.id) : [],
    editable: active && (options.editableAliases || []).some(hasPhrase),
    direct: active && (options.directAliases || []).some(hasPhrase),
    words: active ? [...mentioned.flatMap((f) => f.aliases.filter(hasPhrase).flatMap(searchWords)),
      ...(options.editableAliases || []).filter(hasPhrase).flatMap(searchWords),
      ...(options.directAliases || []).filter(hasPhrase).flatMap(searchWords)] : [],
  };
}
function presentationOutputs(f, request) {
  return (f.delivery?.outputs || []).filter((o) =>
    (!request?.editable || o.editable === 'yes') &&
    (!request?.direct || o.method === 'download') &&
    (!request?.formats.length || request.formats.includes(o.format)));
}
function matchesPresentation(f, request) {
  if (!request?.active) return true;
  if (f.category !== 'slides') return false;
  const outputs = presentationOutputs(f, request);
  return request.formats.length ? request.formats.every((format) => outputs.some((o) => o.format === format)) : outputs.length > 0;
}
function presentationRequestLabel(request) {
  const formats = (searchOptions.presentation?.formats || []).filter((f) => request.formats.includes(f.id)).map((f) => f.name);
  return [...formats, ...(request.editable ? ['редактируемый результат'] : []), ...(request.direct ? ['скачивание файла'] : [])].join(' · ');
}
function matchesSubjectScope(aliases, plan, toolId, allowEmpty = false) {
  if (!aliases) return true;
  if (!plan.query.trim()) return allowEmpty;
  if (plan.tools.has(toolId) && !plan.tasks.length && !plan.terms.length && !plan.context.length) return true;
  return aliases.some((alias) => {
    const words = searchWords(alias);
    return words.length && words.every((word) => plan.words.includes(word));
  });
}
function phraseWords(value) {
  return (normalize(value).match(/[\p{L}\p{N}]+/gu) || []).join(' ');
}
const gameModifiers = new Set(searchOptions.game?.modifiers || []);
const generalGame = searchOptions.game?.general;
const gameChoices = (searchOptions.game?.choices || [])
  .filter((choice) => taskMap.has(choice.task));
const gamePhrases = [...gameChoices, ...(taskMap.has(generalGame?.task) ? [generalGame] : [])]
  .flatMap((choice) => choice.aliases.map((alias) => {
    const phrase = phraseWords(alias);
    return { choice, phrase: ' ' + phrase + ' ', wordCount: phrase.split(' ').length };
  }))
  .sort((a, b) => b.wordCount - a.wordCount);
function gameChoiceButtons() {
  return '<div class="search-task-actions" role="group" aria-label="Что хотите сделать?">' +
    gameChoices.map((c) => `<button type="button" class="search-task-action" data-game-query="${esc(c.query)}">${esc(c.label)}</button>`).join('') + '</div>';
}
function initGameChoices(container, input) {
  container.addEventListener('click', (event) => {
    const button = event.target.closest('[data-game-query]');
    if (!button) return;
    input.value = button.dataset.gameQuery;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (event.detail === 0) input.focus();
  });
}
function searchPlan() {
  if (cachedQuery === S.q) return cachedSearchPlan;
  const words = [...new Set(searchWords(S.q))],
    contains = (terms) => terms.length && terms.every((w) => words.includes(w));
  const rawPhrase = phraseWords(S.q);
  const brands = mostSpecific([
    ...toolQueries.filter((x) => contains(x.terms)),
    ...capabilityQueries.filter((x) => (' ' + rawPhrase + ' ').includes(x.phrase)),
  ]);
  const namedFunctions = new Map();
  for (const { tool, capability } of brands) {
    if (!capability) continue;
    if (!namedFunctions.has(tool.id)) namedFunctions.set(tool.id, new Set());
    namedFunctions.get(tool.id).add(capability);
  }
  const filterCandidates = queryFilters
    .flatMap((filter) =>
      filter.aliases.map((alias) => ({ filter, terms: [...new Set(searchWords(alias))] })),
    )
    .filter((x) => contains(x.terms));
  const filters = [
    ...new Map(mostSpecific(filterCandidates).map((x) => [x.filter.id, x.filter])).values(),
  ];
  const checks = (searchOptions.checkConditions || []).filter((c) =>
    c.aliases.some((alias) => contains(searchWords(alias))),
  );
  const reserved = new Set([
    ...brands.flatMap((x) => x.terms),
    ...mostSpecific(filterCandidates).flatMap((x) => x.terms),
    ...checks.flatMap((c) => c.aliases.flatMap(searchWords).filter((w) => words.includes(w))),
  ]);
  const taskWords = words.filter((w) => !reserved.has(w)),
    candidates = [];
  for (const task of taskList)
    for (const alias of [task.name, ...(task.searchAliases || [])]) {
      const terms = [...new Set(searchWords(alias))];
      if (terms.length && terms.every((w) => taskWords.includes(w)))
        candidates.push({ task, terms });
    }
  const needsGameChoice = gameChoices.length > 0 && rawPhrase === searchOptions.game.word;
  const phrase = ' ' + rawPhrase.split(' ').filter((word) => !gameModifiers.has(word)).join(' ') + ' ';
  const gameMatch = gamePhrases.find((entry) => phrase.includes(entry.phrase));
  const gameChoice = gameMatch?.choice;
  // A school subject can have the same name as a separate creative task.
  const lesson = candidates.some(({ task }) => task.group === 'teaching' || task.id === 'slides');
  const raw = rawPhrase.split(' ');
  const contextual = new Set(lesson ? materialCandidates(raw, candidates) : []);
  if (lesson) {
    for (const candidate of candidates) {
      const aliases = searchOptions.subjectPhrases?.[candidate.task.id] || [];
      if (aliases.some((alias) => (' ' + rawPhrase + ' ').includes(' ' + phraseWords(alias) + ' ')))
        contextual.add(candidate);
    }
  }
  const contextWords = new Set([...contextual].flatMap((x) => x.terms));
  const selected = mostSpecific(candidates.filter((x) => !contextual.has(x)));
  let tasks = [...new Map(selected.map((x) => [x.task.id, x.task])).values()];
  if (needsGameChoice) tasks = [];
  if (gameChoice) tasks = [taskMap.get(gameChoice.task)];
  const teachingOnly = tasks.length && tasks.every((t) => t.group === 'teaching');
  const formatWords = lesson ? raw.map((word, i) => {
    if (!inTopic(raw, i) && !(teachingOnly && afterSubject(raw, i))) return word;
    for (const term of searchWords(word)) contextWords.add(term);
    return '';
  }) : raw;
  const presentation = presentationRequest(formatWords, tasks);
  if (presentation.active && !tasks.length && taskMap.has('slides')) tasks.push(taskMap.get('slides'));
  const gameMode = gameChoice?.task === 'vibe-simple'
    ? (gameChoice === generalGame ? 'mixed' : 'chat')
    : null;
  const consumed = new Set([...reserved, ...selected.flatMap((x) => x.terms), ...presentation.words,
    ...searchWords(gameMatch?.phrase || ''),
    ...(gameMode || gameChoice?.task === 'vibe-project' ? ['html'] : [])]),
    remaining = words.filter((w) => !consumed.has(w));
  const terms = tasks.length
    ? remaining.filter(
        (w) =>
          !contextWords.has(w) && (technicalTerms.has(w) ||
          (w.length >= 3 && [...nameWords].some((name) => name.startsWith(w)))),
      )
    : remaining;
  cachedQuery = S.q;
  cachedSearchPlan = {
    query: S.q,
    words,
    tasks,
    terms: needsGameChoice ? [] : terms,
    needsGameChoice,
    gameChoice,
    gameMode,
    context: remaining.filter((w) => !terms.includes(w)),
    tools: new Set(brands.map((x) => x.tool.id)),
    namedFunctions,
    filters,
    checks,
    presentation,
  };
  return cachedSearchPlan;
}
function namedAccessHint(plan, limitedAccess) {
  if (plan.tools.size !== 1 || plan.namedFunctions.size !== 1) return '';
  const [functions] = plan.namedFunctions.values();
  const [f] = functions;
  if (functions.size !== 1 || f.mode !== 'paid') return '';
  if (!matchesQueryConditions(f, plan.filters))
    return f.name + ' относится к платным возможностям. Уточните условия в тексте поиска.';
  if (!limitedAccess) return '';
  return f.name + ' относится к платным возможностям. Выберите «Все» в условиях доступа.';
}
function matchesQueryConditions(f, filters) {
  const price = filters.filter((x) => x.group === 'price'),
    location = filters.filter((x) => x.group === 'location');
  return (
    (!price.length ||
      price.some((x) => (x.id === 'free' ? f.mode !== 'paid' : f.mode === 'paid'))) &&
    (!location.length ||
      location.some((x) => (x.id === 'local' ? f.mode === 'local' : f.mode !== 'local')))
  );
}
function renderSearchFeedback() {
  const plan = searchPlan(),
    box = $('#search-feedback');
  let text = !S.q
    ? 'Напишите задачу своими словами или название сервиса. Например: «тест по физике для 7 класса».'
    : plan.tasks.length
      ? 'Подбор по задаче: ' + plan.tasks.map((t) => t.name).join(' + ') + '.'
      : 'Поиск по названиям и описаниям инструментов.';
  if (plan.needsGameChoice) text = 'Что хотите сделать?';
  if (plan.gameChoice?.hint) text = plan.gameChoice.hint + '.';
  if (plan.gameMode === 'chat') text += ' Скопируйте код из чата и запустите его в редакторе на телефоне.';
  if (plan.filters.length)
    text += ' Условия из поиска: ' + plan.filters.map((f) => f.name).join(', ') + '.';
  if (plan.context.length && !plan.gameChoice && !plan.needsGameChoice)
    text += ' Предмет, класс и тему можно уточнить в задании для выбранного сервиса.';
  if (plan.checks.length) text += ' ' + plan.checks.map((c) => c.message).join(' ');
  if (plan.presentation.active) text += ' Требуемый результат: ' + presentationRequestLabel(plan.presentation) + '. Неподтверждённые форматы не включены.';
  $('#search-controls').hidden = !plan.needsGameChoice && !plan.tasks.some((t) => t.prompts?.length);
  box.querySelector('p').textContent = text;
  box.querySelector('.search-task-actions').innerHTML = plan.needsGameChoice ? gameChoiceButtons() : plan.tasks
    .filter((t) => t.prompts?.length)
    .map(
      (t) =>
        `<button type="button" class="search-task-action" data-search-task="${esc(t.id)}">${plan.tasks.length === 1 ? 'Показать пример запроса' : 'Пример: ' + esc(t.name)}</button>`,
    )
    .join('');
}
function searchableWords(t, f) {
  if (!functionSearchCache.has(f))
    functionSearchCache.set(
      f,
      searchWords(
        [
          t.name,
          t.description,
          ...t.aliases,
          f.name,
          category.get(f.category).name,
          f.description,
          f.free,
          f.paid,
          f.region_detail,
          f.quality.scope,
          f.hardware?.label || '',
          f.hardware?.detail || '',
          ...(f.delivery?.outputs || []).map((o) => o.format),
        ].join(' '),
      ),
    );
  return functionSearchCache.get(f);
}
