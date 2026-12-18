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
let pending
function close() {
  pending?.abort()
  modal.close()
}
$('#close').onclick = close
modal.oncancel = () => pending?.abort()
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
  page = 0,
  current = 0,
  findings = [],
  result,
  selection,
  model,
  models = [],
  preview,
  version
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
async function post(route, payload, onEvent = () => {}, signal) {
  let res
  try {
    res = await fetch('/' + route, {
      method: 'POST',
      headers: { 'X-Key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ version, ...payload }),
      signal,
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
      if (last.phase) onEvent(last)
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
$('#refresh').onclick = () => scan(true)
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
      'Отметьте проекты для отчёта. Фильтры действуют после локального чтения. Смена фильтров сбросит выводы и правки.',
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
async function scan(refresh = false, part = 0, shelf = 0) {
  if (refresh) exclude = []
  $('#content').hidden = true
  const progress = $('#progress')
  progress.hidden = false
  progress.textContent = 'Читаю историю…'
  const controls = document.querySelectorAll('header button')
  controls.forEach((b) => (b.disabled = true))
  for (const b of period.children)
    b.setAttribute('aria-pressed', String(+b.dataset.value === days))
  try {
    r = (
      await post('scan', { days, exclude, refresh, part, shelf }, (e) => {
        progress.textContent =
          e.phase +
          ' · Диалоги ' +
          e.read +
          ' · Загрузки ' +
          e.loads +
          '   ' +
          e.first.map(([k, n]) => k + ' ' + n).join('   ')
      })
    ).report
    version = r.version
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
    $('#notes').hidden = !r.stats.notes.length
    $('#notes').textContent = r.stats.notes.join(' ')
    selection = [...r.sample.examples, ...r.sample.catalog].map(
      ({ id, text }) => ({ id, text, checked: true }),
    )
    preview = null
    current = 0
    findings = r.findings || []
    result = demo ? 'Пример отчёта · без запроса к модели' : null
    page = 0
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
let sent
const resultData = () =>
  r.mode === 'demo' ? [...r.sample.examples, ...r.sample.catalog] : sent
function draft(f) {
  const area = el('textarea')
  area.value = f.edited ?? f.draft
  area.className = 'editor'
  area.setAttribute('aria-label', 'Текст для проверки')
  area.oninput = () => {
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
  const intro = row(
    el(
      'h2',
      'Ревизия скиллов' + (findings.length ? ' · ' + findings.length : ''),
    ),
    el('small', result || 'Локально до отправки'),
  )
  intro.classList.add('intro')
  if (!demo && result)
    intro.append(button('Новый анализ', () => review(), 'link'))
  if (
    result &&
    !findings.some((f) => f.kind === 'retire') &&
    r.sample.audit &&
    findings.length
  )
    intro.append(el('small', 'В выборке нет подтверждённой замены'))
  box.append(intro)
  if (!findings.length) {
    const area = el('div', null, 'blank')
    const enough = r.eligible >= 2
    const title = result
      ? 'В этой выборке нет подтверждённых выводов'
      : !r.dialogs
        ? 'В выборке нет диалогов'
        : !enough
          ? 'Пока мало подходящих запросов'
          : 'Какие скиллы можно убрать или доработать?'
    area.append(el('h3', title))
    area.append(
      note(
        result
          ? 'Попробуйте другой период или проект.'
          : !r.dialogs
            ? 'Смените период или проверьте источник данных.'
            : !enough
              ? 'Нужны хотя бы два коротких запроса без кода и чувствительных данных. По небольшой истории рано судить о пользе скилла.'
              : 'OpenCode сравнит описания и реальные загрузки. Сначала проверит дубликаты, затем предложит, что улучшить в уже установленных скиллах. Вы сами выбираете модель и фрагменты.',
      ),
    )
    if (!r.sample.audit && enough && !demo)
      area.append(
        note(
          'Для проверки на удаление нужны все проекты и период «Всё время» с охватом хотя бы 30 дней без ошибок чтения.',
        ),
      )
    if (!demo && enough && !result)
      area.append(button('Проверить выборку для ИИ', () => review(), 'primary'))
    box.append(area)
    return
  }
  const list = el('div', null, 'list'),
    detail = el('article')
  function choose(i) {
    current = i
    selectFinding.value = String(i)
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
  const selectFinding = select(
    'Выводы отчёта',
    findings.map((f, i) => [
      i,
      i + 1 + ' / ' + findings.length + ' · ' + caption(f),
    ]),
    0,
    (id) => choose(+id),
  )
  selectFinding.className = 'compact-list'
  spread.append(list, selectFinding, detail)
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
  for (const k of list.slice(page * 10, page * 10 + 10)) {
    const tr = el('tr'),
      first = el('td')
    first.append(button(k.name, () => skill(k), 'skill'))
    tr.append(
      first,
      el('td', count(k.count)),
      el('td', count(k.dialogs)),
      el('td', k.errors || '—', 'wide'),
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
  const pager = $('#pager')
  pager.replaceChildren()
  if (list.length > 10) {
    const back = button('Назад', () => {
        page--
        table()
      }),
      next = button('Далее', () => {
        page++
        table()
      })
    back.disabled = !page
    next.disabled = (page + 1) * 10 >= list.length
    pager.append(
      el('small', page + 1 + ' из ' + Math.ceil(list.length / 10)),
      back,
      next,
    )
  }
}
for (const input of [$('#search'), $('#unused')])
  input.oninput = () => {
    page = 0
    table()
  }

function select(label, choices, value, change) {
  const sel = el('select')
  sel.setAttribute('aria-label', label)
  for (const [id, title] of choices) sel.add(new Option(title, String(id)))
  sel.value = String(value)
  sel.onchange = () => change(sel.value)
  return sel
}
function picked() {
  return selection
    .filter((x) => x.checked)
    .map(({ id, text }) => ({ id, text }))
}
function review(tab = 'E') {
  const { examples, catalog, part, pages, shelf, shelves, available } = r.sample
  const records = tab === 'E' ? examples : catalog
  const lines = el('div'),
    status = el('small')
  const hint = el('p', null, 'notice')
  const next = button('К выбору модели', confirm, 'primary')
  function change() {
    const n = picked().filter((x) => x.id.startsWith('E')).length
    status.textContent = 'Запросы ' + n + ' · описания ' + (picked().length - n)
    const bad = picked().some((x) => x.text.trim().length < 6)
    next.disabled = n < 2 || bad
    hint.textContent = bad
      ? 'Слишком короткий текст. Снимите отметку или дополните.'
      : n < 2
        ? 'Отметьте хотя бы два запроса.'
        : ''
    hint.hidden = !hint.textContent
  }
  const master = el('input')
  master.type = 'checkbox'
  const all = el('label', null, 'line')
  all.append(master, 'Отметить всё на странице')
  function update() {
    const inputs = [...lines.querySelectorAll('input')]
    master.checked = inputs.every((x) => x.checked)
    master.indeterminate = !master.checked && inputs.some((x) => x.checked)
    change()
  }
  master.onchange = () => {
    const checked = master.checked
    for (const b of lines.querySelectorAll('input')) {
      b.checked = checked
      b.onchange()
    }
  }
  function swap(a, b) {
    if (
      window.confirm(
        'Сменить выборку? Правки и выводы текущего отчёта будут сброшены.',
      )
    ) {
      close()
      scan(false, a, b).then(() => {
        if (!$('#content').hidden) review(tab)
      })
    }
  }
  const tabs = row(
    button('Запросы (' + examples.length + ')', () => review('E')),
    button('Описания (' + catalog.length + ')', () => review('S')),
  )
  tabs.children[0].setAttribute('aria-pressed', String(tab === 'E'))
  tabs.children[1].setAttribute('aria-pressed', String(tab === 'S'))
  if (!catalog.length) tabs.children[1].disabled = true
  if (tab === 'E' && pages > 1)
    tabs.append(
      select(
        'Набор запросов',
        Array.from({ length: pages }, (_, i) => [
          i,
          i
            ? 'По дате · ' +
              (1 + (i - 1) * 48) +
              '–' +
              Math.min(i * 48, r.eligible)
            : 'Обзор периода',
        ]),
        part,
        (a) => swap(+a, shelf),
      ),
    )
  else if (tab === 'S' && shelves > 1)
    tabs.append(
      select(
        'Страница описаний',
        Array.from({ length: shelves }, (_, i) => [
          i,
          'Описания ' + (i * 24 + 1) + '–' + Math.min(available, (i + 1) * 24),
        ]),
        shelf,
        (b) => swap(part, +b),
      ),
    )
  for (const rec of records) {
    const item = selection.find((x) => x.id === rec.id)
    const line = el('div', null, 'snippet')
    const check = el('input')
    check.type = 'checkbox'
    check.checked = item.checked
    const label = el('label', null, 'line')
    label.append(
      check,
      tab === 'E'
        ? details(rec)
        : rec.id +
            ' / ' +
            name(rec.id) +
            ' · загрузки ' +
            rec.loads +
            ' · ошибки ' +
            rec.errors,
    )
    const input = el('textarea')
    input.value = item.text
    input.rows = 2
    input.disabled = !item.checked
    input.maxLength = tab === 'E' ? 360 : 420
    input.setAttribute('aria-label', 'Текст ' + rec.id)
    input.oninput = () => {
      item.text = input.value.trim()
      change()
    }
    check.onchange = () => {
      item.checked = check.checked
      input.disabled = !item.checked
      update()
    }
    line.append(label, input)
    lines.append(line)
  }
  show(
    'Проверка выборки',
    note($('#stats').textContent),
    el(
      'p',
      'Выберите и отредактируйте тексты. Уберите имена и закрытые сведения. Вместо подписей проектов и скиллов отправим коды. В самом тексте они могут остаться.',
    ),
    note(
      'Доступно запросов: ' +
        r.eligible +
        ' из ' +
        r.requests +
        '. Описаний: ' +
        available +
        ' из ' +
        r.skills.length +
        '. Обзор берёт до 48 фрагментов, включая соседние просьбы, ошибки и недавние диалоги. Вкладки позволяют сменить набор.',
    ),
    tabs,
    all,
    lines,
  )
  bottom.append(hint, row(status, next))
  update()
}
function runTask(fn, failed) {
  const ctrl = new AbortController()
  pending = ctrl
  return fn(ctrl.signal)
    .catch((e) => {
      if (!ctrl.signal.aborted) failed(e.message)
    })
    .finally(() => {
      if (pending === ctrl) pending = null
    })
}
function confirm() {
  const status = el('p', 'Проверяю фрагменты…')
  status.setAttribute('role', 'status')
  const controls = el('div')
  const raw = el('details')
  raw.append(el('summary', 'Полный текст запроса'), el('pre'))
  const back = button('Изменить', () => {
    pending?.abort()
    review()
  })
  const submit = button('Отправить в OpenCode', generate, 'primary')
  const volume = el('small')
  const error = el('p', null, 'notice')
  error.hidden = true
  const reload = button('Загрузить модели', loadModels)
  function draw() {
    const index = models.findIndex(
      (x) => x.id === model?.id && x.providerID === model?.providerID,
    )
    const m = models[index]
    const sel = select(
      'Модель OpenCode',
      [
        [-1, 'Выберите провайдера и модель'],
        ...models.map((x, i) => [i, x.providerID + '/' + x.id]),
      ],
      index,
      (id) => {
        const v = models[+id]
        model = v
          ? { id: v.id, providerID: v.providerID, variant: v.suggested }
          : null
        draw()
      },
    )
    controls.replaceChildren(sel)
    if (m) {
      if (m.suggested)
        controls.append(
          el(
            'p',
            'Запросим #' +
              m.suggested +
              ' · ' +
              (m.level === m.suggested ? '' : m.level + ' · ') +
              'максимум по каталогу модели.',
          ),
        )
      else if (m.variants.length) {
        controls.append(
          note('Уровни нельзя надёжно сравнить. Выберите вариант сами.'),
          select(
            'Вариант модели',
            [['', 'Выберите вариант'], ...m.variants.map((x) => [x, '#' + x])],
            model.variant || '',
            (id) => {
              model.variant = id
              draw()
            },
          ),
        )
      } else
        controls.append(
          note(
            'Уровни не объявлены. Запрос будет без варианта, с настройками провайдера.',
          ),
        )
    }
    submit.disabled =
      !m ||
      !preview ||
      !!(m.variants.length && !m.variants.includes(model.variant))
  }
  function loadModels() {
    status.textContent = 'Читаю каталог OpenCode…'
    reload.disabled = true
    submit.disabled = true
    error.hidden = true
    runTask(
      async (signal) => {
        const data = await post('models', {}, () => {}, signal)
        if (signal.aborted) return
        models = data.models
        model = null
        status.textContent =
          'Нет нужной модели? Проверьте /connect и глобальную конфигурацию.'
        reload.disabled = false
        reload.textContent = 'Обновить список'
        draw()
      },
      (msg) => {
        status.textContent = msg
        reload.disabled = false
      },
    )
  }
  function generate() {
    const task = crypto.randomUUID()
    const cancel = button('Отменить', async () => {
      cancel.disabled = true
      const original = pending
      original?.abort()
      await post('cancel', { task }).catch(() => {})
      if (!modal.open || (pending && pending !== original)) return
      confirm()
      body.prepend(
        note(
          'Ожидание остановлено. Уже принятый запрос может тарифицироваться.',
        ),
      )
    })
    const phase = el('h3', 'Подключаюсь к OpenCode')
    phase.setAttribute('role', 'status')
    const label =
      model.providerID +
      '/' +
      model.id +
      (model.variant ? '#' + model.variant : '')
    const duration = note('')
    show('Анализ', phase, el('p', label), note(volume.textContent), duration)
    bottom.append(cancel)
    const start = Date.now()
    const timer = setInterval(
      () =>
        (duration.textContent =
          'Прошло ' +
          Math.round((Date.now() - start) / 1000) +
          ' с · лимит 180 с'),
      500,
    )
    runTask(
      async (signal) => {
        const response = await post(
          'run',
          { task, selection: picked(), model, digest: preview.digest },
          (e) => (phase.textContent = e.phase),
          signal,
        )
        if (signal.aborted) return
        sent = picked().map((item) => ({
          ...[...r.sample.examples, ...r.sample.catalog].find(
            (x) => x.id === item.id,
          ),
          text: item.text,
        }))
        findings = response.findings
        current = 0
        result =
          'Запрошено: ' +
          label +
          ' · фрагменты ' +
          sent.filter((x) => x.chat).length +
          (response.rejected ? ' · отклонено ' + response.rejected : '')
        modal.close()
        renderReport()
        $('#report').scrollIntoView({ block: 'nearest' })
      },
      (msg) => {
        show(
          'Анализ не завершён',
          el('p', msg),
          note(
            'Локальные данные сохранены. Повторная отправка может стоить токенов.',
          ),
        )
        bottom.append(
          row(
            button('К выборке', () => review()),
            button('Проверить и повторить', confirm, 'primary'),
          ),
        )
      },
    ).finally(() => clearInterval(timer))
  }
  show(
    'Запрос в OpenCode',
    el('h3', 'Один запрос к выбранной модели'),
    volume,
    el(
      'p',
      'Провайдер получит текст ниже и может хранить его. Запрос расходует токены. OpenCode не создаёт чат. Фактический уровень рассуждения проверить у провайдера нельзя.',
    ),
    raw,
    el('hr'),
    controls,
    status,
    reload,
    error,
  )
  submit.disabled = true
  reload.disabled = true
  bottom.append(row(back, submit))
  preview = null
  runTask(
    async (signal) => {
      preview = await post('preview', { selection: picked() }, () => {}, signal)
      if (signal.aborted) return
      raw.lastChild.textContent = preview.prompt
      volume.textContent =
        'Фрагменты ' +
        picked().filter((x) => x.id[0] === 'E').length +
        ' · описания ' +
        picked().filter((x) => x.id[0] === 'S').length +
        ' · символы ' +
        count(preview.prompt.length)
      reload.disabled = false
      status.textContent =
        'OpenCode может обратиться к сервисам за списком моделей. Текст пока не отправляется.'
      if (models.length) {
        draw()
        status.textContent = 'Проверим доступность ещё раз перед отправкой.'
        reload.textContent = 'Обновить список'
      }
    },
    (msg) => {
      status.textContent = msg
      error.hidden = false
      error.textContent =
        'Исключите команды, код, пути и секреты. При большом объёме выберите меньше фрагментов.'
    },
  )
}
scan()
