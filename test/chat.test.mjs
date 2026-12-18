import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { reader, parseReply, chat } from '../skills/skill-51/lib/chat.mjs'
import { normalize } from '../skills/skill-51/lib/history.mjs'

const marker = 'skill-51:chat:' + 'c'.repeat(32)
const ok = '{"findings":[]}'
function storage(t, sql) {
  const dir = mkdtempSync(join(tmpdir(), 'chat51-'))
  const file = join(dir, 'test.db')
  const db = new DatabaseSync(file)
  db.exec(sql)
  const source = reader(file)
  t.after(() => {
    source.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { db, source, file }
}
const schema =
  'CREATE TABLE session_message(id TEXT,session_id TEXT,type TEXT,seq INTEGER,time_created INTEGER,data TEXT)'
test('exact session, complete text only, no reading tools or other conversations', (t) => {
  const { db, source } = storage(
    t,
    schema +
      ';CREATE TABLE session_part(session_id TEXT,message_id TEXT,ordinal INTEGER,type TEXT,data TEXT)',
  )
  const msg = db.prepare('INSERT INTO session_message VALUES(?,?,?,?,10,?)')
  const part = db.prepare('INSERT INTO session_part VALUES(?,?,?,?,?)')
  msg.run('a', '1', 'user', 1, JSON.stringify({ text: marker }))
  const poll = source.bind(marker, 1)
  assert.equal(poll(), undefined)
  msg.run('b', '2', 'assistant', 2, '{"time":{"completed":1}}')
  part.run('2', 'b', 0, 'text', '{"text":"other"}')
  msg.run('c', '1', 'assistant', 2, '{}')
  part.run('1', 'c', 0, 'reasoning', '{"text":"private"}')
  part.run('1', 'c', 1, 'tool', '{"text":"command"}')
  part.run('1', 'c', 2, 'text', JSON.stringify({ text: ok }))
  assert.equal(poll(), undefined)
  db.exec(
    'UPDATE session_message SET data=\'{"time":{"completed":1},"finish":"stop"}\' WHERE id=\'c\'',
  )
  assert.equal(poll(), ok)
  msg.run('d', '2', 'user', 3, JSON.stringify({ text: marker }))
  assert.throws(() => source.bind(marker, 1), /chatLink/)
})
test('never borrow a reply after an intervening user message', (t) => {
  const { db, source } = storage(t, schema)
  const msg = db.prepare('INSERT INTO session_message VALUES(?,?,?,?,10,?)')
  msg.run('a', '1', 'user', 1, JSON.stringify({ text: marker }))
  msg.run('b', '1', 'user', 2, '{}')
  msg.run('c', '1', 'assistant', 3, '{"time":{"completed":1}}')
  assert.throws(() => source.bind(marker, 1)(), /chatStopped/)
})
test('v1 joins by parent and excludes the whole analysis from future inputs', (t) => {
  const { db, source } = storage(
    t,
    'CREATE TABLE message(id TEXT,session_id TEXT,time_created INTEGER,data TEXT);CREATE TABLE part(id TEXT,session_id TEXT,message_id TEXT,time_created INTEGER,data TEXT)',
  )
  const put = db.prepare("INSERT INTO message VALUES(?,'chat',10,?)")
  const part = db.prepare("INSERT INTO part VALUES(?,'chat',?,10,?)")
  put.run('a', '{"role":"user"}')
  const text = { type: 'text', text: marker + '\nsample' }
  part.run('p1', 'a', JSON.stringify(text))
  put.run(
    'b',
    '{"role":"assistant","parentID":"a","finish":"stop","time":{"completed":11}}',
  )
  part.run('p2', 'b', JSON.stringify({ type: 'text', text: ok }))
  assert.equal(source.bind(marker, 1)(), ok)
  assert.equal(
    normalize(
      { id: 'c', time_created: 10 },
      [{ role: 'user', parts: [text] }],
      'v1',
    ).events.length,
    0,
  )
})
test('reject unrelated, ambiguous or invented results', () => {
  const wrap = (s) => '\x60\x60\x60json\n' + s + '\n\x60\x60\x60\n'
  assert.deepEqual(parseReply('Анализирую…\n' + wrap(ok) + 'Готово', {}), {
    findings: [],
    rejected: 0,
  })
  for (const raw of [
    'Попробуй ещё раз',
    wrap(ok) + wrap(ok),
    wrap('{"findings":[{"ids":["E99"]}]}'),
  ])
    assert.throws(() => parseReply(raw, {}))
})
test('timeout closes reader without a second model call', async (t) => {
  const { file } = storage(t, schema)
  let calls = 0
  await assert.rejects(
    chat({ prompt: 'sample' }, () => calls++, { file, timeout: 10 }),
    /timeout/,
  )
  assert.equal(calls, 1)
})
