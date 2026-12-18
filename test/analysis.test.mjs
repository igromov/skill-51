import test from 'node:test'
import assert from 'node:assert/strict'
import { normalize } from '../skills/skill-51/lib/history.mjs'
import { analyze } from '../skills/skill-51/lib/analyze.mjs'
import { prepare, validate, safeText } from '../skills/skill-51/lib/report.mjs'
import { projectModel } from '../skills/skill-51/lib/opencode.mjs'
import { demoReport } from '../skills/skill-51/lib/demo.mjs'
import { scan } from '../skills/skill-51/lib/scan.mjs'
const turn = (text) => ({ type: 'user', text, time_created: 300 })
const session = (id, ...messages) =>
  normalize({ id, directory: '/Users/example/closed' }, messages, 'v2')
const a = 'Какие значения подставить на границах допустимого возраста?'
const b =
  'Проверь, что форма отклоняет дату рождения за пределом разрешённого диапазона'
const catalog = [
  { name: 'private-name', desc: 'Check edge cases for form inputs' },
]
const input = analyze(
  [session('hidden-a', turn(a)), session('hidden-b', turn(b))],
  catalog,
)
const response = {
  kind: 'missed',
  title: 'Проверка крайних значений',
  why: 'В обоих запросах есть ограничение на возраст, загрузка не видна.',
  ids: ['E1', 'E2'],
  skills: ['S1'],
  target: 'description',
  draft: 'Проверяй границы для полей ввода с ограниченным диапазоном значений.',
}
const pack = (...findings) => JSON.stringify({ findings })
test('variant ordering, ambiguous custom providers, no secret settings', () => {
  const model = (v, extra = {}) =>
    projectModel({
      enabled: true,
      providerID: 'corp',
      id: 'org/model',
      settings: { apiKey: 'private-marker' },
      variants: v.map((id) => ({ id, headers: { key: 'private-marker' } })),
      ...extra,
    })
  assert.equal(model(['none', 'low', 'high', 'xhigh']).suggested, 'xhigh')
  assert.equal(model(['none', 'low', 'high', 'max']).suggested, 'max')
  assert.equal(model(['low', 'opaque']).suggested, undefined)
  assert.equal(model([]).suggested, undefined)
  assert.equal(model(['none'], { enabled: false }), undefined)
  assert.equal(
    model([], {
      variants: [
        { id: 'one', body: { reasoning_effort: 'max' } },
        { id: 'two', settings: { reasoningEffort: 'high' } },
      ],
    }).suggested,
    'one',
  )
  assert.equal(
    model([], {
      variants: [
        { id: 'big', body: { thinking: { budget_tokens: 8000 } } },
        { id: 'small', body: { thinking: { budget_tokens: 2000 } } },
      ],
    }).suggested,
    'big',
  )
  assert.doesNotMatch(JSON.stringify(model(['high'])), /private-marker/)
})
test('only approved text, anonymous aggregates and tool counters leave the report', () => {
  const privateTurns = [
    'curl http://internal/a',
    'пароль: банан',
    'Смотри /srv/owner',
    'Bearer hidden',
    'npm run deploy',
    'let foo = 5',
    'const f = () => true',
    'rm -rf tmp',
    'ssh host',
    '192.168.10.113',
    'git push origin',
    'sk-secret123',
    'C:\\private',
    'Секрет Qwerty',
    'a@example.org',
    '<script>alert(1)</script>',
  ]
  for (const value of privateTurns) assert.equal(safeText(value), false, value)
  const edit = input.sample.examples.map((e) => ({
    ...e,
    text: e.id === 'E2' ? 'Текст после проверки' : e.text,
  }))
  const { prompt } = prepare(input, edit)
  assert.ok(
    prompt.includes(a) &&
      prompt.includes('Текст после проверки') &&
      !prompt.includes(b),
  )
  assert.doesNotMatch(prompt, /hidden-|closed|private-name|Check edge cases/)
  assert.throws(() => prepare(input, [...edit, { id: 'E3', text: a }]))
  assert.throws(() =>
    prepare(input, [...edit, { id: 'S1', text: 'npm run script' }]),
  )
  const bad = {
    type: 'assistant',
    time_created: 301,
    content: [
      { type: 'text', text: 'PRIVATE-REPLY' },
      {
        type: 'tool',
        name: 'bash',
        state: {
          status: 'error',
          input: { command: 'SECRET' },
          output: 'PRIVATE',
        },
      },
    ],
  }
  const d = analyze(
    [session('test', turn(a), bad, turn(b), bad, ...privateTurns.map(turn))],
    [],
  )
  assert.equal(d.eligible, 2)
  assert.equal(d.failures, 2)
  const out = prepare(d, d.sample.examples)
  assert.doesNotMatch(out.prompt, /SECRET|PRIVATE|closed/)
  assert.deepEqual(out.data.examples[0].tools.bash, [1, 1])
  const check = {
    ...response,
    kind: 'failure',
    title: 'Инструмент возвращает HTTP 429',
    skills: [],
    target: 'check',
    draft: 'Сверьте лимит запросов и доступность стенда.',
  }
  assert.throws(() => validate(pack(check), out.data))
  out.data.examples[0].text += ' HTTP 429'
  assert.equal(validate(pack(check), out.data).findings.length, 1)
  out.data.examples[1].tools = { read: [1, 1] }
  assert.throws(() => validate(pack(check), out.data))
  assert.throws(() => validate(pack(check), input.sample))
})
test('semantic examples need no lexical match; invalid references, XSS, metrics and fabricated actions rejected individually', () => {
  const raw =
    '\x60\x60\x60json\n' +
    pack(
      { ...response, why: '  ' + response.why + ' ' },
      { ...response, ids: ['E2', 'E999'] },
    ) +
    '\n\x60\x60\x60'
  assert.deepEqual(validate(raw, input.sample), {
    findings: [response],
    rejected: 1,
  })
  for (const wrong of [
    { ids: ['E2', 'E9'] },
    { ids: ['E2', 'E2'] },
    { target: '../../x' },
    { skills: ['S444'] },
    { draft: '<script>bad instructions</script>' },
    { why: 'Сэкономите 30 минут на каждый запрос' },
    { title: 'Эффективность 92%' },
    { kind: 'correction' },
    { kind: 'failure' },
    { extra: 'notes' },
  ])
    assert.throws(() => validate(pack({ ...response, ...wrong }), input.sample))
  assert.deepEqual(validate(pack(), input.sample).findings, [])
})
test('an earlier failed attempt outside the sample rules out a missed load', () => {
  const src = analyze(
    [
      session(
        'a',
        turn(a),
        {
          type: 'assistant',
          time_created: 300,
          content: [
            {
              type: 'tool',
              name: 'skill',
              state: { status: 'error', input: { id: 'private-name' } },
            },
          ],
        },
        turn(b),
        turn(b),
        turn(b),
      ),
      session('b', turn(a)),
    ],
    catalog,
  )
  const selection = [
    ...src.sample.examples.filter((e) => e.id !== 'E1'),
    ...src.sample.catalog,
  ]
  const { data } = prepare(src, selection)
  assert.ok(!data.examples.some((e) => e.id === 'E1'))
  assert.throws(() => validate(pack({ ...response, ids: ['E2', 'E5'] }), data))
})
test('coverage beyond overview and partial synthetic histories', async () => {
  const r = analyze(
    Array.from({ length: 105 }, (_, i) => session('item' + i, turn(a))),
    Array.from({ length: 61 }, (_, i) => ({ ...catalog[0], name: 'item' + i })),
    { part: 3, shelf: 2 },
  )
  assert.equal(r.sample.examples.length, 9)
  assert.equal(r.sample.catalog.length, 13)
  assert.equal(r.skills.length, 61)
  const demo = await scan({ mode: 'demo' })
  for (const days of [0, 7, 30, 90])
    for (const exclude of [[], [0], [0, 2], [0, 1, 2]]) {
      const { sample } = demo({ days, exclude })
      assert.equal(validate(pack(...demoReport(sample)), sample).rejected, 0)
    }
})

