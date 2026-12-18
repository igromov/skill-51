const $ = (s) => document.querySelector(s)
const key = location.hash.slice(1)
history.replaceState(null, '', location.pathname)
const paths = {
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  back: 'M20 12H4m6-6-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  check: 'M4 12l5 5L20 6',
  close: 'M6 6l12 12M18 6 6 18',
  search: 'M18 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 5 6',
  chats: 'M5 4h14q2 0 2 2v10q0 2-2 2H9l-5 3V6q0-2 1-2m4 5h7m-7 4h4',
  ai: 'M6 4h12q2 0 2 2v12q0 2-2 2H6q-2 0-2-2V6q0-2 2-2M9 9v6m3-8v10m3-7v4',
  source:
    'M4 6c0-4 16-4 16 0s-16 4-16 0m0 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0',
  calendar:
    'M6 5h12q2 0 2 2v11q0 2-2 2H6q-2 0-2-2V7q0-2 2-2m2-2v4m8-4v4M4 10h16',
  folder: 'M3 6q0-1 1-1h5l3 3h8q1 0 1 1v9q0 1-1 1H4q-1 0-1-1z',
  load: 'M5 14v4q0 2 2 2h10q2 0 2-2v-4M12 3v12m-5-5 5 5 5-5',
  copy: 'M9 8h10q1 0 1 1v10q0 1-1 1H9q-1 0-1-1V9q0-1 1-1m6-4H5q-1 0-1 1v10',
  compare: 'M3 8h17l-4-4M21 16H4l4 4',
  add: 'M12 5v14M5 12h14',
  edit: 'M4 16l12-12 4 4L8 20H4zM13 7l4 4M14 20h6',
  rule: 'M5 4h14v16l-7-4-7 4z',
  alert: 'M12 3 2 20h20zM12 9v4m0 3v.1',
  list: 'M4 6h2M4 12h2M4 18h2M10 6h10M10 12h10M10 18h10',
}
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const s = document.createElementNS(ns, 'svg'),
    p = document.createElementNS(ns, 'path')
  s.setAttribute('viewBox', '0 0 24 24')
  s.setAttribute('aria-hidden', 'true')
  p.setAttribute('d', paths[name])
  s.append(p)
  return s
}
function el(tag, cls, ...kids) {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  e.append(...kids.filter((x) => x != null && x !== false))
  return e
}
const div = (cls, ...nodes) => el('div', cls, ...nodes)
const line = (...nodes) => div('line', ...nodes)
const span = (text, cls) => el('span', cls, text)
const note = (t) => el('p', 'muted', t)
const tag = (t, cls = '') => span(t, 'tag ' + cls)
const small = (t) => el('small', '', t)
const strong = (t) => el('strong', '', t)
function btn(cls, fn, ...nodes) {
  const b = el('button', cls, ...nodes)
  b.onclick = fn
  return b
}
const link = (text, fn) => btn('link', fn, text)
const count = (x) => (x || 0).toLocaleString('ru-RU')
const plural = (n, one, two, many) =>
  count(n) +
  ' ' +
  (n % 100 >= 11 && n % 100 < 15
    ? many
    : n % 10 === 1
      ? one
      : n % 10 >= 2 && n % 10 <= 4
        ? two
        : many)
const dialogs = (n) => plural(n, 'диалог', 'диалога', 'диалогов')
const loads = (n) => plural(n, 'загрузка', 'загрузки', 'загрузок')
const when = (ms, year = false) =>
  ms
    ? new Date(ms)
        .toLocaleDateString('ru-RU', {
          day: 'numeric',
          month: 'short',
          ...(year || new Date(ms).getFullYear() !== new Date().getFullYear()
            ? { year: 'numeric' }
            : {}),
        })
        .replace(' г.', '')
    : '—'
const time = (ms) =>
  ms
    ? new Date(ms).toLocaleTimeString('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—'
function spanDates(start, end) {
  if (!start) return 'Нет событий'
  return when(start) === when(end)
    ? when(end, true)
    : when(start) + ' – ' + when(end, true)
}
function compact(t, n) {
  const s = t?.replace(/\s+/g, ' ').trim() || ''
  if (s.length <= n) return s
  const part = s.slice(0, n)
  return (
    part.slice(
      0,
      part.lastIndexOf(' ') > n * 0.65 ? part.lastIndexOf(' ') : n,
    ) + '…'
  )
}
function prose(t, n = 200) {
  const short = compact(t, n)
  if (!t || short === t.trim() || short === t.replace(/\s+/g, ' ').trim())
    return el('p', '', short)
  const p = el('p', '', span(short))
  const toggle = link('Ещё', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true'
    p.firstChild.textContent = open ? t : short
    toggle.textContent = open ? 'Свернуть' : 'Ещё'
    toggle.setAttribute('aria-expanded', String(open))
  })
  toggle.setAttribute('aria-expanded', 'false')
  p.append(' ', toggle)
  return p
}
const sourceLabels = {
  local: 'OpenCode · локальная база',
  archive: 'Архив · opencode.db',
  json: 'Экспорт · JSON',
  demo: 'Демо · вымышленные данные',
}
const eventNames = {
  asked: 'По просьбе',
  direct: 'Событие skill',
  tool: 'Вызов инструмента',
  error: 'Ошибка',
  pending: 'Не завершено',
}
const statusNames = { all: 'Все', idle: 'Без загрузок', fail: 'Ошибки' }
const actions = {
  review: 'План проверки',
  append: 'Открыть правку',
  description: 'Изменить описание',
  'AGENTS.md': 'Открыть правило',
  'SKILL.md': 'Открыть SKILL.md',
  check: 'План диагностики',
}
const actionType = {
  review: 'Проверить замену',
  append: 'Дополнить инструкцию',
  description: 'Уточнить описание',
  'AGENTS.md': 'Добавить правило',
  'SKILL.md': 'Создать скилл',
  check: 'Проверить сбой',
}
const actionIcon = {
  review: 'compare',
  append: 'add',
  description: 'edit',
  'AGENTS.md': 'rule',
  'SKILL.md': 'add',
  check: 'alert',
}
let full,
  r,
  selected = 0,
  status = 'all',
  sortKey = 'count',
  ascending = false
