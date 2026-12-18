import { database, catalog, fromExport, defaultDB } from './history.mjs'
import { demo, demoCatalog } from './demo.mjs'
import { analyze } from './analyze.mjs'
import { setImmediate as tick } from 'node:timers/promises'

export async function scan(
  { mode, file, dir = process.cwd() },
  emit = () => {},
) {
  const stats = {
    duplicates: 0,
    skipped: 0,
    notes: [],
    formats: {},
    read: 0,
    loads: 0,
  }
  const sessions = [],
    dirs = new Set([dir]),
    counts = new Map()
  const progress = (phase) =>
    emit({
      ...stats,
      phase,
      first: [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5),
    })
  progress('Читаю диалоги')
  await tick()
  try {
    const rows =
      mode === 'demo' || mode === 'example'
        ? demo()
        : mode === 'json'
          ? fromExport(file)
          : database(file || defaultDB, stats)
    for (const s of rows) {
      sessions.push(s)
      stats.read++
      stats.formats[s.format] = (stats.formats[s.format] || 0) + 1
      if (s.directory && !file) dirs.add(s.directory)
      for (const e of s.events) {
        if (!['asked', 'tool', 'direct'].includes(e.kind)) continue
        stats.loads++
        counts.set(e.name, (counts.get(e.name) || 0) + 1)
      }
      if (stats.read === 1 || stats.read % 40 === 0) {
        progress('Читаю диалоги')
        await tick()
      }
    }
  } catch {
    stats.notes.push(
      'Чтение прервано. Проверьте формат и доступ к файлу. Охват может быть неполным.',
    )
  }
  progress('Сверяю каталог')
  await tick()
  const skills =
    mode === 'demo' || mode === 'example'
      ? demoCatalog
      : mode === 'json'
        ? []
        : catalog(dirs)
  if (mode === 'local' && file)
    stats.notes.push(
      'Внешняя база. Каталоги проектов из её записей не читаются.',
    )
  if (mode === 'json')
    stats.notes.push(
      'В отчёте только данные экспорта. Каталоги скиллов на диске не читались.',
    )
  if (stats.skipped)
    stats.notes.push('Не удалось прочитать диалогов: ' + stats.skipped)
  progress('Группирую события и запросы')
  await tick()
  return (filters) => ({
    ...analyze(sessions, skills, {
      ...filters,
      incomplete: !!(stats.skipped || stats.notes.length),
    }),
    stats,
    mode,
  })
}
