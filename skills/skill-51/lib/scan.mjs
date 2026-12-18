import fs from 'node:fs'
import { join } from 'node:path'
import {
  database,
  catalog,
  fromExport,
  defaultDB,
  shortText,
} from './history.mjs'
import { demo, demoCatalog } from './demo.mjs'
import { analyze } from './analyze.mjs'
import { setImmediate as tick } from 'node:timers/promises'

export function resolveDB(file) {
  return file && fs.statSync(file, { throwIfNoEntry: false })?.isDirectory()
    ? join(file, 'opencode.db')
    : file || defaultDB
}

export async function scan(
  { mode, file, dir = process.cwd(), loadCatalog = catalog },
  emit = () => {},
) {
  const synthetic = mode === 'demo' || mode === 'example'
  const source = synthetic
    ? 'demo'
    : mode === 'json'
      ? 'json'
      : file
        ? 'archive'
        : 'local'
  const stats = {
    source,
    duplicates: 0,
    skipped: 0,
    notes: [],
    formats: {},
    read: 0,
    loads: 0,
    found: null,
    records: null,
    partial: 0,
    bad: 0,
    children: 0,
    empty: 0,
    ignored: 0,
    messages: 0,
  }
  const sessions = [],
    dirs = new Set(file ? [] : [dir]),
    counts = new Map()
  const progress = (phase, stage = 'scan') =>
    emit({
      phase,
      stage,
      read: stats.read,
      found: stats.found,
      loads: stats.loads,
      skipped: stats.skipped,
      partial: stats.partial,
      messages: stats.messages,
      first: [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5),
    })
  progress('Открываю историю', 'open')
  await tick()
  try {
    const rows = synthetic
      ? demo()
      : mode === 'json'
        ? fromExport(file, stats)
        : database(resolveDB(file), stats)
    let last = Date.now()
    for (const s of rows) {
      sessions.push(s)
      if (!s.unreadable) {
        stats.read++
        if (s.child) stats.children++
        if (!s.events.length) stats.empty++
        if (s.ignored) stats.ignored++
        stats.messages += s.seen
        if (s.bad) {
          stats.partial++
          stats.bad += s.bad
        }
        stats.formats[s.format] = (stats.formats[s.format] || 0) + 1
        if (!file && !synthetic) {
          if (s.directory) dirs.add(s.directory)
          if (s.worktree && s.worktree === s.project) dirs.add(s.worktree)
        }
        for (const e of s.events) {
          if (!['asked', 'tool', 'direct'].includes(e.kind)) continue
          stats.loads++
          counts.set(e.name, (counts.get(e.name) || 0) + 1)
        }
      }
      if (
        sessions.length === 1 ||
        sessions.length % 40 === 0 ||
        Date.now() - last > 150
      ) {
        progress('Читаю диалоги')
        await tick()
        last = Date.now()
      }
    }
  } catch {
    stats.unavailable = true
    stats.notes.push(
      'Чтение прервано. Проверьте формат, целостность и доступ к файлу.',
    )
  }
  stats.found ??= sessions.length
  stats.records ??= stats.found
  const gap = stats.found - stats.read - stats.skipped
  if (gap > 0) stats.skipped += gap
  if (stats.skipped)
    stats.notes.push('Не удалось прочитать диалогов — ' + stats.skipped + '.')
  if (stats.partial)
    stats.notes.push(
      'Диалогов с повреждёнными записями — ' +
        stats.partial +
        '. Остальные события в них учтены.',
    )
  progress('Сверяю каталог скиллов', 'catalog')
  await tick()
  const skills = synthetic
    ? demoCatalog
    : mode === 'json'
      ? []
      : loadCatalog(dirs)
  stats.installed = skills.length
  progress('Группирую вызовы по диалогам', 'aggregate')
  await tick()
  // An archive records usage on another machine. Today's local catalogue
  // cannot establish which versions were installed there.
  const incomplete = !!(
    file ||
    stats.skipped ||
    stats.partial ||
    stats.unavailable
  )
  const asOf = file
    ? sessions.reduce(
        (latest, s) => s.events.reduce((t, e) => Math.max(t, e.at), latest),
        0,
      )
    : 0
  return (filters = {}) => ({
    ...analyze(sessions, skills, {
      ...filters,
      incomplete,
      now: asOf || Date.now(),
    }),
    stats,
    mode,
    asOf,
  })
}
