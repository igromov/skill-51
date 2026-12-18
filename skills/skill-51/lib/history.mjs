import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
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

export function scrub(s) {
  return String(s ?? '')
    .replace(/-----BEGIN [^-]+-----[\s\S]*/g, '[скрыто]')
    .replace(
      /(?:https?|ssh):\/\/[^\s]+|[\w.+-]+@[\w.-]+|(?:bearer|basic)\s+\S+|(?:password|passwd|пароль|токен|секрет|secret|cookie|authorization|token|api[-_ ]?key)["']?\s*[:= ]+\s*[^\n]+|(?:sk-|gh[pousr]_|github_pat_|xox[bp]-)\S+|[\w+/=-]{28,}/gi,
      '[скрыто]',
    )
    .replace(/(?:[a-z]:[\\/]|\/(?:home|Users|var|etc|tmp)\/)\S+/gi, '[путь]')
    .replace(/[\u0000-\u0009\u000b-\u001f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()
}

function validName(s) {
  return (
    typeof s === 'string' &&
    /^[\p{L}\d_.:/-]{1,100}$/u.test(s) &&
    !/^(?:sk-|gh[pousr]_|github_pat_|xox[bp]-)/i.test(s)
  )
}
export function normalize(info, messages, format) {
  const events = []
  const directory = info.directory || info.location?.directory || ''
  let prompt = '',
    explicit = [],
    revision = false
  for (const raw of messages) {
    const m = raw.info || raw
    const type = m.role || m.type
    const at =
      m.time?.created ||
      m.time_created ||
      info.time_created ||
      info.time?.created
    if (!Number.isFinite(at) || at < 1 || at > 8640000000000000) continue
    const parts = raw.parts || m.content || []
    function push(name, kind, time = at) {
      if (validName(name))
        events.push({
          name,
          kind,
          at: Number.isFinite(time) ? time : at,
          prompt: prompt.slice(0, 320),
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
    if (revision) continue
    if (type === 'user' && !m.synthetic && !m.ignored) {
      prompt = scrub(
        m.text ??
          parts
            .filter((p) => p.type === 'text' && !p.synthetic && !p.ignored)
            .map((p) => p.text)
            .join('\n'),
      ).slice(0, 3000)
      explicit = (m.skills || []).map((s) => s.id || s.name).filter(validName)
      events.push({ at, prompt, kind: 'user' })
      // An attachment alone is not evidence that the tool completed.
    } else if (type === 'skill') {
      push(m.skill || m.name, 'direct')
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
          state.input?.id || state.input?.name || state.metadata?.name
        if (!validName(name)) continue
        const marker = prompt.split(/\s/)[0].toLowerCase()
        const asked =
          explicit.includes(name) ||
          ['/', '$', '@'].some((c) => marker === c + name.toLowerCase())
        const kind =
          state.status === 'completed'
            ? asked
              ? 'asked'
              : 'tool'
            : state.status === 'error'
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
    child: Boolean(info.parent_id || info.parentID),
    directory,
    project: String(
      directory || info.project_id || info.projectID || 'Без проекта',
    ),
    events,
    format,
  }
}

export function* database(file, stats) {
  if (!fs.existsSync(file)) {
    stats.notes.push(
      'База не найдена. Проверьте путь через --db или запустите демо.',
    )
    return
  }
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    db.exec(
      'PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000; BEGIN',
    )
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((r) => r.name),
    )
    const seen = new Set()
    const plans = []
    if (tables.has('session_v2') && tables.has('session_message')) {
      // Content is inline on migrated sessions and may be split into session_part.
      const inline = db.prepare(
        "SELECT id,type,time_created,data FROM session_message WHERE session_id=? AND type IN ('user','skill','assistant') ORDER BY seq",
      )
      const split =
        tables.has('session_part') &&
        db.prepare('SELECT 1 FROM session_part LIMIT 1').get()
          ? db.prepare(
              "SELECT message_id,data,type,time_created FROM session_part WHERE session_id=? AND type='tool' ORDER BY ordinal",
            )
          : null
      plans.push([
        'v2',
        'session_v2',
        (id) => {
          const extra = new Map()
          for (const row of split?.all(id) || []) {
            if (!extra.has(row.message_id)) extra.set(row.message_id, [])
            extra.get(row.message_id).push({
              ...JSON.parse(row.data),
              type: row.type,
              time_created: row.time_created,
            })
          }
          const list = []
          for (const row of inline.all(id)) {
            const m = JSON.parse(row.data)
            const content = extra.get(row.id) || m.content || []
            list.push({
              type: row.type,
              time_created: row.time_created,
              text: m.text,
              skills: m.skills,
              skill: m.skill,
              name: m.name,
              content: content.filter(
                (p) =>
                  p.type === 'tool' ||
                  (row.type === 'user' && p.type === 'text'),
              ),
            })
          }
          return list
        },
      ])
    }
    if (['session', 'message', 'part'].every((t) => tables.has(t))) {
      const old = db.prepare(
        "SELECT m.id,m.time_created,json_extract(m.data,'$.role') role,p.data,p.time_created pt FROM message m LEFT JOIN part p ON p.message_id=m.id AND p.session_id=m.session_id WHERE m.session_id=? ORDER BY m.time_created,m.id,p.time_created,p.id",
      )
      plans.push([
        'v1',
        'session',
        (id) => {
          const list = []
          for (const r of old.all(id)) {
            if (list.at(-1)?.id !== r.id)
              list.push({
                id: r.id,
                time_created: r.time_created,
                role: r.role,
                parts: [],
              })
            if (r.data) {
              const p = JSON.parse(r.data)
              if (
                p.type === 'tool' ||
                p.tool === 'skill' ||
                (r.role === 'user' && p.type === 'text')
              )
                list.at(-1).parts.push({ ...p, time_created: r.pt })
            }
          }
          return list
        },
      ])
    }
    if (!plans.length)
      stats.notes.push('Неизвестная схема SQLite. Попробуйте JSON-экспорт.')
    for (const [format, table, read] of plans) {
      for (const info of db
        .prepare(
          'SELECT id,directory,project_id,time_created' +
            (db
              .prepare('PRAGMA table_info(' + table + ')')
              .all()
              .some((c) => c.name === 'parent_id')
              ? ',parent_id'
              : '') +
            ' FROM ' +
            table +
            ' ORDER BY time_created DESC',
        )
        .all()) {
        if (seen.has(info.id)) {
          stats.duplicates++
          continue
        }
        try {
          const session = normalize(info, read(info.id), format)
          if (
            !session.events.length &&
            format === 'v2' &&
            plans.length > 1 &&
            db.prepare('SELECT id FROM session WHERE id=?').get(info.id)
          )
            continue
          seen.add(info.id)
          yield session
        } catch {
          stats.skipped++
        }
      }
    }
  } finally {
    db.close()
  }
}

export function* fromExport(file) {
  const json = JSON.parse(fs.readFileSync(file, 'utf8'))
  for (const item of Array.isArray(json) ? json : [json]) {
    const { info, messages } = item.data || item
    if (typeof info?.id !== 'string' || !Array.isArray(messages))
      throw Error('format')
    yield normalize(info, messages, 'JSON')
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
  function walk(dir, depth, project) {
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
            walk(file, depth + 1, project)
        } catch {}
        continue
      }
      if (
        f.isDirectory() &&
        !f.name.startsWith('.') &&
        f.name !== 'node_modules'
      )
        walk(file, depth + 1, project)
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
            copies: (prev?.copies || 0) + 1,
          })
        }
      } catch {}
    }
  }
  function compat(root, project) {
    for (const sub of ['.agents', '.claude'])
      walk(join(root, sub, 'skills'), 0, project)
  }
  if (global) {
    compat(home, null)
    for (const root of [config, process.env.OPENCODE_CONFIG_DIR].filter(
      Boolean,
    ))
      for (const sub of ['skill', 'skills']) walk(join(root, sub), 0, null)
  }
  for (const dir of dirs) {
    if (
      typeof dir !== 'string' ||
      !path.isAbsolute(dir) ||
      /^[\\/]{2}/.test(dir)
    )
      continue
    for (const sub of ['skill', 'skills'])
      walk(join(dir, '.opencode', sub), 0, dir)
    compat(dir, dir)
  }
  return [...files.values()]
}
