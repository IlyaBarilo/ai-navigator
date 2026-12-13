// Suggest fields from the active search only. Never feed these edits back into the search or URL.
const promptSubjects = searchOptions.promptSubjects || [];
function suggestPromptTopic(plan) {
  const gradeMatch = plan.query.match(/(?:^|[\s,(])(?:(?:для(?:\s+(?:учащихся|учеников))?|в|за)\s+)?(1[01]|[1-9])(?:[-‑]?(?:й|го|м|ый|ого|ом))?\s*кл(?:асс(?:а|е|у)?|\.?)(?![\p{L}\d])/iu);
  const grade = gradeMatch?.[1] || '';
  const query = (grade ? plan.query.replace(gradeMatch[0], ' ') : plan.query).replace(/\s+/g, ' ').trim();

  // Keep the text after an explicit marker intact, including words that also name tasks or subjects.
  const marker = /(?:^|[\s,:])(?:(?:на|по)\s+)?тем[ауеы](?:\s*[:–—-]\s*|\s+)|:\s*|(?=[«"])/iu.exec(query);
  let prefix = marker ? query.slice(0, marker.index) : query;
  let topic = marker ? query.slice(marker.index + marker[0].length) : '';
  let subject = '';
  const lower = normalize(prefix);
  for (const forms of promptSubjects) {
    for (const form of forms) {
      const i = lower.indexOf(normalize(form));
      if (i < 0 || (i && !/[\s,]/.test(prefix[i - 1])) || /[\p{L}\d]/u.test(prefix[i + form.length] || '')) continue;
      const before = prefix.slice(0, i);
      if (!/(?:^|\s)(?:по|урока?)\s+$/iu.test(before) &&
          !(form === forms[0] && (marker || grade) && !plan.tasks.some((t) => normalize(t.name) === normalize(form)))) continue;
      subject = forms[0];
      prefix = before + ' ' + prefix.slice(i + form.length);
      break;
    }
    if (subject) break;
  }
  if (!marker && !plan.tasks.length && !plan.tools.size && !plan.filters.length && !plan.checks.length) {
    topic = subject ? prefix.replace(/^по\s+/iu, '') : prefix;
  } else if (!marker) {
    // Use the planner to skip task names, tool names and filters without losing spelling or punctuation.
    const remaining = new Set([...plan.context, ...plan.terms]);
    const words = [...prefix.matchAll(/[\p{L}\d]+/gu)].filter(([word]) =>
      !/^(?:о|об|про|урока?|занятия|учеников|учащихся|проекта)$/iu.test(word) &&
      searchWords(word).some((term) => remaining.has(term)));
    if (words.length) {
      const last = words.at(-1);
      const end = last.index + last[0].length;
      topic = prefix.slice(words[0].index, end) + (prefix.slice(end).match(/^[+#?!]+/)?.[0] || '');
    }
  }
  topic = topic.replace(/^[\s,.:–—]+|[\s,.:–—]+$/gu, '');
  const quoted = topic.match(/^«([^»]+)»|^"([^"]+)"/u);
  if (quoted) topic = (quoted[1] || quoted[2]).trim();
  return { topic, grade, subject, source: '' };
}

function composePromptTopic(template, fields) {
  const { topic, subject, grade, source } = fields;
  if (!topic || (template.includes('{source}') && !source)) return '';
  const context = [subject && 'Предмет — ' + subject + '.', grade && grade + ' класс.'].filter(Boolean).join(' ');
  // One pass with a callback keeps typed dollar signs, braces and markup literal.
  const text = template.replace(/\{(topic|source)\}/g, (_, key) => fields[key]);
  return context ? context + '\n\n' + text : text;
}

function clearPromptCopy(card) {
  card.querySelector('.copy-status').textContent = '';
  card.querySelector('[data-copy-prompt]').textContent = 'Скопировать';
}
function showPromptDraft(card) {
  const { prompt, versions, index } = promptDrafts.get(card.dataset.promptItem);
  const area = card.querySelector('textarea');
  area.value = versions[index].text;
  card.querySelector('.prompt-note').textContent = (index && prompt.topicNote) || prompt.note || '';
  if (prompt.topicTemplate) {
    card.querySelector('[data-topic-undo]').hidden = index === 0;
    card.querySelector('[data-topic-redo]').hidden = index === versions.length - 1;
  }
  clearPromptCopy(card);
  fitPromptArea(area);
}
function handlePromptTopic(button) {
  const card = button.closest('[data-prompt-item]');
  const draft = promptDrafts.get(card.dataset.promptItem);
  if (button.matches('[data-prompt-topic]')) {
    openPromptTopic(card, draft, button);
    return;
  }
  draft.index += button.matches('[data-topic-undo]') ? -1 : 1;
  showPromptDraft(card);
  if (button.hidden) card.querySelector('[data-prompt-topic]').focus();
}

// Each example keeps its own versions in memory, including edits made before and after applying.
let pendingTopic = null;
function openPromptTopic(card, draft, button) {
  const plan = activeWorkspace === 'catalog' ? searchPlan() : simplePlan();
  const previous = draft.versions[draft.index];
  const fields = previous.query === plan.query ? previous.fields : suggestPromptTopic(plan);
  pendingTopic = { card, draft, query: plan.query };
  const original = $('#topic-original');
  original.open = false;
  original.hidden = previous.text === draft.prompt.text;
  $('#topic-original-text').textContent = draft.prompt.text;
  $('#topic-name').value = fields.topic;
  $('#topic-subject').value = fields.subject;
  $('#topic-grade').value = fields.grade;
  const needsSource = draft.prompt.topicTemplate.includes('{source}');
  $('#topic-source-label').hidden = !needsSource;
  $('#topic-source').required = needsSource;
  $('#topic-source').value = fields.source;
  updatePromptPreview();
  openDialog($('#prompt-topic-dialog'), button);
}
function updatePromptPreview() {
  const fields = {
    topic: $('#topic-name').value.trim(), subject: $('#topic-subject').value.trim(),
    grade: $('#topic-grade').value, source: $('#topic-source').value.trim(),
  };
  const { prompt, versions, index } = pendingTopic.draft;
  const text = composePromptTopic(prompt.topicTemplate, fields);
  $('#topic-preview').textContent = text || (fields.topic ? 'Добавьте исходный учебный текст.' : 'Укажите тему, чтобы увидеть запрос.');
  $('#topic-apply').disabled = !text || text === versions[index].text;
  return { text, fields, query: pendingTopic.query };
}
function initPromptTopic() {
  const dialog = $('#prompt-topic-dialog'), form = $('#prompt-topic-form');
  for (const [subject] of promptSubjects) $('#topic-subjects').append(new Option(subject));
  for (let grade = 1; grade <= 11; grade++) $('#topic-grade').add(new Option(grade, grade));
  $('#topic-original').addEventListener('toggle', () => syncDialogScrollbar(dialog));
  form.addEventListener('input', updatePromptPreview);
  // Pressing Enter in a field must not replace a draft before the user reviews the preview.
  form.addEventListener('submit', (event) => event.preventDefault());
  $('#topic-apply').addEventListener('click', () => {
    const version = updatePromptPreview();
    if ($('#topic-apply').disabled) return;
    const { card, draft } = pendingTopic;
    if (card.isConnected && card.dataset.promptItem === activePromptKey) {
      draft.versions.splice(draft.index + 1, Infinity, version);
      draft.index++;
      showPromptDraft(card);
    }
    dialog.close();
  });
  $('#topic-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    pendingTopic = null;
    form.reset();
    $('#topic-preview').textContent = '';
  });
}