let days = 0,
  exclude = [],
  requestNo = 0
const aliases = new Map()
const label = (id) =>
  aliases.get(id) || full.projects[id]?.label || 'Без проекта'
const project = (e) => label(Number(e.project.slice(1)) - 1)
const skillRef = (id) => full.skills.find((s) => s.ref === id)
const current = (id) => skillRef(id)?.name || 'Скилл вне выборки'
const example = (id) => full.sample.examples.find((e) => e.id === id)
const selectedChats = () => new Set(full.coverage?.chats || [])
const readCount = (read, found) =>
  'Прочитано диалогов ' + count(read) + ' из ' + count(found)
const excerptCount = (n) => plural(n, 'фрагмент', 'фрагмента', 'фрагментов')
const demo = () => full.mode === 'demo'
const archive = () => full.stats.source === 'archive'
function scopeText(k) {
  if (!k) return ''
  if (k.origin === 'history')
    return archive() ? 'Только в архиве' : 'Только в истории'
  if (k.origin === 'project')
    return k.projectRef
      ? label(Number(k.projectRef.slice(1)) - 1)
      : k.scope || 'Проект'
  if (k.origin === 'demo') return 'Демо'
  return 'Глобальный'
}
function progress(e) {
  const waiting = ['model', 'connect', 'validate'].includes(e.stage)
  $('#phase').textContent = e.phase
  $('#stage').textContent = waiting
    ? 'История прочитана · ИИ'
    : 'Локальный анализ'
  $('#meter').hidden = waiting
  if (e.found) {
    $('#meter').max = e.found
    $('#meter').value = e.read
  }
  $('#figures').textContent = [
    e.found != null ? readCount(e.read, e.found) : dialogs(e.read),
    loads(e.loads),
    e.skipped ? 'Пропущено ' + count(e.skipped) : '',
  ]
    .filter(Boolean)
    .join('   ·   ')
  const data = $('#first')
  data.replaceChildren()
  if (waiting && e.examples)
    data.append(
      note(
        'В запросе к модели — ' +
          excerptCount(e.examples) +
          ' (' +
          dialogs(e.dialogs) +
          ').',
      ),
    )
  if (e.first?.length) {
    data.append(
      el('h3', '', 'Чаще загружались'),
      ...e.first.map(([name, n]) =>
        line(el('code', '', name), strong(count(n))),
      ),
    )
  }
}
async function post(route, payload) {
  let response
  try {
    response = await fetch('/' + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Key': key },
      body: JSON.stringify(payload),
    })
  } catch {
    throw Error(
      'Соединение с локальной программой прервано. Откройте отчёт заново.',
    )
  }
  if (!response.ok)
    throw Error('Ссылка больше не действует. Запустите отчёт заново.')
  let text = '',
    result
  for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
    text += part
    const rows = text.split('\n')
    text = rows.pop()
    for (const raw of rows) {
      const x = JSON.parse(raw)
      if (x.error) throw Error(x.error)
      if (x.phase) progress(x)
      else result = x
    }
  }
  if (!result)
    throw Error('Отчёт не получен. Проверьте подключение к локальному серверу.')
  return result
}
async function detail(kind, key, filtered = false) {
  return (
    await post('detail', {
      days: filtered ? days : 0,
      exclude: filtered ? exclude : [],
      kind,
      key,
    })
  ).detail
}
const modal = $('#modal'),
  body = $('#body'),
  bottom = $('#bottom')
const stack = []
let version = 0
function show(title, children, foot = [], wide = false) {
  if (modal.open)
    stack.push({
      title: $('#modalTitle').textContent,
      children: [...body.children],
      foot: [...bottom.children],
      wide: modal.classList.contains('wide'),
      top: body.scrollTop,
      focus: document.activeElement,
    })
  $('#modalTitle').textContent = title
  modal.classList.toggle('wide', wide)
  $('#back').hidden = !stack.length
  body.replaceChildren(...children)
  bottom.replaceChildren(...foot)
  if (!modal.open) modal.showModal()
  body.scrollTop = 0
  $('#close').focus({ preventScroll: true })
  return ++version
}
function back() {
  if (!stack.length) {
    modal.close()
    return
  }
  const p = stack.pop()
  $('#modalTitle').textContent = p.title
  modal.classList.toggle('wide', p.wide)
  $('#back').hidden = !stack.length
  body.replaceChildren(...p.children)
  bottom.replaceChildren(...p.foot)
  body.scrollTop = p.top
  p.focus?.focus({ preventScroll: true })
  version++
}
$('#back').append(icon('back'))
$('#back').onclick = back
$('#close').append(icon('close'))
$('#close').onclick = () => modal.close()
modal.onclose = () => {
  stack.length = 0
  version++
}
modal.oncancel = (e) => {
  e.preventDefault()
  back()
}
modal.onclick = (e) => {
  if (e.target === modal && e.clientX < modal.getBoundingClientRect().left)
    modal.close()
}
function loading(title, load, wide = false) {
  const v = show(title, [note('Загружаю…')], [], wide)
  load(() => v === version && modal.open).catch((err) => {
    if (v === version) body.replaceChildren(note(err.message))
  })
}
function searchBox(placeholder) {
  const input = el('input')
  input.type = 'search'
  input.placeholder = placeholder
  input.setAttribute('aria-label', placeholder)
  return { input, box: el('label', 'search', icon('search'), input) }
}
function segment(options, initial, change) {
  const area = div('segment')
  for (const [id, title] of options) {
    const b = btn(
      '',
      () => {
        for (const x of b.parentElement.children)
          x.setAttribute('aria-pressed', String(x === b))
        change(id)
      },
      title,
    )
    b.setAttribute('aria-pressed', String(id === initial))
    area.append(b)
  }
  return area
}

