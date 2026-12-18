import { sample, safeText } from './report.mjs'
import { scrub } from './history.mjs'

const recent = (a, b) => b.at - a.at
const successful = new Set(['asked', 'direct', 'tool'])
const label = (p) =>
  scrub(p.split(/[\\/]/).filter(Boolean).at(-1) || 'Без проекта').slice(0, 65)
const evidence = (e) => ({
  project: e.project,
  at: e.at,
  prompt: e.prompt.slice(0, 320),
  kind: e.kind,
})
export function projectsOf(sessions) {
  const projects = new Map()
  const counts = new Map()
  for (const s of sessions) {
    if (projects.has(s.project)) continue
    const base = label(s.project)
    const n = (counts.get(base) || 0) + 1
    counts.set(base, n)
    projects.set(s.project, {
      id: projects.size,
      label: base + (n > 1 ? ' · ' + n : ''),
    })
  }
  return projects
}

export function analyze(
  sessions,
  catalog,
  {
    days = 0,
    exclude = [],
    part = 0,
    shelf = 0,
    incomplete = false,
    now = Date.now(),
  } = {},
) {
  const projects = projectsOf(sessions)
  const blocked = new Set(exclude)
  const cutoff = days ? now - days * 86400000 : 0
  const turns = [],
    skills = new Map(),
    active = new Set()
  let first = Infinity,
    last = 0,
    loads = 0,
    requests = 0,
    operations = 0,
    failures = 0,
    eligible = 0
  function skill(name, meta = {}) {
    if (!skills.has(name))
      skills.set(name, {
        name,
        display: meta.display,
        desc: meta.desc || '',
        size: meta.size,
        copies: meta.copies,
        scope: projects.get(meta.project)?.label,
        projectRef: meta.project
          ? 'P' + ((projects.get(meta.project)?.id ?? -1) + 1)
          : undefined,
        count: 0,
        errors: 0,
        pending: 0,
        asked: 0,
        direct: 0,
        dialogs: new Set(),
        examples: [],
        last: 0,
      })
    return skills.get(name)
  }
  for (const c of catalog)
    if (!c.project || !blocked.has(projects.get(c.project)?.id))
      skill(c.name, c)
  let conversation = 0
  for (const s of sessions) {
    const p = projects.get(s.project)
    if (blocked.has(p.id)) continue
    const resolveName = (e) =>
      s.format !== 'v2' && !skills.has(e.name)
        ? catalog.find((c) => c.display === e.name)?.name || e.name
        : e.name
    const chat = 'D' + ++conversation
    const attempted = [
      ...new Set(s.events.filter((e) => e.name).map(resolveName)),
    ]
    let turn,
      order = 0
    for (const ev of s.events) {
      if (ev.kind === 'user') {
        turn = null
        order++
      }
      if (ev.at < cutoff) continue
      if (ev.kind === 'operation') {
        operations++
        if (ev.failed) failures++
        if (turn) {
          const op = (turn.tools[ev.tool] ??= [0, 0])
          op[0]++
          if (ev.failed) op[1]++
        }
        continue
      }
      const e = { ...ev, project: p.label, session: s.id }
      first = Math.min(first, e.at)
      last = Math.max(last, e.at)
      active.add(s.id)
      if (e.kind === 'user') {
        if (!s.child && e.prompt) {
          requests++
          if (safeText(e.prompt)) {
            turn = {
              id: 'E' + ++eligible,
              chat,
              project: 'P' + (p.id + 1),
              at: e.at,
              order,
              attempted,
              text: e.prompt,
              tools: {},
              calls: [],
            }
            turns.push(turn)
          }
        }
        continue
      }
      const k = skill(resolveName(e))
      if (turn) turn.calls.push([k.name, e.kind])
      k.examples.push(evidence(e))
      if (successful.has(e.kind)) {
        k.count++
        loads++
        k.dialogs.add(s.id)
        k.last = Math.max(k.last, e.at)
        if (e.kind !== 'tool') k[e.kind]++
      } else if (e.kind === 'error') k.errors++
      else k.pending++
    }
  }
  const list = [...skills.values()].sort(
    (a, b) =>
      b.count - a.count || b.last - a.last || a.name.localeCompare(b.name),
  )
  for (const k of list) {
    k.dialogs = k.dialogs.size
    k.examples = k.examples.sort(recent).slice(0, 30)
  }

  const audit =
    !days && !blocked.size && !incomplete && last - first >= 30 * 86400000
  return {
    skills: list,
    loads,
    requests,
    operations,
    failures,
    eligible,
    sample: { ...sample(turns, list, part, shelf), audit },
    first: last ? first : 0,
    last,
    dialogs: active.size,
    projects: [...projects.values()],
    total: sessions.length,
  }
}
