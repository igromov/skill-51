import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import {
  normalize,
  catalog,
  database,
  scrub,
} from '../skills/skill-51/lib/history.mjs'
import { scan } from '../skills/skill-51/lib/scan.mjs'
import { analyze } from '../skills/skill-51/lib/analyze.mjs'

import { revision, packet } from '../skills/skill-51/lib/revision.mjs'
import { serve } from '../skills/skill-51/start.mjs'

const now = Date.now(),
  time = { created: now }
function temp(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'skill51-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
const user = (text) => ({ type: 'user', text, time })
const tool = (id, status = 'completed') => ({
  type: 'tool',
  name: 'skill',
  state: { status, input: { id } },
})
const stats = () => ({ notes: [], skipped: 0, duplicates: 0 })
const session = (id, ...messages) =>
  normalize({ id, directory: 'x' }, messages, 'v2')
const phrase = 'Всегда перечисляй изменённые экраны в отчёте'
const schema = `
CREATE TABLE session_v2(id TEXT PRIMARY KEY,directory TEXT,project_id TEXT,time_created INTEGER);
CREATE TABLE session_message(id TEXT PRIMARY KEY,session_id TEXT,type TEXT,seq INTEGER,time_created INTEGER,data TEXT);
CREATE INDEX lookup ON session_message(session_id,seq);
CREATE TABLE session_part(message_id TEXT,session_id TEXT,ordinal INTEGER,type TEXT,time_created INTEGER,data TEXT);
`
test('SQLite v2 direct, inline, split, errors, dedup and v1-only rows', (t) => {
  const file = join(temp(t), 'history.db'),
    db = new DatabaseSync(file)
  db.exec(
    schema +
      `
    CREATE TABLE session AS SELECT * FROM session_v2;
    CREATE TABLE message(id TEXT,session_id TEXT,time_created INTEGER,data TEXT);
    CREATE TABLE part(id TEXT,message_id TEXT,session_id TEXT,time_created INTEGER,data TEXT);
    INSERT INTO session_v2 VALUES ('s','p','1',123);
    INSERT INTO session VALUES ('s','p','1',123),('legacy','p','1',123);
    INSERT INTO message VALUES ('m','legacy',123,'{"role":"assistant"}');
    INSERT INTO part VALUES ('1','m','legacy',123,'{"type":"tool","tool":"skill","state":{"status":"completed","input":{"name":"v1-id"}}}');
  `,
  )
  const put = db.prepare("INSERT INTO session_message VALUES (?,'s',?,?,123,?)")
  put.run(
    'u',
    'user',
    1,
    JSON.stringify({ text: '/git-release подготовь релиз' }),
  )
  put.run(
    'd',
    'skill',
    2,
    JSON.stringify({ skill: 'git-release', name: 'Git Release' }),
  )
  put.run(
    'a',
    'assistant',
    3,
    JSON.stringify({ content: [tool('git-release'), tool('broken', 'error')] }),
  )
  put.run('b', 'assistant', 4, '{}')
  db.prepare("INSERT INTO session_part VALUES ('b','s',0,'tool',123,?)").run(
    JSON.stringify(tool('split')),
  )
  db.close()
  const before = fs.readFileSync(file),
    st = stats()
  const result = analyze(
    [...database(file, st)],
    [
      { name: 'git-release', display: 'Git Release' },
      { name: 'old', display: 'v1-id' },
    ],
  )
  assert.deepEqual(fs.readFileSync(file), before)
  assert.equal(st.duplicates, 1)
  assert.equal(st.skipped, 0)
  assert.equal(result.loads, 4)
  assert.equal(result.skills[0].direct, 1)
  assert.equal(result.skills[0].asked, 1)
  assert.equal(result.skills[0].dialogs, 1)
  assert.equal(result.skills.find((k) => k.name === 'old').count, 1)
  assert.equal(result.skills.find((k) => k.name === 'broken').errors, 1)
})
test('folder ID, multiline display metadata and linked skill directories', (t) => {
  const root = temp(t),
    dir = join(root, '.opencode', 'skills'),
    target = join(root, 'external')
  fs.mkdirSync(dir, { recursive: true })
  fs.mkdirSync(target)
  fs.writeFileSync(
    join(target, 'SKILL.md'),
    '---\nname: Git Release\ndescription: >\n  Build a\n  release\n---\nprivate body',
  )
  fs.symlinkSync(
    target,
    join(dir, 'git-release'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )
  fs.symlinkSync(
    dir,
    join(target, 'loop'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )
  const rows = catalog([root], false)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].name, 'git-release')
  assert.equal(rows[0].display, 'Git Release')
  assert.equal(rows[0].desc, 'Build a release')
})
test('exports and demo never discover skills from supplied paths', async (t) => {
  const root = temp(t),
    dir = join(root, '.opencode', 'skills'),
    file = join(root, 'export.json')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    join(dir, 'secret.md'),
    '---\nname: hidden\ndescription: canary\n---',
  )
  fs.writeFileSync(
    file,
    JSON.stringify([
      { info: { id: 's', directory: root }, messages: [user(phrase)] },
      {
        data: {
          info: { id: 'm' },
          messages: [{ info: { role: 'assistant', time }, parts: [tool('x')] }],
        },
      },
    ]),
  )
  const report = (await scan({ mode: 'json', file, dir: root }))({})
  assert.equal(report.dialogs, 2)
  assert.equal(report.skills.length, 1)
  assert.equal(JSON.stringify(report).includes(root), false)
  assert.equal(
    JSON.stringify((await scan({ mode: 'demo', dir: root }))({})).includes(
      'canary',
    ),
    false,
  )
})
test('empty, minimal, duplicate phrases, child, time and project exclusions', () => {
  const s = session('a', user(phrase), user(phrase)),
    other = session('b', user(phrase))
  other.project = 'y'
  assert.equal(analyze([], []).dialogs, 0)
  assert.equal(analyze([s], []).eligible, 2)
  assert.equal(analyze([s, { ...other, child: true }], []).requests, 2)
  assert.equal(analyze([s, other], [], { exclude: [1] }).dialogs, 1)
  assert.equal(
    analyze([s], [], { days: 7, now: now + 8 * 86400000 }).dialogs,
    0,
  )
})
test('no guesses from synthetic text, tool outputs or failed attempts', () => {
  const desc = 'Boundary values for negative test cases'
  const msg = user('Подбери граничные значения и негативные тест-кейсы')
  const cat = [{ name: 'qa', desc }]
  const result = analyze(
    [
      session('x', msg, {
        type: 'assistant',
        time,
        content: [tool('qa', 'error')],
      }),
    ],
    cat,
  )
  assert.equal(result.misses, undefined)
  assert.equal(result.habits, undefined)
  assert.equal(result.skills[0].errors, 1)
  assert.equal(
    analyze([session('x', { type: 'synthetic', text: msg.text, time })], cat)
      .eligible,
    0,
  )
  assert.doesNotMatch(
    scrub('password=hidden\nBearer ABC\nhttps://internal.local\na@example.com'),
    /hidden|ABC|internal|example/,
  )
})
test('loopback server requires its key, rejects foreign origins and unknown paths', async (t) => {
  const progress = []
  const view = await revision({ mode: 'demo' }, (e) => progress.push(e))
  const { server, token } = serve({ view })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const post = (headers) =>
    fetch(url + '/scan', {
      method: 'POST',
      headers,
      body: '{"days":0,"exclude":[]}',
    })
  assert.equal((await post({})).status, 403)
  for (const path of ['/models', '/preview', '/run', '/cancel'])
    assert.equal(
      (
        await fetch(url + path, {
          method: 'POST',
          headers: { 'X-Key': token },
          body: '{}',
        })
      ).status,
      403,
    )
  assert.equal(
    (await post({ 'X-Key': token, Origin: 'https://example.com' })).status,
    403,
  )
  assert.equal((await fetch(url + '/start.mjs')).status, 403)
  const res = await post({ 'X-Key': token })
  assert.equal(res.headers.get('cache-control'), 'no-store')
  const events = (await res.text())
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  assert.equal(events.at(-1).report.loads, 135)
  assert.ok(progress.some((e) => e.read === 40 && e.first.length))
  assert.equal(events.length, 1)
})
test('install twice, refuse collision without changing files', (t) => {
  const dir = temp(t)
  const install = () =>
    spawnSync(
      process.execPath,
      [
        ...process.execArgv.filter((x) => x === '--experimental-sqlite'),
        'install.mjs',
      ],
      {
        env: {
          ...process.env,
          HOME: dir,
          USERPROFILE: dir,
          XDG_CONFIG_HOME: dir,
          OPENCODE_CONFIG_DIR: dir,
        },
      },
    )
  assert.equal(install().status, 0)
  assert.equal(install().status, 0)
  const file = join(dir, 'commands', '51.md')
  assert.match(fs.readFileSync(file, 'utf8'), /--chat/)
  fs.writeFileSync(file, 'custom')
  assert.notEqual(install().status, 0)
  assert.equal(fs.readFileSync(file, 'utf8'), 'custom')
})
test('10k SQLite sessions with 20k messages', (t) => {
  const file = join(temp(t), 'bulk.db'),
    db = new DatabaseSync(file)
  db.exec(schema + 'BEGIN')
  const insert = db.prepare("INSERT INTO session_v2 VALUES (?, 'p', 'p', ?)")
  const put = db.prepare('INSERT INTO session_message VALUES (?,?,?,?,?,?)')
  for (let i = 0; i < 10000; i++) {
    const id = String(i)
    insert.run(id, now)
    put.run('u' + i, id, 'user', 1, now, JSON.stringify({ text: phrase }))
    put.run(
      'a' + i,
      id,
      'assistant',
      2,
      now,
      JSON.stringify({ content: [tool('skill-' + (i % 50))] }),
    )
  }
  db.exec('COMMIT')
  db.close()
  const result = analyze([...database(file, stats())], [])
  assert.equal(result.dialogs, 10000)
  assert.equal(result.loads, 10000)
  assert.equal(result.eligible, 10000)
  assert.equal(result.inspect('directory').length, 10000)
  assert.equal(result.eligibleDialogs, 10000)
  const { prompt, data } = packet(result, undefined, true)
  assert.ok(prompt.length <= 32000)
  assert.ok(data.examples.length > 48)
  assert.ok(data.examples.length < 10000)
  assert.ok(data.examples.some((e) => e.chat === 'D1'))
  assert.ok(data.examples.some((e) => e.chat === 'D10000'))
  assert.equal(JSON.parse(prompt.split('\n').at(-1)).totals.dialogs, 10000)
})