function showChat(chat, order) {
  loading('Диалог', async (active) => {
    const d = await detail('chat', chat)
    if (!active()) return
    const title = el('h3', 'subject', d.title)
    const meta = line(
      tag(label(d.project)),
      small(when(d.at, true)),
      small(d.format),
      d.child && tag('Вложенный'),
      selectedChats().has(chat) && tag('В запросе к ИИ', 'green'),
    )
    const intro = note(
      'Здесь только ваши запросы и вызовы скиллов. Пути, ссылки и похожие на секреты строки заменены метками.',
    )
    const included = new Set(
      (full.coverage?.turns || [])
        .filter(([id]) => id === chat)
        .map(([, n]) => n),
    )
    const feed = div('timeline')
    let anchor
    for (const e of d.lines) {
      const n = div('moment')
      if (e.kind === 'user') {
        n.append(
          line(
            small(time(e.at)),
            strong('Запрос ' + e.order),
            included.has(e.order) && tag('В запросе к ИИ', 'green'),
          ),
          prose(e.text, 500),
        )
        if (e.truncated) n.append(small('Показаны первые 3 000 символов.'))
      } else {
        n.classList.add('event')
        n.append(
          small(time(e.at)),
          el('code', '', e.name),
          tag(eventNames[e.kind], e.kind === 'error' ? 'amber' : ''),
        )
      }
      if (e.order === order) {
        anchor ??= n
        n.classList.add('focus')
      }
      feed.append(n)
    }
    if (!d.lines.length)
      feed.append(
        note(
          d.unreadable
            ? 'Не удалось прочитать данные диалога.'
            : d.ignored
              ? 'Собственные запросы /51 пропущены.'
              : 'В этом диалоге нет распознанных запросов или загрузок.',
        ),
      )
    body.replaceChildren(title, meta, intro, feed)
    if (d.bad) body.prepend(div('warn', 'Часть записей не удалось разобрать.'))
    if (anchor && anchor.offsetTop > body.clientHeight - 155)
      body.scrollTop = Math.max(0, anchor.offsetTop - 90)
  })
}
function scope() {
  loading(
    'Источник и охват',
    async (active) => {
      const rows = await detail('directory')
      if (!active()) return
      const st = full.stats
      const sent = selectedChats()
      const summary = div(
        'scopeGrid',
        div(
          '',
          small('Прочитано локально'),
          strong(count(st.read) + ' из ' + count(st.found)),
          note(
            plural(st.messages, 'сообщение', 'сообщения', 'сообщений') +
              ' · ' +
              loads(full.loads),
          ),
        ),
        div(
          '',
          small('Диалоги с примерами для ИИ'),
          strong(
            full.coverage
              ? count(sent.size) + ' из ' + count(full.eligibleDialogs)
              : 'Без отправки',
          ),
          note(
            full.coverage
              ? excerptCount(full.coverage.examples) +
                  ' · описаний ' +
                  count(full.coverage.catalog) +
                  ' из ' +
                  count(full.coverage.eligibleCatalog)
              : demo()
                ? 'Вымышленный пример'
                : 'Локальный отчёт',
          ),
        ),
      )
      const notes = el(
        'details',
        'explain',
        el('summary', '', 'Как считали и что скрыто'),
      )
      notes.append(
        note(
          'Найдено записей — ' +
            count(st.records) +
            '. Совпадений по ID — ' +
            count(st.duplicates) +
            '. Диалогов без распознанных событий — ' +
            count(st.empty) +
            '. Вложенных — ' +
            count(st.children) +
            '. Неполных — ' +
            count(st.partial) +
            '. Не прочитано — ' +
            count(st.skipped) +
            '.',
        ),
        note(
          'Основных запросов — ' +
            count(full.requests) +
            '. Коротких фрагментов после фильтра — ' +
            count(full.eligible) +
            '. В сводке учтены все прочитанные диалоги. Для ИИ подходят короткие сообщения без признаков кода или секретов из основных диалогов. Если все не помещаются, примеры выбираются по всему периоду.',
        ),
        note(
          'В локальных примерах метки в квадратных скобках заменяют пути, ссылки, почту и вероятные секреты. Такие фрагменты и названия проектов не добавляются в запрос. Для ответа в чате действуют его обычные настройки хранения.',
        ),
        note(
          'Загрузки — события skill и успешные вызовы инструмента. Они не доказывают, что скилл помог. Каталог отражает файлы этого компьютера.',
        ),
        (archive() &&
          note(
            'Прочитан только opencode.db. Папки старого компьютера и файлы настроек не открывались. Фильтры отсчитываются от последнего события в архиве.',
          )) ||
          '',
      )
      const { box, input } = searchBox('Диалог или проект')
      const list = div('directory')
      const shown = small('')
      let mode = 'all'
      function draw() {
        const q = input.value.toLowerCase().trim()
        const visible = rows.filter(
          (d) =>
            (mode === 'all' ||
              (mode === 'sent' && sent.has(d.chat)) ||
              (mode === 'local' && !sent.has(d.chat)) ||
              (mode === 'issue' && (d.bad || d.unreadable))) &&
            [d.title, label(d.project)].join(' ').toLowerCase().includes(q),
        )
        shown.textContent = dialogs(visible.length)
        list.replaceChildren()

        const fragment = document.createDocumentFragment()
        for (const d of visible) {
          const status = d.unreadable
            ? 'Не прочитан'
            : d.bad
              ? 'Частично'
              : d.child
                ? 'Вложенный'
                : !d.requests && !d.loads
                  ? 'Нет событий'
                  : 'Локально'
          const b = btn(
            'dirline',
            () => showChat(d.chat),
            div(
              '',
              strong(d.title),
              line(
                small(label(d.project)),
                small(when(d.at, true)),
                small(d.format),
                small(loads(d.loads)),
              ),
            ),
            sent.has(d.chat) && !d.bad
              ? tag('В запросе к ИИ', 'green')
              : tag(status, d.bad || d.unreadable ? 'amber' : ''),
            icon('right'),
          )
          fragment.append(b)
        }
        if (!visible.length) fragment.append(note('Диалоги не найдены.'))
        list.append(fragment)
      }
      const choices = [['all', 'Все']]
      if (sent.size)
        choices.push(['sent', 'В запросе к ИИ'], ['local', 'Только локально'])
      if (st.partial || st.skipped) choices.push(['issue', 'С ошибками'])
      const filters = segment(choices, 'all', (id) => {
        mode = id
        draw()
      })
      body.replaceChildren(
        line(
          tag($('#source').textContent),
          small(spanDates(full.first, full.last)),
        ),
        summary,
        notes,
        div('sticky', box, line(choices.length > 1 && filters, shown)),
        list,
      )
      input.oninput = draw
      draw()
    },
    true,
  )
}

