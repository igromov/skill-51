const $ = (s) => document.querySelector(s)
const key = location.hash.slice(1)
history.replaceState(null, '', location.pathname)
const modal = $('#modal'),
  body = $('#body'),
  bottom = $('#bottom')
function el(tag, text, cls) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (cls) node.className = cls
  return node
}
function button(label, fn, cls) {
  const b = el('button', label, cls)
  b.onclick = fn
  return b
}
function note(text) {
  return el('p', text, 'muted')
}
function row(...nodes) {
  const r = el('div', null, 'row')
  r.append(...nodes)
  return r
}
function show(title, ...nodes) {
  $('#modalTitle').textContent = title
  body.replaceChildren(...nodes)
  bottom.replaceChildren()
  body.scrollTop = 0
  if (!modal.open) modal.showModal()
  else $('#close').focus()
}
function close() {
  modal.close()
}
$('#close').onclick = close
const date = (n) =>
  n
    ? new Date(n).toLocaleDateString('ru-RU', {
        day: 'numeric',
        month: 'short',
        ...(new Date(n).getFullYear() !== new Date().getFullYear()
          ? { year: 'numeric' }
          : {}),
      })
    : '—'
const count = (n) => n.toLocaleString('ru-RU')
let r,
  days = 0,
  exclude = [],
  current = 0,
  findings = []
