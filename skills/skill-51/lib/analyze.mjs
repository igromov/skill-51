import { sample, safeText } from './report.mjs'
import { projectLabel, shortText } from './history.mjs'

const successful = new Set(['asked', 'direct', 'tool'])
const recent = (a, b) => b.at - a.at
const readable = (t) => !!t && t.replace(/\[[^\]]+\]/g, '').trim().length >= 3
export function projectsOf(sessions) {
  const projects = new Map(),
    used = new Set()
  for (const s of sessions) {
    let p = projects.get(s.project)
    if (!p) {
      const folder =
        projectLabel(s.worktree) ||
        projectLabel(s.directory) ||
        projectLabel(s.path)
      const base = s.projectName || folder || projectLabel(s.project)
      const id = projects.size
      const origin = s.projectName
        ? 'name'
        : folder
          ? 'folder'
          : base && base !== 'Без проекта'
            ? 'id'
            : 'missing'
      let label = base || 'Проект ' + (id + 1)
      if (used.has(label) && folder && folder !== label) label += ' · ' + folder
      const head = label
      for (let n = 2; used.has(label); n++) label = head + ' · ' + n
      used.add(label)
      p = {
        id,
        label,
        origin,
        folder: folder !== base ? folder : undefined,
        dialogs: 0,
        loads: 0,
        last: 0,
      }
      projects.set(s.project, p)
    }
    p.dialogs++
    const title = readable(s.title)
      ? s.title
      : shortText(
          s.events.find((e) => e.kind === 'user' && readable(e.prompt))?.prompt,
          95,
        )
    if (!p.example && title) p.example = title
    p.last = Math.max(
      p.last,
      s.events.at(-1)?.at || s.updated || s.created || 0,
    )
    for (const ev of s.events) if (successful.has(ev.kind)) p.loads++
  }
  return projects
}