function examplesOf(f) {
  return f.ids
    .map(example)
    .sort((a, b) => (a.chat === b.chat ? a.order - b.order : b.at - a.at))
}
function callTags(e) {
  const groups = new Map()
  for (const [id, kind] of e.calls) {
    const label = id === 'other' ? eventNames[kind] : current(id)
    const k =
      label +
      (kind === 'error'
        ? ' · ошибка'
        : kind === 'pending'
          ? ' · не завершено'
          : '')
    groups.set(k, (groups.get(k) || 0) + 1)
  }
  return [...groups].map(([t, n]) => tag(t + (n > 1 ? ' ×' + n : '')))
}
function proofRow(e, expand = false) {
  const t = full.titles[e.chat]
  const badges = callTags(e)
  const info = line(
    span(project(e), 'project'),
    small(when(e.at)),
    ...badges.slice(0, expand ? badges.length : 1),
  )
  if (expand) {
    for (const [tool, [attempts, errors]] of Object.entries(e.tools))
      if (errors)
        info.append(
          tag(tool + ' · ошибок ' + errors + ' из ' + attempts, 'amber'),
        )
    return div(
      'proofBox',
      info,
      btn(
        'textLink',
        () => showChat(e.chat, e.order),
        t || 'Диалог',
        icon('right'),
      ),
      el('p', 'quote', e.text),
    )
  }
  return btn(
    'proof',
    () => showChat(e.chat, e.order),
    info,
    span(e.text, 'excerpt'),
    icon('right'),
  )
}
function proofs(f) {
  const ev = examplesOf(f)
  show(
    'Примеры из истории',
    [
      el('h3', 'subject', f.title),
      note(
        'Нажмите на название диалога, чтобы посмотреть связанные запросы и загрузки.',
      ),
      ...ev.map((e) => proofRow(e, true)),
    ],
    [btn('primary', () => draft(f), actions[f.target], icon('arrow'))],
  )
}
function skill(k, filtered = false) {
  loading(k.name, async (active) => {
    const rows = await detail('skill', k.name, filtered)
    if (!active()) return
    const head = div(
      'origin',
      tag(k.origin === 'project' ? 'Проект · ' + scopeText(k) : scopeText(k)),
      ...k.sources.map((x) => small(x)),
      k.copies > 1 && tag('Копий ' + k.copies, 'amber'),
    )
    if (k.display && k.display !== k.name) head.append(strong(k.display))
    const at = div(
      'metricLine',
      div('', small('Загрузки'), strong(count(k.count))),
      div('', small('Диалоги'), strong(count(k.dialogs))),
      div('', small('Последний вызов'), strong(when(k.last, true))),
    )
    const main = [head]
    if (k.desc) main.push(prose(k.desc, 200))
    else
      main.push(
        note(
          k.origin === 'history'
            ? 'Есть в истории, но на этом компьютере файл скилла не найден.'
            : 'У скилла нет доступного описания.',
        ),
      )
    main.push(at)
    if (archive() && k.origin !== 'history')
      main.push(
        note(
          'Описание взято с этого компьютера. По архиву нельзя подтвердить версию или дату установки.',
        ),
      )
    const related = full.findings.filter(
      (f) => f.skills.includes(k.ref) && !filtered,
    )
    for (const f of related)
      main.push(
        btn(
          'related',
          () => {
            modal.close()
            renderReview(full.findings.indexOf(f))
            $('#review').scrollIntoView({ block: 'start' })
          },
          icon(actionIcon[f.target]),
          div('', small('В ревизии'), strong(f.title)),
          icon('right'),
        ),
      )
    if (!rows.length) {
      main.push(
        div(
          'quiet',
          el('h3', '', 'Загрузок за этот период нет'),
          note(
            archive()
              ? 'В архиве нет событий с этим именем. Скилл мог появиться уже после переноса.'
              : 'В истории нет попыток вызова. Дата установки неизвестна, поэтому по одному нулю нельзя судить о пользе.',
          ),
        ),
      )
      body.replaceChildren(...main)
      return
    }
    const filters = div('filterTags')
    const history = div('history')
    const events = k.count + k.errors + k.pending
    const kinds = [
      ['all', 'Все события', events],
      ['asked', 'По просьбе', k.asked],
      ['tool', 'Инструмент', k.count - k.asked - k.direct],
      ['direct', 'Событие skill', k.direct],
      ['error', 'Ошибки', k.errors],
      ['pending', 'Не завершено', k.pending],
    ].filter((x) => x[2])
    const pick = el('select', '')
    pick.setAttribute('aria-label', 'Тип события')
    for (const [v, t, n] of kinds) pick.add(new Option(t + ' · ' + count(n), v))
    let pid = -1
    const byUsage = k.usage.map((u) => [
      u.id,
      label(u.id) + ' · ' + count(u.count + u.errors + u.pending),
    ])
    const header = el('h3', '', 'Вызовы')
    const draw = () => {
      history.replaceChildren()
      const matching = rows.filter(
        (x) =>
          (pid === -1 || x.project === pid) &&
          (pick.value === 'all' || x.events.some((e) => e.kind === pick.value)),
      )
      const groups = new Map()
      for (const ev of matching) {
        if (!groups.has(ev.chat)) groups.set(ev.chat, [])
        groups.get(ev.chat).push(ev)
      }
      header.textContent = 'История · ' + dialogs(groups.size)
      if (!matching.length)
        history.append(note('В этом проекте нет таких событий.'))
      for (const [chat, hits] of groups) {
        const first = hits[0]
        const types = new Set(
          hits.flatMap((hit) => hit.events.map((e) => e.kind)),
        )
        const info = line(
          span(label(first.project), 'project'),
          small(when(first.at)),
          ...Array.from(types, (k) =>
            tag(eventNames[k], k === 'error' ? 'amber' : ''),
          ),
        )
        const total = hits.reduce((s, x) => s + x.events.length, 0)
        if (total > 1) info.append(small('×' + total))
        const b = btn(
          'historyRow',
          () => showChat(chat, first.order),
          info,
          div('titleRow', strong(first.title), icon('right')),
        )
        if (first.prompt && first.prompt !== first.title)
          b.append(span(first.prompt, 'excerpt'))
        else if (!first.prompt) b.append(small('Текст запроса недоступен'))
        history.append(b)
      }
    }
    if (byUsage.length > 1) {
      const select = segment([[-1, 'Все проекты'], ...byUsage], pid, (x) => {
        pid = x
        draw()
      })
      select.classList.add('chips')
      filters.append(select)
    }
    pick.onchange = draw
    main.push(div('sticky', line(header, pick), filters), history)
    body.replaceChildren(...main)
    draw()
  })
}