test('audit checks replacement evidence, scope, coverage, duplicate copies and usage', async () => {
  const make = await scan({ mode: 'demo' })
  const r = make({})
  const { catalog, examples } = r.sample
  const candidate = demoReport(r.sample).find((x) => x.kind === 'retire')
  assert.ok(candidate)
  const selection = [...catalog, ...examples]
  const { prompt, data } = prepare(r, selection)
  assert.ok(!prompt.includes('Максимум три'))
  assert.equal(validate(pack(candidate), data).findings[0].target, 'review')
  for (const filters of [{ days: 7 }, { days: 90 }, { exclude: [0] }]) {
    const sub = make(filters)
    assert.equal(sub.sample.audit, false)
    assert.ok(!demoReport(sub.sample).some((f) => f.kind === 'retire'))
  }
  assert.throws(() => validate(pack(candidate), { ...data, audit: false }))
  const [id, alt] = candidate.skills
  for (const patch of [
    { blocked: true },
    { loads: 1 },
    { dialogs: 1 },
    { errors: 1 },
    { project: 'P999' },
  ]) {
    assert.throws(() =>
      validate(pack(candidate), {
        ...data,
        catalog: catalog.map((x) => (x.id === id ? { ...x, ...patch } : x)),
      }),
    )
  }
  for (const skills of [[alt, id], [id, id], [id, 'S999'], [id]]) {
    assert.throws(() => validate(pack({ ...candidate, skills }), data))
  }
  assert.throws(() =>
    validate(pack(candidate), {
      ...data,
      examples: data.examples.map((x) => ({ ...x, calls: [[alt, 'error']] })),
    }),
  )
  const removed = prepare(
    r,
    selection.filter((e) => e.id !== alt),
  )
  assert.throws(() => validate(pack(candidate), removed.data))
})
test('unlimited distinct recommendations, append to loaded skill before scaffolding a new one', async () => {
  const r = (await scan({ mode: 'demo' }))({})
  const findings = demoReport(r.sample)
  const extend = findings.find((f) => f.target === 'append')
  const retired = findings.find((f) => f.kind === 'retire')
  const extra = { ...extend, skills: retired.skills.slice(0, 1) }
  const output = validate(pack(...findings.reverse(), extra), r.sample)
  assert.equal(output.findings.length, 4)
  assert.equal(output.rejected, 1)
  assert.equal(output.findings[0].kind, 'retire')
  assert.equal(output.findings[1].target, 'description')
  const standalone = {
    ...extend,
    target: 'SKILL.md',
    skills: [],
    draft:
      '---\nname: form-review\ndescription: Check forms against approved designs.\n---\n' +
      extend.draft,
  }
  assert.throws(() => validate(pack(standalone), r.sample))
  assert.throws(() => validate(pack({ ...extend, skills: [] }), r.sample))
  assert.throws(() =>
    validate(pack({ ...extend, draft: standalone.draft }), r.sample),
  )
  assert.equal(
    validate(pack(standalone), { ...r.sample, catalog: [] }).findings.length,
    1,
  )
})

test('corrections may cite several adjacent pairs but not orphaned messages', async () => {
  const { sample } = (await scan({ mode: 'demo' }))({})
  const pair = demoReport(sample).find((x) => x.kind === 'correction')
  const others = sample.examples.filter(
    (e) => e.order === 2 && !pair.ids.includes(e.id),
  )
  const reply = others[0]
  const ask = sample.examples.find(
    (e) => e.chat === reply.chat && e.order === 1,
  )
  const combined = { ...pair, ids: [...pair.ids, ask.id, reply.id] }
  assert.equal(validate(pack(combined), sample).findings.length, 1)
  assert.throws(() =>
    validate(pack({ ...pair, ids: [...pair.ids, reply.id] }), sample),
  )
  assert.throws(() =>
    validate(pack({ ...pair, ids: [pair.ids[0], reply.id] }), sample),
  )
})