export function analyze(
  sessions,
  catalog,
  { days = 0, exclude = [], incomplete = false, now = Date.now() } = {},
) {
  const projects = projectsOf(sessions),
    blocked = new Set(exclude)
  const cutoff = days ? now - days * 86400000 : 0
  const turns = [],
    skills = new Map(),
    chats = new Map(),
    bySkill = new Map()
  const directory = []
  let first = Infinity,
    last = 0,
    loads = 0,
    requests = 0,
    operations = 0,
    failures = 0,
    eligible = 0,
    dialogs = 0
  const roots = new Map(
    sessions.filter((s) => s.directory).map((s) => [s.directory, s.project]),
  )
  const aliases = new Map(
    catalog.filter((c) => c.display).map((c) => [c.display, c.name]),
  )
  function skill(name, meta) {
    if (!skills.has(name)) {
      const scope = meta?.project
        ? projects.get(roots.get(meta.project) ?? meta.project)
        : undefined
      skills.set(name, {
        name,
        display: meta?.display,
        desc: meta?.desc || '',
        size: meta?.size,
        copies: meta?.copies,
        sources: meta?.sources || [],
        origin: !meta
          ? 'history'
          : meta.source === 'demo'
            ? 'demo'
            : meta.project
              ? 'project'
              : 'global',
        scope: scope?.label,
        projectRef: scope ? 'P' + (scope.id + 1) : undefined,
        count: 0,
        errors: 0,
        pending: 0,
        asked: 0,
        direct: 0,
        dialogs: new Set(),
        usage: new Map(),
        last: 0,
      })
      bySkill.set(name, [])
    }
    return skills.get(name)
  }
  for (const c of catalog)
    if (
      !c.project ||
      !blocked.has(projects.get(roots.get(c.project) ?? c.project)?.id)
    )
      skill(c.name, c)
  for (const [index, s] of sessions.entries()) {
    const p = projects.get(s.project)
    if (blocked.has(p.id)) continue
    const resolveName = (e) =>
      s.format !== 'v2' && !skills.has(e.name)
        ? aliases.get(e.name) || e.name
        : e.name
    const chat = 'D' + (index + 1)
    const attempted = [
      ...new Set(s.events.filter((e) => e.name).map(resolveName)),
    ]
    let turn,
      order = 0,
      active = false
    const ref = {
      chat,
      project: p.id,
      format: s.format,
      title: readable(s.title) ? s.title : '',
      child: s.child,
      bad: s.bad || 0,
      unreadable: s.unreadable,
      ignored: s.ignored || 0,
      seen: s.seen || 0,
      at: 0,
      requests: 0,
      eligible: 0,
      loads: 0,
    }
    const lines = []
    for (const ev of s.events) {
      if (ev.kind === 'user') {
        turn = null
        order++
      }
      if (ev.at < cutoff) continue
      ref.at = Math.max(ref.at, ev.at)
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
      active = true
      first = Math.min(first, ev.at)
      last = Math.max(last, ev.at)
      if (ev.kind === 'user') {
        if (ev.prompt) {
          ref.requests++
          if (!ref.title)
            ref.preview ??= readable(ev.prompt)
              ? shortText(ev.prompt, 85)
              : undefined
          lines.push({
            at: ev.at,
            kind: 'user',
            text: ev.prompt,
            order,
            truncated: ev.truncated,
          })
          if (!s.child) {
            requests++
            if (safeText(ev.prompt)) {
              ref.eligible++
              turn = {
                id: 'E' + ++eligible,
                chat,
                project: 'P' + (p.id + 1),
                at: ev.at,
                order,
                attempted,
                text: ev.prompt,
                tools: {},
                calls: [],
              }
              turns.push(turn)
            }
          }
        }
        continue
      }
      const k = skill(resolveName(ev))
      if (turn) turn.calls.push([k.name, ev.kind])
      lines.push({ at: ev.at, kind: ev.kind, name: k.name, order })
      const usage = k.usage.get(p.id) || {
        id: p.id,
        count: 0,
        errors: 0,
        pending: 0,
      }
      k.usage.set(p.id, usage)
      bySkill
        .get(k.name)
        .push({
          project: p.id,
          chat,
          order,
          at: ev.at,
          kind: ev.kind,
          prompt: shortText(ev.prompt, 270),
        })
      if (successful.has(ev.kind)) {
        k.count++
        usage.count++
        ref.loads++
        loads++
        k.dialogs.add(s.id)
        k.last = Math.max(k.last, ev.at)
        if (ev.kind !== 'tool') k[ev.kind]++
      } else if (ev.kind === 'error') {
        k.errors++
        usage.errors++
      } else {
        k.pending++
        usage.pending++
      }
    }
    if (active) dialogs++
    if (!days || ref.at) {
      ref.at ||= s.updated || s.created || 0
      ref.title ||=
        ref.preview ||
        (ref.ignored ? 'Ревизия скиллов' : 'Диалог ' + (index + 1))
      delete ref.preview
      directory.push(ref)
      chats.set(chat, { ...ref, lines })
    }
  }
  const list = [...skills.values()].sort(
    (a, b) =>
      b.count - a.count || b.last - a.last || a.name.localeCompare(b.name),
  )
  for (const k of list) {
    k.dialogs = k.dialogs.size
    k.usage = [...k.usage.values()].sort((a, b) => b.count - a.count)
  }
  const audit =
    !days && !blocked.size && !incomplete && last - first >= 30 * 86400000
  const data = { ...sample(turns, list), audit }
  const eligibleDialogs = directory.filter((d) => d.eligible).length
  directory.sort(recent)
  // Keep the full local index off the wire until the corresponding drawer is opened.
  function inspect(kind, key) {
    if (kind === 'directory') return directory
    if (kind === 'chat') return chats.get(key)
    if (kind === 'skill' && bySkill.has(key)) {
      const groups = new Map()
      for (const row of bySkill.get(key)) {
        const key = row.chat + '-' + row.order
        if (!groups.has(key))
          groups.set(key, {
            ...row,
            title: chats.get(row.chat)?.title,
            events: [],
          })
        const g = groups.get(key)
        g.at = Math.max(g.at, row.at)
        g.events.push({ kind: row.kind, at: row.at })
      }
      return [...groups.values()].sort(recent)
    }
  }
  const titles = Object.fromEntries(
    data.examples.map((e) => [e.chat, chats.get(e.chat)?.title]),
  )
  return {
    skills: list,
    loads,
    requests,
    operations,
    failures,
    eligible,
    eligibleDialogs,
    sample: data,
    first: last ? first : 0,
    last,
    dialogs,
    projects: [...projects.values()],
    total: sessions.length,
    inspect,
    titles,
  }
}