function targetName(f) {
  if (f.skills.length) return current(f.skills[0])
  if (f.target === 'SKILL.md')
    return f.draft.match(/^name: (.*)$/m)?.[1] || f.target
  return f.target === 'check' ? 'Диагностика' : f.target
}
function proposed(f) {
  const value = f.edited ?? f.draft
  if (f.target === 'SKILL.md')
    return value.match(/^description: (.+)$/m)?.[1] || value
  if (f.target === 'append' && !f.edited) {
    const first = value
      .split('\n')
      .map((s) => s.trim())
      .find((s) => s && !s.startsWith('#'))
    if (first && first.length > 35) return first
  }
  return value
    .replace(/^#{1,6}\s+.+\n?/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .trim()
}
function comparison(f) {
  const a = skillRef(f.skills[0]),
    b = skillRef(f.skills[1])
  const before = div('before', small('Сейчас'))
  const after = div('after', small('Предлагается'))
  function identity(k) {
    return btn(
      'identity',
      () => skill(k),
      el('code', '', k.name),
      icon('right'),
    )
  }
  if (f.kind === 'retire') {
    before.append(
      identity(a),
      span(loads(a.count) + ' · ' + dialogs(a.dialogs), 'values'),
      prose(a.desc, 150),
    )
    after.append(
      identity(b),
      span(loads(b.count) + ' · ' + dialogs(b.dialogs), 'values'),
      prose(b.desc, 150),
    )
    after.firstChild.textContent = 'Возможная замена'
  } else {
    if (a) {
      before.firstChild.textContent = 'Сейчас · описание'
      before.append(identity(a), prose(a.desc, 180))
    } else {
      before.append(prose(f.why, 205))
    }
    if (f.kind === 'overlap') before.append(small('Пересечение с ' + b.name))
    after.firstChild.textContent =
      f.target === 'append'
        ? 'Добавить в SKILL.md'
        : f.target === 'description'
          ? 'Новое описание'
          : f.target === 'check'
            ? 'Как проверить'
            : f.target === 'AGENTS.md'
              ? 'Правило для AGENTS.md'
              : 'Новый SKILL.md'
    after.append(prose(proposed(f), 220))
  }
  return div('comparison', before, div('transition', icon('arrow')), after)
}
function draft(f) {
  const k = skillRef(f.skills[0])
  const review = f.kind === 'retire'
  const area = el('textarea', 'editor')
  area.setAttribute('aria-label', 'Редактируемый текст')
  area.spellcheck = false
  area.value = f.edited ?? f.draft
  const status = small('')
  status.setAttribute('role', 'status')
  area.oninput = () => {
    f.edited = area.value
    status.textContent = 'Правки только в этом окне'
    renderReview(selected)
  }
  const reset = link('Вернуть исходный текст', () => {
    area.value = f.draft
    delete f.edited
    status.textContent = 'Восстановлено'
    renderReview(selected)
  })
  const file = review
    ? 'Проверка замены.txt'
    : f.target === 'append'
      ? 'Дополнение-' + k.name + '.md'
      : f.target === 'description'
        ? 'description.txt'
        : f.target === 'check'
          ? 'Диагностика.txt'
          : f.target
  const copy = btn(
    'secondary',
    async () => {
      try {
        await navigator.clipboard.writeText(area.value)
        status.textContent = 'Скопировано'
      } catch {
        area.select()
        status.textContent = 'Скопируйте выделенный текст'
      }
    },
    icon('copy'),
    'Копировать',
  )
  const download = btn(
    'primary',
    () => {
      const a = el('a')
      a.href = URL.createObjectURL(
        new Blob([area.value], { type: 'text/plain;charset=utf-8' }),
      )
      a.download = file.replace(/[\\/:*?"<>|]/g, '-')
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    },
    icon('load'),
    'Скачать',
  )
  const nodes = [el('h3', 'subject', f.title)]
  if (review) nodes.push(comparison(f))
  else if (k)
    nodes.push(
      div('context', small('Текущее описание · ' + k.name), prose(k.desc, 250)),
    )
  nodes.push(
    note(
      review
        ? 'Сначала сверьте инструкции и зависимости. Удалять файлы отчёт не умеет.'
        : f.target === 'append'
          ? 'Это дополнение к инструкции. При переносе сохраните остальную часть SKILL.md.'
          : 'Отредактируйте черновик перед использованием. Ничего не выполняется и не устанавливается.',
    ),
  )
  nodes.push(
    line(
      strong(
        review
          ? 'План проверки'
          : f.target === 'append'
            ? 'Фрагмент для добавления'
            : file,
      ),
      reset,
    ),
    area,
  )
  show(
    review ? 'Проверка замены' : targetName(f),
    nodes,
    [status, copy, download],
    true,
  )
}
function renderReview(i = 0) {
  selected = i
  const box = $('#review'),
    findings = full.findings
  box.replaceChildren()
  if (!findings.length) {
    box.className = 'blank'
    const title = full.error
      ? 'Нет результата от модели'
      : full.stats.unavailable
        ? 'История недоступна'
        : !full.stats.read
          ? 'В источнике нет диалогов'
          : !full.dialogs
            ? 'В диалогах нет событий'
            : full.eligible < 2
              ? 'Мало подходящих запросов'
              : full.model || demo()
                ? 'Нет подтверждённых рекомендаций'
                : 'Статистика по истории'
    const text =
      full.error ||
      (!full.stats.read
        ? 'Проверьте источник. Для архива нужен файл opencode.db или экспорт диалогов JSON.'
        : full.eligible < 2
          ? 'Для сравнения нужны хотя бы два коротких запроса без кода и чувствительных данных.'
          : full.model || demo()
            ? 'Выборка не дала достаточных оснований предложить изменения.'
            : 'ИИ не запускался. Для ревизии в текущем чате используйте /51.')
    box.append(el('h2', '', title), note(text))
    if (archive() && !full.model && !full.error && full.eligible >= 2)
      box.lastChild.textContent =
        'Архив прочитан локально. Для анализа в текущем чате подключите эту папку к команде /51-archive.'
    return
  }
  box.className = 'split'
  const rail = el('aside', '')
  rail.append(
    line(el('h2', '', 'Рекомендации'), span(count(findings.length), 'number')),
  )
  const menu = div('menu')
  const article = el('article')
  function choose(index) {
    selected = index
    const f = findings[index]
    for (const [j, b] of [...menu.children].entries())
      b.setAttribute('aria-pressed', String(j === index))
    const ev = examplesOf(f)
    const top = div(
      'articleTop',
      el('h2', '', f.title),
      btn('primary', () => draft(f), actions[f.target], icon('arrow')),
    )
    article.replaceChildren(top, comparison(f))
    if (f.skills.length) {
      const why = div('why', prose(f.why, 210))
      article.append(why)
    }
    const head = div(
      'proofHead',
      el('h3', '', 'Примеры из истории'),
      btn(
        'link',
        () => proofs(f),
        'Все примеры · ' + count(ev.length),
        icon('right'),
      ),
    )
    article.append(head, ...ev.slice(0, 2).map((e) => proofRow(e)))
  }
  for (const [j, f] of findings.entries()) {
    const b = btn(
      'menuItem',
      () => choose(j),
      line(icon(actionIcon[f.target]), span(actionType[f.target])),
      strong(targetName(f)),
    )
    b.title = f.title
    b.setAttribute(
      'aria-label',
      actionType[f.target] + ' · ' + targetName(f) + '. ' + f.title,
    )
    if (
      findings.some(
        (x, n) =>
          n !== j && targetName(x) === targetName(f) && x.target === f.target,
      )
    )
      b.append(small(compact(f.title, 65)))
    menu.append(b)
  }
  rail.append(menu)
  const caution = archive()
    ? 'По архиву нельзя судить о ненужности новых скиллов.'
    : !full.sample.audit
      ? 'Для проверки на удаление нужно 30 дней полной истории.'
      : findings.some((x) => x.kind === 'retire')
        ? 'Замена требует ручной проверки. Файлы не изменятся.'
        : 'Замены с достаточными основаниями не найдены.'
  rail.append(note(caution))
  box.append(rail, article)
  choose(i)
}
function summary() {
  const st = full.stats
  $('#source').textContent =
    full.mode === 'example' ? 'Синтетика · модель' : sourceLabels[st.source]
  $('#source').className =
    'tag ' + (demo() || full.mode === 'example' ? 'amber' : '')
  $('#range').textContent = spanDates(full.first, full.last)
  $('#actions').hidden = false
  $('#scope').onclick = scope
  const n = st.found
  const complete =
    !st.unavailable && !st.skipped && !st.partial && n === st.read
  const review = demo()
    ? 'Пример без запроса к модели'
    : full.coverage
      ? 'Запрос к ИИ · ' +
        excerptCount(full.coverage.examples) +
        ' (' +
        dialogs(full.coverage.chats.length) +
        ')'
      : 'Без отправки модели'
  $('#summary').replaceChildren(
    btn(
      'summaryAction',
      scope,
      span(icon(complete ? 'check' : 'alert'), complete ? 'ok' : 'warning'),
      readCount(st.read, n),
      icon('right'),
    ),
    span(loads(full.loads)),
    span(review),
  )
  if (full.model) $('#summary').append(span(full.model, 'model'))
  const notes = [...st.notes]
  if (full.coverage && full.coverage.chats.length < full.eligibleDialogs)
    notes.push(
      'В запрос поместились примеры из части истории. Все прочитанные диалоги учтены в статистике.',
    )
  if (full.rejected)
    notes.push(
      'Без подтверждения осталось рекомендаций — ' +
        full.rejected +
        '. Они не показаны.',
    )
  if (archive())
    notes.push(
      'Диалоги из архива, описания с этого компьютера. Период отсчитывается от последнего события в архиве.',
    )
  if (st.source === 'json')
    notes.push('История из JSON. Каталоги скиллов с диска не читались.')
  $('#notes').hidden = !notes.length
  $('#notes').textContent = notes.join(' ')
}

function projects() {
  const { input, box } = searchBox('Поиск проекта')
  const list = div('projects')
  const blocked = new Set(exclude)

  const apply = btn(
    'primary',
    () => {
      exclude = [...blocked].sort((a, b) => a - b)
      modal.close()
      renderReview(selected)
      updateTable()
    },
    'Применить',
  )
  function draw() {
    list.replaceChildren()
    const q = input.value.toLowerCase().trim()
    for (const p of full.projects) {
      if (
        ![label(p.id), p.folder, p.example].join(' ').toLowerCase().includes(q)
      )
        continue
      const check = el('input')
      check.type = 'checkbox'
      check.checked = !blocked.has(p.id)
      check.onchange = () => {
        if (check.checked) blocked.delete(p.id)
        else blocked.add(p.id)
        apply.disabled = blocked.size === full.projects.length
      }
      const meta = div(
        '',
        strong(label(p.id)),
        small(
          [p.folder, dialogs(p.dialogs), loads(p.loads)]
            .filter(Boolean)
            .join(' · '),
        ),
      )
      if (p.example) meta.append(span(p.example, 'excerpt'))
      const edit = btn(
        'icon',
        () => {
          const name = el('input')
          name.type = 'text'
          name.maxLength = 65
          name.value = label(p.id)
          name.setAttribute('aria-label', 'Название для этого отчёта')
          const save = () => {
            if (name.value.trim()) aliases.set(p.id, name.value.trim())
            else aliases.delete(p.id)
            draw()
            renderReview(selected)
          }
          name.onkeydown = (e) => {
            if (e.key === 'Enter') save()
            if (e.key === 'Escape') {
              e.preventDefault()
              draw()
            }
          }
          row.replaceChildren(name, link('Готово', save))
          name.focus()
          name.select()
        },
        icon('edit'),
      )
      edit.title = 'Переименовать в этом отчёте'
      edit.setAttribute('aria-label', edit.title)
      const row = div('projectRow', el('label', '', check, meta), edit)
      list.append(row)
    }
    if (!list.children.length) list.append(note('Совпадений нет'))
    apply.disabled = blocked.size === full.projects.length
  }
  input.oninput = draw
  draw()
  show(
    'Проекты',
    [
      note(
        'Фильтр меняет только таблицу. Название можно уточнить карандашом, оно останется в этой вкладке.',
      ),
      box,
      list,
    ],
    [
      link('Выбрать все', () => {
        blocked.clear()
        draw()
      }),
      link('Снять выбор', () => {
        full.projects.forEach((p) => blocked.add(p.id))
        draw()
      }),
      apply,
    ],
  )
}
const columns = [
  ['name', 'Название'],
  ['origin', 'Источник'],
  ['count', 'Загрузки'],
  ['dialogs', 'Диалоги'],
  ['errors', 'Ошибки'],
  ['last', 'Последняя загрузка'],
]
function table() {
  const q = $('#search').value.trim().toLowerCase()
  const items = r.skills.filter(
    (k) =>
      (status === 'all' ||
        (status === 'idle' && !k.count) ||
        (status === 'fail' && k.errors)) &&
      [k.name, k.desc, k.display, scopeText(k), ...k.sources]
        .join(' ')
        .toLowerCase()
        .includes(q),
  )
  const direction = ascending ? 1 : -1
  items.sort((a, b) => {
    const value =
      sortKey === 'origin'
        ? scopeText(a).localeCompare(scopeText(b), 'ru')
        : sortKey === 'name'
          ? a.name.localeCompare(b.name, 'ru')
          : a[sortKey] - b[sortKey]
    return (
      value * direction ||
      b.count - a.count ||
      b.last - a.last ||
      a.name.localeCompare(b.name, 'ru')
    )
  })
  const head = $('#columns')
  head.replaceChildren()
  for (const [key, title] of columns) {
    const b = btn(
      'sort',
      () => {
        ascending =
          sortKey === key ? !ascending : ['origin', 'name'].includes(key)
        sortKey = key
        table()
        $('#columns').children[
          columns.findIndex((x) => x[0] === key)
        ].firstChild.focus({ preventScroll: true })
      },
      title,
      sortKey === key && icon(ascending ? 'up' : 'down'),
    )
    const th = el('th', '', b)
    if (sortKey === key)
      th.setAttribute('aria-sort', ascending ? 'ascending' : 'descending')
    head.append(th)
  }
  head.append(el('th', '', ''))
  const tbody = $('tbody')
  const frag = document.createDocumentFragment()
  $('#amount').textContent = count(items.length)
  for (const k of items) {
    const open = () => skill(k, r !== full)
    const tr = el(
      'tr',
      '',
      el('td', '', btn('skill', open, k.name)),
      el('td', '', span(scopeText(k), 'originLabel')),
      el('td', !k.count ? 'zero' : 'value', count(k.count)),
      el('td', '', count(k.dialogs)),
      el('td', '', k.errors ? tag(k.errors, 'amber') : '—'),
      el('td', '', k.last ? when(k.last) : 'Нет загрузок'),
      el('td', '', icon('right')),
    )
    tr.onclick = (e) => {
      if (!e.target.closest('button')) open()
    }
    frag.append(tr)
  }
  tbody.replaceChildren(frag)
  $('#empty').hidden = !!items.length
  $('#empty').textContent = r.skills.length
    ? 'Совпадений нет. Измените поиск или фильтр.'
    : 'В источнике нет сведений о скиллах.'
}
async function updateTable() {
  const no = ++requestNo
  $('#inventory').setAttribute('aria-busy', 'true')
  try {
    const fresh =
      !days && !exclude.length
        ? full
        : (await post('scan', { days, exclude })).report
    if (no !== requestNo) return
    r = fresh
    const p = $('#projects')
    p.replaceChildren(
      icon('folder'),
      exclude.length
        ? 'Проекты ' +
            (full.projects.length - exclude.length) +
            ' / ' +
            full.projects.length
        : 'Проекты',
    )
    p.disabled = !full.projects.length
    const info = $('#filter-note')
    info.hidden = r === full
    info.replaceChildren(
      small(
        'Период и проекты меняют только таблицу · ' +
          dialogs(r.dialogs) +
          ' · ' +
          loads(r.loads),
      ),
      link('Сбросить', () => {
        days = 0
        exclude = []
        $('#period').value = '0'
        updateTable()
      }),
    )
    const buttons = segment(
      Object.entries(statusNames).map(([v, title]) => [
        v,
        title +
          ' ' +
          count(
            r.skills.filter(
              (k) =>
                v === 'all' ||
                (v === 'idle' && !k.count) ||
                (v === 'fail' && k.errors),
            ).length,
          ),
      ]),
      status,
      (x) => {
        status = x
        table()
      },
    )
    $('#status').replaceChildren(...buttons.children)
    table()
  } catch (err) {
    $('#filter-note').textContent = err.message
    $('#filter-note').hidden = false
  } finally {
    if (no === requestNo) $('#inventory').removeAttribute('aria-busy')
  }
}
$('#period').onchange = (e) => {
  days = Number(e.target.value)
  updateTable()
}
$('#projects').onclick = projects
$('#search').parentElement.prepend(icon('search'))
$('#search').oninput = () => {
  if (r) table()
}
async function init() {
  try {
    full = (await post('scan', { days: 0, exclude: [] })).report
    summary()
    renderReview()
    await updateTable()
    $('#progress').hidden = true
    $('#content').hidden = false
  } catch (err) {
    $('#phase').textContent = 'Отчёт не открылся'
    $('#figures').textContent = err.message
    $('#meter').hidden = true
  }
}
init()
