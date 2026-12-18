import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const { join } = path
export const home = os.homedir()
export const config = join(
  process.env.XDG_CONFIG_HOME || join(home, '.config'),
  'opencode',
)
const dataDir = join(
  process.env.XDG_DATA_HOME || join(home, '.local', 'share'),
  'opencode',
)
export const defaultDB = path.resolve(
  dataDir,
  process.env.OPENCODE_DB || 'opencode.db',
)

// Local display and eligibility for the model are separate decisions. Hide
// concrete sensitive spans without turning a whole sentence into a placeholder.
function readableSlug(s) {
  return (
    /^[a-z][a-z0-9]{0,20}(?:[-_][a-z0-9]{1,20}){2,}$/i.test(s) &&
    !/(?:token|secret|key|password|^gh[pousr]_|^sk-|^github_pat_)/i.test(s)
  )
}
export function scrub(s) {
  return String(s ?? '')
    .replace(/[\u0000-\u0009\u000b-\u001f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/-----BEGIN [^-]+-----[\s\S]*/g, '[ключ]')
    .replace(/(?:https?|ssh|file):\/\/[^\s]+/gi, '[ссылка]')
    .replace(/[\w.+-]{1,254}@[\w.-]+/gi, '[почта]')
    .replace(
      /(?:bearer|basic)\s+\S+|(?:password|passwd|пароль|токен|секрет|secret|cookie|authorization|token|api[-_ ]?key)["']?\s*[:=]\s*[^\n]+|\b(?:sk-|gh[pousr]_|github_pat_|xox[bp]-)\S+/gi,
      '[ключ]',
    )
    .replace(
      /(?:\b(?:password|passwd|secret|cookie|authorization|token|api[-_ ]?key)\b|(?:^|\s)(?:пароль|токен|секрет)(?=\s))\s+["']?\S+/gi,
      ' [ключ]',
    )
    .replace(
      /(?:[a-z]:[\\/]|\/(?:home|Users|var|etc|tmp|opt|private|Volumes|root)\/|~\/)\S+/gi,
      '[путь]',
    )
    .replace(/(?:^|\s)(?:\\\\|\/)(?:[^\s\\/]+[\\/])+\S*/g, ' [путь]')
    .replace(/[\w+/=-]{28,}/g, '[идентификатор]')
    .replace(/(?:\+?\d[ ()-]*){10,15}/g, '[номер] ')
    .trim()
}

export const mask = /\[(?:путь|скрыто|идентификатор|ключ|ссылка|почта|номер)\]/i
export function shortText(s, max = 120) {
  if (typeof s !== 'string') return ''
  const clean = scrub(s).replace(/\s+/g, ' ').trim()
  return clean.length > max ? clean.slice(0, max - 1).trimEnd() + '…' : clean
}

export function projectLabel(raw) {
  if (
    typeof raw !== 'string' ||
    /^(?:https?|ssh|file):|@|[?&=]|(?:^|[\\/])(?:sk-|gh[pousr]_|github_pat_|xox[bp]-)/i.test(
      raw,
    )
  )
    return ''
  const parts = raw.trim().split(/[\\/]/).filter(Boolean)
  const base = parts.at(-1)
  if (
    !base ||
    /^([a-z]:|\.{1,2}|global|root|~|\.git|[a-f0-9-]{20,}|(?:prj|project|wrk|ses)_[\w-]{12,})$/i.test(
      base,
    ) ||
    /^(?:home|Users)$/i.test(parts.at(-2)) ||
    /^(?:home|Users)$/i.test(base)
  )
    return ''
  if (readableSlug(base)) return base.slice(0, 72)
  const name = shortText(base, 72)
  if (!mask.test(name)) return name
  return ''
}

function validName(s) {
  return (
    typeof s === 'string' &&
    /^[\p{L}\d_.:/-]{1,100}$/u.test(s) &&
    !/^(?:sk-|gh[pousr]_|github_pat_|xox[bp]-|[a-z]:|\/|\.{1,2}\/)/i.test(s)
  )
}
const validTime = (t) => Number.isFinite(t) && t >= 1 && t <= 8640000000000000
export function normalize(info, messages, format) {
  const events = []
  const directory = info.directory || info.location?.directory || ''
  const worktree = info.worktree || info.project?.worktree
  const root = projectLabel(worktree) ? worktree : undefined
  const project = String(
    root ||
      directory ||
      info.project_id ||
      info.projectID ||
      info.project?.id ||
      info.path ||
      'Без проекта',
  )
  let bad = 0,
    seen = 0,
    ignored = 0
  let prompt = '',
    explicit = [],
    revision = false
  for (const raw of messages) {
    if (!raw || typeof raw !== 'object') {
      bad++
      continue
    }
    const m = raw.info || raw
    const type = m.role || m.type
    const at =
      m.time?.created ||
      m.time_created ||
      info.time_created ||
      info.time?.created
    seen++
    if (!validTime(at)) {
      bad++
      if (type === 'user') {
        prompt = ''
        explicit = []
        revision = false
      }
      continue
    }
    const content = raw.parts || m.content
    const parts = Array.isArray(content)
      ? content.filter((p) => p && typeof p === 'object')
      : []
    function push(name, kind, time = at) {
      if (validName(name))
        events.push({
          name,
          kind,
          at: validTime(time) ? time : at,
          prompt,
        })
    }
    if (type === 'user')
      revision = [
        m.text,
        ...parts.filter((p) => p.type === 'text').map((p) => p.text),
      ].some(
        (text) =>
          typeof text === 'string' &&
          (text.startsWith('skill-51:session:') ||
            /skill-51:chat:[a-f0-9]{32}/.test(text)),
      )
    if (revision) {
      ignored++
      continue
    }
    if (type === 'user' && !m.synthetic && !m.ignored) {
      const input = scrub(
        m.text ||
          parts
            .filter((p) => p.type === 'text' && !p.synthetic && !p.ignored)
            .map((p) => p.text)
            .join('\n'),
      )
      prompt = input.slice(0, 3000)
      explicit = (Array.isArray(m.skills) ? m.skills : [])
        .map((s) => (typeof s === 'string' ? s : s?.id || s?.name))
        .filter(validName)
      events.push({
        at,
        prompt,
        kind: 'user',
        truncated: input.length > prompt.length,
      })
      // An attachment alone is not evidence that the tool completed.
    } else if (type === 'skill') {
      const id =
        typeof m.skill === 'object'
          ? m.skill?.id || m.skill?.name || m.name
          : m.skill || m.name
      if (validName(id)) push(id, 'direct')
      else bad++
    } else if (type === 'assistant') {
      for (const p of parts) {
        if (p.type !== 'tool') continue
        const tool = p.tool || p.name
        if (tool !== 'skill') {
          const status = p.state?.status ?? p.status
          if (['completed', 'error', 'failed', 'success'].includes(status)) {
            events.push({
              kind: 'operation',
              at:
                p.time?.created || p.time_created || p.state?.time?.start || at,
              tool: [
                'read',
                'edit',
                'write',
                'bash',
                'grep',
                'glob',
                'webfetch',
                'task',
                'apply_patch',
                'test',
                'lsp',
              ].includes(tool)
                ? tool
                : 'other',
              failed: ['error', 'failed'].includes(status),
            })
          }
          continue
        }
        const state = p.state || {}
        const name =
          state.input?.id ||
          state.input?.name ||
          state.metadata?.name ||
          p.input?.id ||
          p.input?.name
        if (!validName(name)) {
          bad++
          continue
        }
        const marker = prompt.split(/\s/)[0].toLowerCase()
        const asked =
          explicit.includes(name) ||
          ['/', '$', '@'].some((c) => marker === c + name.toLowerCase())
        const kind = ['completed', 'success'].includes(state.status ?? p.status)
          ? asked
            ? 'asked'
            : 'tool'
          : ['error', 'failed'].includes(state.status ?? p.status)
            ? 'error'
            : 'pending'
        push(
          name,
          kind,
          p.time?.created || state.time?.start || p.time_created || at,
        )
      }
    }
  }
  return {
    id: info.id,
    title: shortText(info.title),
    projectName: projectLabel(info.projectName || info.project?.name),
    worktree,
    path: info.path,
    created: info.time_created || info.time?.created,
    updated: info.time_updated || info.time?.updated,
    bad,
    seen,
    ignored,
    child: Boolean(info.parent_id || info.parentID),
    directory,
    project,
    events,
    format,
  }
}

export function* database(file, stats) {
  if (!fs.existsSync(file)) {
    stats.notes.push(
      'База не найдена. Укажите файл opencode.db или папку с ним через --db.',
    )
    stats.unavailable = true
    return
  }
  // A copied database in WAL mode may otherwise create -shm and -wal on open.
  // Never suppress a journal which might contain uncheckpointed messages.
  const snapshot =
    stats.source === 'archive' &&
    !fs.existsSync(file + '-wal') &&
    !fs.existsSync(file + '-journal')
  const db = new DatabaseSync(
    snapshot ? pathToFileURL(file).href + '?immutable=1' : file,
    { readOnly: true },
  )
  try {
    db.exec(
      'PRAGMA query_only=ON;PRAGMA trusted_schema=OFF;PRAGMA busy_timeout=2000;BEGIN',
    )
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((r) => r.name),
    )
    const columns = (table) =>
      new Set(
        db
          .prepare('PRAGMA table_info(' + table + ')')
          .all()
          .map((r) => r.name),
      )
    const pick = (fields, keys) => keys.filter((k) => fields.has(k)).join(',')
    function supports(table, ...keys) {
      if (!tables.has(table)) return false
      const fields = columns(table)
      return keys.every((k) => fields.has(k))
    }
    const projects = new Map()
    if (tables.has('project') && columns('project').has('id')) {
      const keys = pick(columns('project'), ['id', 'name', 'worktree'])
      for (const row of db
        .prepare('SELECT ' + keys + ' FROM project')
        .iterate())
        projects.set(row.id, row)
    }
    const index = new Map()
    function add(version, table, read) {
      const fields = columns(table)
      if (!fields.has('id')) {
        stats.unavailable = true
        stats.notes.push('Нет идентификаторов диалогов ' + version + '.')
        return
      }
      const keys = pick(fields, [
        'id',
        'parent_id',
        'directory',
        'project_id',
        'title',
        'time_created',
        'time_updated',
        'path',
      ])
      for (const info of db
        .prepare('SELECT ' + keys + ' FROM ' + table)
        .iterate()) {
        const p = projects.get(info.project_id)
        if (p) {
          info.projectName = p.name
          info.worktree = p.worktree
        }
        if (!index.has(info.id)) index.set(info.id, [])
        else stats.duplicates++
        index.get(info.id).push({ version, info, read })
      }
    }
    function parse(row, state) {
      try {
        const data = JSON.parse(row.data)
        if (data && typeof data === 'object' && !Array.isArray(data))
          return data
      } catch {}
      state.bad++
    }
    const partRow = (p, row) => ({
      type: row.type || p.type,
      time_created: row.time_created,
      time: p.time,
      synthetic: p.synthetic,
      ignored: p.ignored,
      text: p.text,
      tool: p.tool,
      name: p.name,
      input: { id: p.input?.id, name: p.input?.name },
      status: p.status,
      state: {
        status: p.state?.status,
        time: p.state?.time,
        input: { id: p.state?.input?.id, name: p.state?.input?.name },
        metadata: { name: p.state?.metadata?.name },
      },
    })
    if (tables.has('session_v2')) {
      if (
        !supports(
          'session_message',
          'id',
          'type',
          'session_id',
          'seq',
          'time_created',
          'data',
        )
      )
        add('v2', 'session_v2', null)
      else {
        const inline = db.prepare(
          "SELECT id,type,time_created,data FROM session_message WHERE session_id=? AND type IN ('user','skill','assistant') ORDER BY seq",
        )
        const parts = supports(
          'session_part',
          'type',
          'session_id',
          'message_id',
          'time_created',
          'ordinal',
          'data',
        )
        if (tables.has('session_part') && !parts) {
          stats.unavailable = true
          stats.notes.push(
            'Части сообщений v2 в неизвестном формате. Учтены только встроенные события.',
          )
        }
        const split =
          parts &&
          db.prepare(
            "SELECT p.message_id,p.data,p.type,p.time_created FROM session_part p WHERE p.session_id=? AND (p.type='tool' OR (p.type='text' AND EXISTS (SELECT 1 FROM session_message m WHERE m.id=p.message_id AND m.session_id=p.session_id AND m.type='user'))) ORDER BY p.ordinal",
          )
        add('v2', 'session_v2', (id, state) => {
          const extra = new Map()
          if (split)
            for (const row of split.iterate(id)) {
              const p = parse(row, state)
              if (!p) continue
              if (!extra.has(row.message_id)) extra.set(row.message_id, [])
              extra.get(row.message_id).push(partRow(p, row))
            }
          const list = []
          for (const row of inline.iterate(id)) {
            const m = parse(row, state)
            if (!m) {
              if (row.type === 'user')
                list.push({
                  type: 'user',
                  text: '',
                  time_created: row.time_created,
                })
              continue
            }
            const content =
              extra.get(row.id) ||
              (Array.isArray(m.content)
                ? m.content.filter(
                    (p) =>
                      p &&
                      (p.type === 'tool' ||
                        (row.type === 'user' && p.type === 'text')),
                  )
                : [])
            list.push({
              type: row.type,
              time_created: row.time_created,
              text: row.type === 'user' ? m.text : undefined,
              ignored: m.ignored,
              synthetic: m.synthetic,
              skills: m.skills,
              skill: m.skill,
              name: m.name,
              content,
            })
          }
          return list
        })
      }
    }
    if (tables.has('session')) {
      if (
        !supports('message', 'id', 'session_id', 'time_created', 'data') ||
        !supports(
          'part',
          'id',
          'message_id',
          'session_id',
          'time_created',
          'data',
        )
      )
        add('v1', 'session', null)
      else {
        const old = db.prepare(
          "SELECT m.id,m.time_created,CASE WHEN json_valid(m.data) THEN json_extract(m.data,'$.role') END role,p.data,p.time_created pt FROM message m LEFT JOIN part p ON p.message_id=m.id AND p.session_id=m.session_id WHERE m.session_id=? ORDER BY m.time_created,m.id,p.time_created,p.id",
        )
        add('v1', 'session', (id, state) => {
          const list = []
          for (const row of old.iterate(id)) {
            if (list.at(-1)?.id !== row.id) {
              if (!row.role) state.bad++
              list.push({
                id: row.id,
                time_created: row.time_created,
                role: row.role || 'user',
                parts: [],
              })
            }
            if (row.data) {
              const p = parse(row, state)
              if (
                p &&
                (p.type === 'tool' ||
                  (row.role === 'user' && p.type === 'text'))
              )
                list.at(-1).parts.push(partRow(p, { time_created: row.pt }))
            }
          }
          return list
        })
      }
    }
    stats.found = index.size
    stats.records = index.size + stats.duplicates
    if (!tables.has('session') && !tables.has('session_v2')) {
      stats.unavailable = true
      stats.notes.push(
        'Не найдены таблицы диалогов OpenCode. Проверьте, что это opencode.db.',
      )
    }
    const plans = [...index.values()].sort(
      (a, b) => (b[0].info.time_created || 0) - (a[0].info.time_created || 0),
    )
    for (const variants of plans) {
      let best
      for (const { version, info, read } of variants) {
        if (!read) continue
        const state = { bad: 0 }
        try {
          const session = normalize(info, read(info.id, state), version)
          session.bad += state.bad
          // During migration v2 may be a shell. Pick one source for each ID.
          if (
            !best ||
            (!session.bad && best.bad && session.events.length) ||
            (!best.events.length && session.events.length)
          )
            best = session
        } catch {}
      }
      if (best) yield best
      else {
        stats.skipped++
        const { info, version } = variants[0]
        yield { ...normalize(info, [], version), unreadable: true }
      }
    }
  } finally {
    db.close()
  }
}

export function* fromExport(file, stats = { skipped: 0, duplicates: 0 }) {
  const json = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  const rows = Array.isArray(json)
    ? json
    : Array.isArray(json?.sessions)
      ? json.sessions
      : [json]
  const seen = new Set()
  stats.records = stats.found = rows.length
  for (const item of rows) {
    const { info, messages } = item?.data || item || {}
    if (!info?.id || typeof info.id !== 'string' || !Array.isArray(messages)) {
      stats.skipped++
      continue
    }
    if (seen.has(info.id)) {
      stats.duplicates++
      stats.found--
      continue
    }
    seen.add(info.id)
    try {
      yield normalize(info, messages, 'JSON')
    } catch {
      stats.skipped++
    }
  }
}

function entries(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}
function field(front, key) {
  const m = front.match(new RegExp('^' + key + ':[ \\t]*(.*)$', 'mi'))
  if (!m) return ''
  let s = m[1].trim()
  if (/^[>|][-+]?$/.test(s))
    s =
      front
        .slice(m.index + m[0].length)
        .match(/^(?:\r?\n[ \t]+[^\n]*)+/)?.[0] || ''
  return scrub(s.replace(/^['"]|['"]$/g, '').replace(/\s+/g, ' ')).slice(0, 800)
}
export function catalog(dirs, global = true) {
  const files = new Map(),
    visited = new Set()
  function walk(dir, depth, project, source) {
    if (depth > 6 || visited.has(dir)) return
    try {
      const real = fs.realpathSync(dir)
      if (visited.has(real) || /^[\\/]{2}/.test(real)) return
      visited.add(real)
    } catch {
      return
    }
    for (const f of entries(dir)) {
      const file = join(dir, f.name)
      if (f.isSymbolicLink()) {
        try {
          const target = fs.readlinkSync(file)
          if (!/^[\\/]{2}/.test(target) && fs.statSync(file).isDirectory())
            walk(file, depth + 1, project, source)
        } catch {}
        continue
      }
      if (
        f.isDirectory() &&
        !f.name.startsWith('.') &&
        f.name !== 'node_modules'
      )
        walk(file, depth + 1, project, source)
      if (
        !f.isFile() ||
        !(f.name === 'SKILL.md' || (!depth && f.name.endsWith('.md')))
      )
        continue
      try {
        const size = fs.statSync(file).size
        if (size > 512000) continue
        const front = fs
          .readFileSync(file, 'utf8')
          .match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/)?.[1]
        if (!front) continue
        const display = field(front, 'name')
        const name =
          f.name === 'SKILL.md' ? path.basename(dir) : f.name.slice(0, -3)
        if (validName(name)) {
          const prev = files.get(name)
          files.set(name, {
            name,
            display,
            desc: field(front, 'description'),
            size,
            project,
            source,
            sources: [...(prev?.sources || []), source],
            copies: (prev?.copies || 0) + 1,
          })
        }
      } catch {}
    }
  }
  function compat(root, project) {
    for (const sub of ['.agents', '.claude'])
      walk(join(root, sub, 'skills'), 0, project, sub + '/skills')
  }
  if (global) {
    compat(home, null)
    for (const root of [config, process.env.OPENCODE_CONFIG_DIR].filter(
      Boolean,
    ))
      for (const sub of ['skill', 'skills'])
        walk(join(root, sub), 0, null, 'opencode/' + sub)
  }
  for (const dir of dirs) {
    if (
      typeof dir !== 'string' ||
      !path.isAbsolute(dir) ||
      /^[\\/]{2}/.test(dir)
    )
      continue
    for (const sub of ['skill', 'skills'])
      walk(join(dir, '.opencode', sub), 0, dir, '.opencode/' + sub)
    compat(dir, dir)
  }
  return [...files.values()]
}
