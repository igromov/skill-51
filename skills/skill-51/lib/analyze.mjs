import { words, overlap } from '../web/match.js'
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
  { days = 0, exclude = [], now = Date.now() } = {},
) {
  const projects = projectsOf(sessions)
  const blocked = new Set(exclude)
  const cutoff = days ? now - days * 86400000 : 0
  const requests = [],
    skills = new Map(),
    active = new Set()
  let first = Infinity,
    last = 0,
    loads = 0
  function skill(name, meta = {}) {
    if (!skills.has(name))
      skills.set(name, {
        name,
        display: meta.display,
        desc: meta.desc || '',
        size: meta.size,
        copies: meta.copies,
        scope: projects.get(meta.project)?.label,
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
  for (const s of sessions) {
    const p = projects.get(s.project)
    if (blocked.has(p.id)) continue
    const resolveName = (e) =>
      s.format !== 'v2' && !skills.has(e.name)
        ? catalog.find((c) => c.display === e.name)?.name || e.name
        : e.name
    const tried = new Set(s.events.filter((e) => e.name).map(resolveName))
    for (const ev of s.events) {
      if (ev.at < cutoff) continue
      const e = { ...ev, project: p.label, session: s.id, tried }
      first = Math.min(first, e.at)
      last = Math.max(last, e.at)
      active.add(s.id)
      if (e.kind === 'user') {
        if (!s.child && e.prompt) requests.push(e)
        continue
      }
      const k = skill(resolveName(e))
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
  const clean = requests
    .filter(
      (e) =>
        e.prompt.length <= 600 &&
        !/\x60{3}|<[^>]+>|\[скрыто\]|\[путь\]|^\s*[{/]|^# /i.test(e.prompt),
    )
    .sort(recent)
  const habits = findHabits(clean, list)
  const misses = findMisses(clean, list)
  return {
    skills: list,
    loads,
    habits,
    misses,
    first: last ? first : 0,
    last,
    dialogs: active.size,
    requests: requests.length,
    projects: [...projects.values()],
    total: sessions.length,
  }
}

function findHabits(requests, skills) {
  const groups = [],
    index = new Map(),
    descriptions = new Map(skills.map((k) => [k.name, words(k.desc)]))
  for (const e of requests) {
    for (const sentence of e.prompt.split(/[\n.!?;]+/)) {
      const text = sentence.trim().replace(/^[-•]\s*/, '')
      if (text.length < 20 || text.length > 220) continue
      const tokens = words(text)
      if (tokens.length < 3) continue
      if (
        [...e.tried].some(
          (name) => overlap(tokens, descriptions.get(name) || []).length >= 2,
        )
      )
        continue
      const negative = /(^|\s)(не|никак|без|нельзя|никогда|запрещ)/i.test(text)
      const candidates = new Set(
        tokens.flatMap((t) => index.get(t)?.slice(-50) || []),
      )
      let group
      for (const g of candidates) {
        if (g.negative !== negative) continue
        const hits = overlap(tokens, g.tokens).length
        if (
          hits >= 3 &&
          (2 * hits) / (tokens.length + g.tokens.length) >= 0.76
        ) {
          group = g
          break
        }
      }
      if (!group) {
        group = { text, tokens, negative, samples: new Map() }
        groups.push(group)
        for (const t of tokens) {
          if (!index.has(t)) index.set(t, [])
          index.get(t).push(group)
        }
      }
      if (!group.samples.has(e.session))
        group.samples.set(e.session, evidence(e))
    }
  }
  return groups
    .filter((g) => g.samples.size >= 2)
    .sort((a, b) => b.samples.size - a.samples.size)
    .slice(0, 30)
    .map((g) => {
      const examples = [...g.samples.values()]
      const projects = new Set(examples.map((e) => e.project))
      const correction =
        /^(нет[ ,]|не |опять|снова|исправь)|я (же )?(просил|говорил)/i.test(
          g.text,
        )
      const rule =
        correction ||
        /(всегда|никогда|кажд|только|по умолчанию|без |не надо|пожалуйста)/i.test(
          g.text,
        )
      const related = skills
        .filter((k) => k.desc && (!k.scope || projects.has(k.scope)))
        .map((k) => [k.name, overlap(words(k.desc), g.tokens).length])
        .sort((a, b) => b[1] - a[1])[0]
      const existing =
        !rule && related?.[1] >= Math.max(3, g.tokens.length * 0.55)
          ? related[0]
          : null
      const target = rule
        ? projects.size === 1
          ? 'AGENTS.md · ' + examples[0].project
          : 'Глобальный AGENTS.md'
        : existing
          ? 'Дополнить ' + existing
          : 'Новый SKILL.md'
      return {
        text: g.text,
        kind: correction ? 'Поправка' : rule ? 'Инструкция' : 'Сценарий',
        target,
        rule,
        existing,
        count: examples.length,
        examples: examples.slice(0, 12),
      }
    })
}

function findMisses(requests, skills) {
  const index = new Map(),
    descriptions = new Map(),
    hits = new Map()
  for (const k of skills) {
    if (!k.desc) continue
    const tokens = words(k.desc)
    descriptions.set(k, tokens)
    for (const t of tokens) {
      if (!index.has(t)) index.set(t, [])
      index.get(t).push(k)
    }
  }
  for (const [k, tokens] of descriptions) {
    for (const other of new Set(tokens.flatMap((t) => index.get(t)))) {
      if (other === k) continue
      const b = descriptions.get(other),
        n = overlap(tokens, b).length
      if (n >= 3 && (2 * n) / (tokens.length + b.length) >= 0.65) {
        k.similar = other.name
        break
      }
    }
  }
  for (const e of requests) {
    const tokens = words(e.prompt)
    if (tokens.length < 3 || tokens.length > 45) continue
    for (const k of new Set(tokens.flatMap((t) => index.get(t) || []))) {
      if (
        e.tried.has(k.name) ||
        e.tried.has(k.similar) ||
        (k.scope && k.scope !== e.project)
      )
        continue
      const shared = overlap(tokens, descriptions.get(k))
      if (shared.length < 2 || shared.length / tokens.length < 0.24) continue
      if (!hits.has(k)) hits.set(k, new Map())
      const items = hits.get(k)
      if (!items.has(e.session))
        items.set(e.session, { ...evidence(e), shared })
    }
  }
  return [...hits]
    .map(([k, items]) => {
      const examples = [...items.values()].slice(0, 8)
      const controls = []
      for (const e of requests) {
        if (
          items.has(e.session) ||
          e.tried.has(k.name) ||
          e.prompt.length > 240 ||
          words(e.prompt).length < 3
        )
          continue
        if (controls.some((x) => x.prompt === e.prompt)) continue
        controls.push(evidence(e))
        if (controls.length === 4) break
      }
      return {
        name: k.name,
        desc: k.desc,
        examples,
        controls,
        count: items.size,
      }
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 25)
}
