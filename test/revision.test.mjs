import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  explicitModel,
  issue,
  sessionModel,
  packet,
  revision,
} from '../skills/skill-51/lib/revision.mjs'
import { analyze } from '../skills/skill-51/lib/analyze.mjs'
import { normalize } from '../skills/skill-51/lib/history.mjs'

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'skill-51-revision-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('bind to the exact turn once, even with other sessions and a model switch', (t) => {
  const file = join(temp(t), 'sample.db')
  const db = new DatabaseSync(file)
  const marker = issue(),
    id = marker.split(':').at(-1)
  try {
    db.exec(
      'create table session_message(session_id text,seq integer,type text,time_created integer,data text)',
    )
    const insert = db.prepare('insert into session_message values(?,?,?,?,?)')
    const add = (chat, seq, type, v) =>
      insert.run(chat, seq, type, Date.now(), JSON.stringify(v))
    add('a', 1, 'user', { text: marker + '\nnode ...' })
    add('a', 2, 'assistant', {
      model: { providerID: 'corp', id: 'review', variant: 'low' },
    })
    add('b', 1, 'user', { text: 'see ' + marker })
    add('b', 2, 'assistant', { model: { providerID: 'other', id: 'other' } })
    add('a', 3, 'user', { text: 'next' })
    add('a', 4, 'assistant', { model: { providerID: 'other', id: 'other' } })
    assert.deepEqual(sessionModel(id, file), explicitModel('corp/review#low'))
    assert.throws(() => sessionModel(id, file))
    assert.throws(() => sessionModel(issue().split(':').at(-1), file))
    assert.throws(() => explicitModel('incorrect'))
  } finally {
    db.close()
  }
})
test('skip /51 activity but preserve adjacent conversation', () => {
  const text = 'Сверь контракт с ответом сервера'
  const m = normalize(
    { id: 'a', time_created: 1 },
    [
      { type: 'user', text },
      { type: 'user', text: 'skill-51:session:synthetic' },
      {
        type: 'assistant',
        content: [
          { type: 'tool', tool: 'shell', state: { status: 'completed' } },
        ],
      },
      { type: 'user', text },
    ],
    'v2',
  )
  assert.deepEqual(
    m.events.map((e) => e.prompt),
    [text, text],
  )
})
test('100 eligible descriptions in one request, smaller contexts keep both used and idle skills', () => {
  const r = analyze(
    Array.from({ length: 50 }, (_, i) =>
      normalize(
        { id: 'chat' + i, time_created: 123 },
        [
          {
            type: 'user',
            text: 'Сопоставь контракт и обязательные поля ответа',
          },
          { type: 'skill', skill: 'item' + i },
        ],
        'v2',
      ),
    ),
    Array.from({ length: 100 }, (_, i) => ({
      name: 'item' + i,
      desc: 'Compare API response with the contract',
    })),
  )
  const data = packet(r, 128000).data
  assert.equal(data.catalog.length, 100)
  assert.equal(data.examples.length, 48)
  const small = packet(r, 14000)
  assert.ok(small.prompt.length <= 12200)
  assert.ok(
    small.data.catalog.some((k) => k.loads) &&
      small.data.catalog.some((k) => !k.loads),
  )
  assert.throws(() => packet(r, 100), /large/)
})
test('empty source and unavailable session need no model call, filters preserve the report', async (t) => {
  const file = join(temp(t), 'empty.json')
  writeFileSync(file, '[]')
  const view = await revision({
    mode: 'json',
    file,
    model: explicitModel('test/missing'),
  })
  assert.equal(view().model, undefined)
  assert.deepEqual(view().findings, [])
  const error = await revision({ mode: 'example', failure: true })
  assert.match(error().error, /модель этой сессии/)
  assert.equal(error().loads, 135)
  const demo = await revision({
    mode: 'demo',
    model: explicitModel('never/send'),
  })
  assert.equal(demo().model, undefined)
  assert.ok(demo().findings.length)
  assert.ok(demo({ days: 7 }).filtered)
  assert.equal(demo({ days: 7 }).findings, undefined)
  assert.strictEqual(demo(), demo({ days: 0 }))
})