const edits = new Map()
const names = {
  retire: 'Кандидат на удаление',
  workflow: 'Повторяющийся процесс',
  correction: 'Повторная правка',
  failure: 'Сбои инструментов',
  missed: 'Возможный пропуск',
  overlap: 'Пересечение скиллов',
}
const actions = {
  review: 'Проверить замену',
  append: 'Открыть дополнение',
  'SKILL.md': 'Открыть SKILL.md',
  'AGENTS.md': 'Открыть правило',
  description: 'Изменить описание',
  check: 'План диагностики',
}
const events = {
  asked: 'явная просьба',
  direct: 'событие skill',
  tool: 'вызов инструмента',
  error: 'ошибка',
  pending: 'не завершено',
}
async function post(payload) {
  let res
  try {
    res = await fetch('/scan', {
      method: 'POST',
      headers: { 'X-Key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch {
    throw Error('Нет соединения с локальным отчётом. Перезапустите его.')
  }
  if (!res.ok) throw Error('Ссылка недействительна. Откройте отчёт заново.')
  let buffer = '',
    last
  for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
    buffer += part
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      last = JSON.parse(line)
      if (last.error) throw Error(last.error)
    }
  }
  if (!last || last.phase) throw Error('Запрос прерван.')
  return last
}
const period = $('#period')
for (const d of [7, 30, 90, 0]) {
  const b = button(d ? d + ' дн.' : 'Всё время', () => {
    days = d
    scan()
  })
  b.dataset.value = d
  period.append(b)
}

$('#projects').onclick = () => {
  const boxes = r.projects.map((p) => {
    const b = el('input')
    b.type = 'checkbox'
    b.checked = !exclude.includes(p.id)
    const l = el('label', null, 'line')
    l.append(b, p.label)
    return l
  })
  show(
    'Проекты',
    note(
      'Фильтр меняет только статистику. Вернитесь ко всем проектам и периоду «Всё время», чтобы снова увидеть выводы.',
    ),
    ...boxes,
  )
  bottom.append(
    row(
      button('Выбрать все', () =>
        boxes.forEach((l) => (l.firstChild.checked = true)),
      ),
      button(
        'Применить',
        () => {
          exclude = boxes.flatMap((l, i) => (l.firstChild.checked ? [] : [i]))
          close()
          scan()
        },
        'primary',
      ),
    ),
  )
}
$('#info').onclick = () =>
  show(
    'Что вошло в отчёт',
    el(
      'p',
      'Прочитано диалогов: ' +
        r.total +
        '. В выборке с запросами или событиями скиллов: ' +
        r.dialogs +
        '. Успешные вызовы инструмента skill и отдельные события skill считаются загрузками. Ошибки и незавершённые попытки учитываются отдельно.',
    ),
    el(
      'p',
      'Запросов в основных диалогах: ' +
        r.requests +
        '. После отсева длинных и потенциально чувствительных фрагментов: ' +
        r.eligible +
        '. Всего завершённых попыток других инструментов: ' +
        r.operations +
        ', из них ошибок: ' +
        r.failures +
        '. Длительность и причины по этим числам определить нельзя.',
    ),
    ...(r.coverage
      ? [
          note(
            'Для анализа выбраны фрагменты из разных диалогов, в том числе соседние реплики и запросы с ошибками. Часть описаний и примеров могла не пройти фильтр или не поместиться в контекст. Смена фильтров не запускает повторный анализ.',
          ),
        ]
      : []),
    note(
      'Каталог отражает текущее состояние диска. Ноль загрузок за выбранный период не означает, что скилл бесполезен. Отчёт хранится в памяти и закрывается после 30 минут без запросов.',
    ),
  )
function coverage() {
  const span = r.first
    ? date(r.first) +
      (date(r.first) === date(r.last) ? '' : ' — ' + date(r.last))
    : 'Без событий'
  $('#stats').textContent = r.total
    ? [
        span,
        'Диалоги ' + count(r.dialogs) + ' из ' + count(r.total),
        'Загрузки ' + count(r.loads),
        'Проекты ' +
          (r.projects.length - exclude.length) +
          ' из ' +
          r.projects.length,
      ].join('   ·   ')
    : 'История пуста'
}
async function scan() {
  $('#content').hidden = true
  const progress = $('#progress')
  progress.hidden = false
  progress.textContent = 'Открываю отчёт…'
  const controls = document.querySelectorAll('header button')
  controls.forEach((b) => (b.disabled = true))
  for (const b of period.children)
    b.setAttribute('aria-pressed', String(+b.dataset.value === days))
  try {
    r = (await post({ days, exclude })).report
    const demo = r.mode === 'demo'
    $('#label').textContent = demo
      ? 'Демо · вымышленные данные'
      : r.mode === 'example'
        ? 'Синтетика · живая модель'
        : r.mode === 'json'
          ? 'Локальный экспорт'
          : 'Локально'
    $('#label').className = demo || r.mode === 'example' ? 'demo' : ''
    coverage()
    $('#projects').textContent = exclude.length
      ? 'Проекты (' + (r.projects.length - exclude.length) + ')'
      : 'Проекты'
    if (!r.filtered && !r.sample.audit && r.dialogs)
      r.stats.notes.push(
        'Проверка на удаление требует полной истории минимум за 30 дней.',
      )
    $('#notes').hidden = !r.stats.notes.length
    $('#notes').textContent = r.stats.notes.join(' ')
    current = 0
    findings = r.findings || []
    for (const f of findings) f.edited = edits.get(f.draft)
    renderReport()
    table()
    progress.hidden = true
    $('#content').hidden = false
  } catch (e) {
    progress.textContent = e.message
  } finally {
    controls.forEach((b) => (b.disabled = false))
    $('#projects').disabled = !r?.projects.length
  }
}
function name(id) {
  return r.skills.find((k) => k.ref === id)?.name || 'другой скилл'
}
function project(e) {
  return r.projects[+e.project.slice(1) - 1]?.label
}
function details(e) {
  const calls = new Map()
  for (const [id, event] of e.calls) {
    const text = name(id) + ' · ' + events[event]
    calls.set(text, (calls.get(text) || 0) + 1)
  }
  return [
    e.id,
    project(e),
    date(e.at),
    ...[...calls].map(([label, n]) => (n === 1 ? label : label + ' × ' + n)),
    ...Object.entries(e.tools).map(
      ([k, [n, x]]) => k + ' × ' + n + (x ? ' · ошибок ' + x : ''),
    ),
  ].join('   /   ')
}
function quote(meta, text) {
  const q = el('div', null, 'quote')
  q.append(el('small', meta), el('p', text || 'Текст запроса недоступен'))
  return q
}
function caption(f) {
  return f.kind === 'retire'
    ? 'Кандидат на удаление · ' + name(f.skills[0])
    : f.target === 'append'
      ? 'Дополнить ' + name(f.skills[0])
      : names[f.kind]
}
function pair(f) {
  const panel = el('div', null, 'pair')
  for (const [index, id] of f.skills.entries()) {
    const k = resultData().find((x) => x.id === id)
    const col = el('div')
    col.append(
      el('small', index ? 'Возможная замена' : 'Кандидат на удаление'),
      el('strong', name(id)),
      note('Загрузки ' + k.loads + ' · Диалоги ' + k.dialogs),
    )
    panel.append(col)
  }
  return panel
}
function sources(f) {
  const rows = f.ids.map((id) => resultData().find((x) => x.id === id))
  show(
    'Основания вывода',
    el('h3', f.title),
    note('Показаны фрагменты выборки. Номер диалога действует в этом отчёте.'),
    ...rows.map((e) =>
      quote(details(e) + ' / ' + e.chat + ' · запрос ' + e.order, e.text),
    ),
    ...f.skills.map((id) =>
      quote(name(id), resultData().find((x) => x.id === id)?.text),
    ),
  )
  bottom.append(button(actions[f.target], () => draft(f), 'primary'))
}
const resultData = () => [...r.sample.examples, ...r.sample.catalog]
function draft(f) {
  const area = el('textarea')
  area.value = f.edited ?? f.draft
  area.className = 'editor'
  area.setAttribute('aria-label', 'Текст для проверки')
  area.oninput = () => {
    edits.set(f.draft, area.value)
    f.edited = area.value
  }
  const filename =
    f.target === 'review'
      ? 'Проверка замены.txt'
      : f.target === 'append'
        ? 'Дополнение.md'
        : f.target === 'check'
          ? 'Проверка.txt'
          : f.target === 'description'
            ? 'description.txt'
            : f.target
  const status = el('small', '')
  status.setAttribute('role', 'status')
  show(
    f.target === 'review'
      ? 'Проверка перед удалением'
      : f.target === 'append'
        ? 'Дополнить ' + name(f.skills[0])
        : f.target === 'description'
          ? 'Описание · ' + name(f.skills[0])
          : filename,
    el('h3', f.title),
    note(
      f.kind === 'retire'
        ? 'Сравните оба скилла вручную. Отчёт не изменяет и не удаляет файлы.'
        : f.target === 'append'
          ? 'Это фрагмент для добавления в существующий SKILL.md. Проверьте его и сохраните остальные инструкции.'
          : 'Проверьте текст перед использованием. Ничего не устанавливается и не выполняется.',
    ),
    area,
  )
  if (f.kind === 'retire') {
    area.before(
      pair(f),
      ...f.skills.map((id) =>
        quote(name(id), resultData().find((e) => e.id === id).text),
      ),
      el('h3', 'План проверки'),
    )
    area.classList.add('plan')
  } else if (f.skills.length)
    area.before(
      quote(
        'Исходное описание',
        resultData().find((e) => e.id === f.skills[0]).text,
      ),
    )
  const copy = button('Копировать', async () => {
    try {
      await navigator.clipboard.writeText(area.value)
      status.textContent = 'Скопировано'
    } catch {
      area.select()
      status.textContent = 'Скопируйте выделенный текст'
    }
  })
  const download = button(
    'Скачать',
    () => {
      const a = el('a')
      a.href = URL.createObjectURL(
        new Blob([area.value], { type: 'text/plain;charset=utf-8' }),
      )
      a.download = filename
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    },
    'primary',
  )
  bottom.append(row(status, copy, download))
}
function renderReport() {
  const box = $('#report'),
    demo = r.mode === 'demo'
  box.replaceChildren()
  if (r.filtered) {
    box.append(
      row(
        note('Фильтры применены к статистике.'),
        button(
          'Вернуться к полному отчёту',
          () => {
            days = 0
            exclude = []
            scan()
          },
          'link',
        ),
      ),
    )
    box.firstChild.classList.add('intro')
    return
  }
  const label = demo
    ? 'Пример · без запроса к модели'
    : r.model
      ? r.model +
        (r.coverage
          ? ' · Фрагменты ' +
            r.coverage.examples +
            ' из ' +
            r.requests +
            ' · Описания ' +
            r.coverage.catalog +
            ' из ' +
            r.skills.length
          : '')
      : 'Локальная статистика'
  const intro = row(
    el(
      'h2',
      'Ревизия скиллов' + (findings.length ? ' · ' + findings.length : ''),
    ),
    el('small', label),
  )
  intro.classList.add('intro')
  box.append(intro)
  if (r.rejected)
    box.append(
      note('Отклонено при проверке оснований и формата: ' + r.rejected),
    )
  if (!findings.length) {
    const area = el('div', null, 'blank')
    const title = r.error
      ? 'Анализ не завершён'
      : !r.dialogs
        ? 'В истории нет диалогов'
        : r.eligible < 2
          ? 'Мало подходящих запросов'
          : r.model || demo
            ? 'Подтверждённых рекомендаций нет'
            : 'Загрузки за выбранный период'
    area.append(
      el('h3', title),
      note(
        r.error ||
          (!r.dialogs
            ? 'Проверьте источник данных или вернитесь после первых диалогов.'
            : r.eligible < 2
              ? 'Нужны хотя бы два коротких запроса без кода и чувствительных данных.'
              : r.model || demo
                ? 'В этой выборке недостаточно оснований для изменения скиллов.'
                : 'Для анализа введите /51 в чате OpenCode.'),
      ),
    )
    box.append(area)
    return
  }
  const list = el('div', null, 'list'),
    detail = el('article')
  function choose(i) {
    current = i

    for (const [j, b] of [...list.children].entries())
      b.setAttribute('aria-pressed', String(i === j))
    const f = findings[i],
      e = resultData().find((x) => x.id === f.ids[0])
    const src = button(
      'Все примеры (' + f.ids.length + ')',
      () => sources(f),
      'link',
    )
    detail.replaceChildren(
      ...(f.kind === 'retire' ? [pair(f)] : [el('h3', f.title)]),
      ...(f.target === 'append'
        ? [el('strong', 'Дополнение для ' + name(f.skills[0]))]
        : []),
      el('p', f.why),
      quote(details(e), e.text),
      row(
        button(actions[f.target], () => draft(f), 'primary'),
        src,
      ),
    )
  }
  findings.forEach((f, i) => {
    const b = button(null, () => choose(i))
    b.setAttribute('aria-label', caption(f) + '. ' + f.title)
    b.append(el('small', caption(f)), el('span', f.title))
    list.append(b)
  })
  const spread = el('div', null, 'spread')
  spread.append(list, detail)
  if (findings.length === 1) {
    box.append(detail)
    intro.firstChild.textContent = caption(findings[0])
  } else box.append(spread)
  choose(current)
}
function skill(k) {
  show(
    k.name,
    note(k.desc || 'В каталоге нет описания.'),
    el(
      'p',
      'Загрузки: ' +
        k.count +
        ' · Диалоги: ' +
        k.dialogs +
        ' · Ошибки: ' +
        k.errors +
        ' · Не завершено: ' +
        k.pending,
    ),
    note(
      'Явных запросов на загрузку: ' +
        k.asked +
        '. Событий skill: ' +
        k.direct +
        '. Остальные — вызовы инструмента без явного признака.',
    ),
    note(
      [
        k.scope,
        k.size ? k.size + ' байт' : '',
        k.copies > 1 ? 'Копий в каталоге: ' + k.copies : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ),
    el(
      'h3',
      k.examples.length ? 'Последние события' : 'Событий за этот период нет',
    ),
    ...k.examples.map((e) =>
      quote([date(e.at), e.project, events[e.kind]].join(' / '), e.prompt),
    ),
  )
}
function table() {
  $('.inventory').hidden = !r.skills.length
  const q = $('#search').value.toLowerCase().trim()
  const list = r.skills.filter(
    (k) =>
      (!$('#unused').checked || !k.count) &&
      [k.name, k.desc, k.display].join(' ').toLowerCase().includes(q),
  )
  const tbody = $('tbody')
  tbody.replaceChildren()
  $('#amount').textContent = list.length
  for (const k of list) {
    const tr = el('tr'),
      first = el('td')
    first.append(button(k.name, () => skill(k), 'skill'))
    tr.append(
      first,
      el('td', count(k.count)),
      el('td', count(k.dialogs)),
      el('td', k.errors || '—'),
      el('td', date(k.last)),
      el('td', '›'),
    )
    tr.onclick = (e) => {
      if (e.target.tagName !== 'BUTTON') skill(k)
    }
    tbody.append(tr)
  }
  $('#empty').hidden = !!list.length
  $('#empty').textContent = r.skills.length
    ? 'Совпадений нет. Измените поиск или фильтр.'
    : 'Нет данных о скиллах.'
}
for (const input of [$('#search'), $('#unused')]) input.oninput = table
scan()
