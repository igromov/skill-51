import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFileSync, unlinkSync, lstatSync } from 'node:fs'
import { defaultDB } from './history.mjs'
import { connect, errors, identifier } from './opencode.mjs'
import { prepare, validate } from './report.mjs'
import { demoReport } from './demo.mjs'
import { scan } from './scan.mjs'

// A marker identifies this expanded /51 message, never a URL or access key.
const prefix = 'skill-51:session:'
const ticketFile = (id) => join(tmpdir(), 'skill-51-' + id + '.pending')
const lifetime = 10 * 60 * 1000
export function issue() {
  const id = randomBytes(12).toString('hex')
  writeFileSync(ticketFile(id), '', { flag: 'wx', mode: 0o600 })
  return prefix + id
}

export function sessionModel(id, file = defaultDB) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw Error('session')
  const ticket = ticketFile(id)
  const info = lstatSync(ticket)
  if (!info.isFile() || info.size || Date.now() - info.mtimeMs > lifetime)
    throw Error('session')
  unlinkSync(ticket)
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    db.exec(
      'PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000',
    )
    // Match the exact user turn and its assistant, never "most recent session".
    const rows = db
      .prepare(
        "SELECT json_extract(a.data,'$.model.providerID') providerID, json_extract(a.data,'$.model.id') id, json_extract(a.data,'$.model.variant') variant " +
          "FROM session_message u JOIN session_message a ON a.session_id=u.session_id AND a.type='assistant' AND a.seq=(SELECT MIN(seq) FROM session_message WHERE session_id=u.session_id AND type='assistant' AND seq>u.seq) " +
          "WHERE u.type='user' AND u.time_created>=? AND substr(json_extract(u.data,'$.text'),1,?)=? LIMIT 2",
      )
      .all(Date.now() - lifetime, prefix.length + id.length, prefix + id)
    const m = rows[0]
    if (
      rows.length !== 1 ||
      !identifier(m.id) ||
      !identifier(m.providerID) ||
      m.providerID.includes('/') ||
      (m.variant != null && !identifier(m.variant))
    )
      throw Error('session')
    return {
      providerID: m.providerID,
      id: m.id,
      variant: m.variant ?? undefined,
    }
  } finally {
    db.close()
  }
}

export function explicitModel(value) {
  const [, providerID, id, variant] =
    /^([^/]+)\/([^#]+)(?:#(.+))?$/.exec(value || '') || []
  if (
    !identifier(providerID) ||
    !identifier(id) ||
    (variant && !identifier(variant))
  )
    throw Error('model')
  return { providerID, id, variant }
}

// One bounded generation. Keep the whole usable catalogue together whenever possible.
export function packet(report, context) {
  const { examples, catalog } = report.sample
  const limit = Math.min(96000, context ? context - 1800 : 32000)
  const used = catalog.filter((k) => k.loads),
    idle = catalog.filter((k) => !k.loads)
  const ordered = []
  for (let i = 0; i < Math.max(used.length, idle.length); i++) {
    if (used[i]) ordered.push(used[i])
    if (idle[i]) ordered.push(idle[i])
  }
  let n = examples.length,
    k = Math.min(ordered.length, 1200)
  while (n >= 2) {
    try {
      const input = prepare(report, [
        ...examples.slice(0, n),
        ...ordered.slice(0, k),
      ])
      if (input.prompt.length <= limit) return input
    } catch (e) {
      if (e.message !== 'large') throw e
    }
    if (n > 12 || !k) n = Math.max(1, Math.floor(n * 0.8))
    else k = Math.floor(k * 0.8)
  }
  throw Error('large')
}

export async function revision(
  options,
  emit = () => {},
  signal = new AbortController().signal,
) {
  const filtered = await scan(options, emit)
  const report = filtered({})
  const view = ({ days = 0, exclude = [] } = {}) =>
    days || exclude.length
      ? { ...filtered({ days, exclude }), filtered: true }
      : report
  const { sample } = report
  report.findings = []
  if (options.mode === 'demo') {
    Object.assign(
      report,
      validate(JSON.stringify({ findings: demoReport(sample) }), sample),
    )
    return view
  }
  if (options.failure) {
    report.error = errors.session
    return view
  }
  if (!options.model || sample.examples.length < 2) return view
  const ctrl = new AbortController()
  const abort = () => ctrl.abort()
  signal.throwIfAborted()
  signal.addEventListener('abort', abort, { once: true })
  const deadline = setTimeout(abort, 240000)
  let client
  try {
    emit({ phase: 'Проверяю модель OpenCode' })
    client = await connect(ctrl.signal, options.env)
    const selected = await client.resolveModel(options.model)
    const { prompt, data } = packet(report, selected.context)
    report.model =
      selected.providerID +
      '/' +
      selected.id +
      (selected.variant ? '#' + selected.variant : '')
    report.coverage = {
      examples: data.examples.length,
      catalog: data.catalog.length,
    }
    const raw = await client.generate(selected, prompt, () =>
      emit({
        phase: 'Анализирую загрузки и пересечения скиллов',
        ...report.coverage,
      }),
    )
    emit({ phase: 'Проверяю выводы и ссылки на примеры' })
    try {
      Object.assign(report, validate(raw, data))
    } catch {
      throw Error('schema')
    }
  } catch (err) {
    signal.throwIfAborted()
    report.error = ctrl.signal.aborted
      ? errors.timeout
      : Object.hasOwn(errors, err.message)
        ? errors[err.message]
        : errors.provider
  } finally {
    clearTimeout(deadline)
    signal.removeEventListener('abort', abort)
    client?.close()
  }
  return view
}
