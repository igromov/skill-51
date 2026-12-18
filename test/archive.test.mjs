import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  rmSync,
  existsSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scan } from '../skills/skill-51/lib/scan.mjs'
import {
  projectLabel,
  scrub,
  normalize,
} from '../skills/skill-51/lib/history.mjs'
import { analyze } from '../skills/skill-51/lib/analyze.mjs'
import { packet, revision } from '../skills/skill-51/lib/revision.mjs'
import { serve } from '../skills/skill-51/start.mjs'

const day = 86400000,
  now = 1635600000000
function directory(t) {
  const root = mkdtempSync(join(tmpdir(), 'skill-51 archive '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
const schema = `
 PRAGMA journal_mode=WAL;
 CREATE TABLE project(id TEXT PRIMARY KEY,name TEXT,worktree TEXT);
 CREATE TABLE session_v2(id TEXT PRIMARY KEY,project_id TEXT,directory TEXT,title TEXT,parent_id TEXT,time_created INT);
 CREATE TABLE session_message(id TEXT PRIMARY KEY,session_id TEXT,type TEXT,seq INT,time_created INT,data TEXT);
 CREATE INDEX lookup ON session_message(session_id,seq);
 CREATE TABLE session_part(message_id TEXT,session_id TEXT,ordinal INT,type TEXT,time_created INT,data TEXT);
 CREATE TABLE session AS SELECT * FROM session_v2;
 CREATE TABLE message(id TEXT,session_id TEXT,time_created INT,data TEXT);
 CREATE TABLE part(id TEXT,message_id TEXT,session_id TEXT,time_created INT,data TEXT);
`
function make(t) {
  const root = directory(t)
  const file = join(root, 'opencode.db')
  const db = new DatabaseSync(file)
  db.exec(
    schema +
      `
 INSERT INTO project VALUES ('a','Интеграции','/Users/sample/alpha'),('b',NULL,'C:\\work\\checkout-and-payment-test-automation'),('empty',NULL,'/');
 INSERT INTO session_v2 VALUES ('split','a','/Users/sample/alpha/src','Собрать отчёт по релизу',NULL,${now}),('none','empty',NULL,'Пустой',NULL,${now}),('corrupt','b',NULL,'Диалог с ошибкой','split',${now - 12 * day});
 INSERT INTO session VALUES ('split','a',NULL,NULL,NULL,${now}),('legacy','a','/Users/sample/alpha','Сверка заявок',NULL,${now - 15 * day});
 INSERT INTO message VALUES ('m1','legacy',${now - 15 * day},'{"role":"user"}');
 INSERT INTO part VALUES ('p','m1','legacy',${now - 15 * day},'{"type":"text","text":"Сверь заявки и отчёт по релизу"}');
 INSERT INTO session_message VALUES ('m2','split','user',1,${now},'{}'),('a1','split','assistant',2,${now},'{}'),('bad','corrupt','user',1,${now - 12 * day},'invalid'),('ok','corrupt','skill',2,${now - 12 * day},'{"skill":"review"}');
 INSERT INTO session_part VALUES ('m2','split',0,'text',${now},'{"text":"Проверь отчёт перед релизом"}'),('a1','split',0,'tool',${now},'{"tool":"skill","state":{"status":"completed","input":{"name":"review"},"output":"NEVER_EXPORT"}}'),('a1','split',1,'text',${now},'{"text":"PRIVATE_REPLY"}');
 `,
  )
  db.close()
  for (const f of ['memory.json', 'settings.json', 'preferences.json'])
    writeFileSync(join(root, f), '{"hidden":"NEVER_READ"}')
  return { root, file }
}
test('OpenChamber copy: folders, project metadata, old timestamps, split v2 and v1, no adjacent profiles', async (t) => {
  const { file, root } = make(t)
  const snapshot = () =>
    readdirSync(root).map((f) => [f, readFileSync(join(root, f))])
  const before = snapshot()
  const steps = []
  const loadCatalog = (dirs) => {
    assert.deepEqual([...dirs], [])
    return [
      {
        name: 'review',
        desc: 'Check the release report for missing changes',
        sources: ['opencode/skills'],
      },
    ]
  }
  const view = await revision({ mode: 'local', file: root, loadCatalog }, (e) =>
    steps.push(e),
  )
  const r = view()
  assert.deepEqual(snapshot(), before)
  assert.equal(r.stats.source, 'archive')
  assert.equal(r.stats.records, 5)
  assert.equal(r.stats.found, 4)
  assert.equal(r.stats.read, 4)
  assert.equal(r.stats.partial, 1)
  assert.equal(r.stats.empty, 1)
  assert.equal(r.stats.children, 1)
  assert.equal(r.stats.duplicates, 1)
  assert.equal(r.stats.skipped, 0)
  assert.equal(r.stats.messages, 5)
  assert.equal(r.asOf, now)
  assert.equal(r.sample.audit, false)
  assert.equal(r.skills[0].origin, 'global')
  assert.equal(r.loads, 2)
  assert.equal(view({ days: 7 }).loads, 1)
  assert.equal(view({ days: 7 }).dialogs, 1)
  assert.equal(view({ days: 30 }).dialogs, 3)
  assert.equal(view({ days: 7 }).inspect('skill', 'review').length, 1)
  const all = r.inspect('directory')
  assert.equal(all.length, 4)
  assert.equal(all.filter((d) => d.bad).length, 1)
  const first = r.inspect('skill', 'review')[0]
  assert.equal(first.title, 'Собрать отчёт по релизу')
  assert.equal(first.prompt, 'Проверь отчёт перед релизом')
  assert.equal(r.inspect('chat', first.chat).lines.length, 2)
  const p = r.projects.find((x) => x.label === 'Интеграции')
  assert.equal(p.dialogs, 2)
  assert.equal(p.folder, 'alpha')
  assert.equal(
    r.projects.find((x) => x.label === 'checkout-and-payment-test-automation')
      .loads,
    1,
  )
  assert.equal(view({ exclude: [p.id] }).loads, 1)
  assert.ok(steps.some((e) => e.read === 1 && e.found === 4))
  assert.ok(steps.some((e) => e.read === 4 && e.found === 4 && e.loads === 2))
  const { prompt } = packet(r, undefined, true)
  assert.match(prompt, /Сверь заявки и отчёт/)
  assert.match(prompt, /Проверь отчёт перед релизом/)
  assert.doesNotMatch(
    prompt,
    /Собрать отчёт|Интеграции|checkout|alpha|Users|NEVER_|PRIVATE_|Сверка заявок/,
  )
  assert.doesNotMatch(
    JSON.stringify([r, all, r.inspect('chat', first.chat)]),
    /NEVER_|PRIVATE_|Users|скрыто/,
  )
  assert.equal(
    (await scan({ mode: 'local', file, loadCatalog }))().loads,
    r.loads,
  )
})

test('anonymous projects are distinguishable, labels and prompts do not expose credentials', () => {
  for (const bad of [
    'a'.repeat(40),
    '/Users/name',
    'C:\\Users\\name',
    'https://invalid/proj',
    '/Users/sample/ghp_synthetic',
    'prj_' + 'Z'.repeat(34),
  ])
    assert.equal(projectLabel(bad), '')
  assert.equal(projectLabel('/Users/sample/Release QA'), 'Release QA')
  const rows = ['a', 'b'].map((id) =>
    normalize(
      { id, projectID: id.repeat(40), time_created: now },
      [{ type: 'user', text: 'Проверь проект ' + id }],
      'v1',
    ),
  )
  const report = analyze(rows, [])
  assert.deepEqual(
    report.projects.map((p) => p.label),
    ['Проект 1', 'Проект 2'],
  )
  assert.equal(report.projects[0].example, 'Проверь проект a')
  const text = scrub(
    'Содержимое /Users/example/private и https://example.invalid\nAuthorization: Bearer private-key\nA@example.ru',
  )
  assert.match(text, /\[путь\]/)
  assert.match(text, /\[ссылка\]/)
  assert.match(text, /\[ключ\]/)
  assert.match(text, /\[почта\]/)
  assert.doesNotMatch(text, /private|example|скрыто/)
  assert.equal(
    scrub('Проверь task-list и backlog'),
    'Проверь task-list и backlog',
  )
})

test('unreadable sessions remain visible and migrated empty shells never obscure older events', async (t) => {
  const { file } = make(t)
  const db = new DatabaseSync(file)
  db.exec(
    "DROP TABLE session_message; INSERT INTO session VALUES ('empty2','b',NULL,'previous',NULL,123);",
  )
  db.close()
  const r = (await scan({ mode: 'local', file, loadCatalog: () => [] }))()
  assert.equal(r.stats.read, 3)
  assert.equal(r.stats.skipped, 2)
  assert.equal(r.stats.found, 5)
  assert.equal(r.inspect('directory').filter((d) => d.unreadable).length, 2)
  assert.equal(r.sample.audit, false)
})
test('over 30 load groups open by conversation, repeat attempts stay grouped', () => {
  const rows = Array.from({ length: 95 }, (_, i) =>
    normalize(
      { id: String(i), title: 'Title ' + i, time_created: now - i * day },
      [
        { type: 'user', text: 'Проверь обязательные поля формы' },
        { type: 'skill', skill: 'forms' },
        { type: 'skill', skill: 'forms' },
      ],
      'v2',
    ),
  )
  const r = analyze(rows, [])
  const list = r.inspect('skill', 'forms')
  assert.equal(list.length, 95)
  assert.equal(r.loads, 190)
  assert.equal(list.at(-1).events.length, 2)
  assert.equal(r.inspect('chat', list.at(-1).chat).title, 'Title 94')
  assert.equal(packet(r, undefined, true).data.examples.length, 95)
})
test('progress arrives before completion, details stay authenticated and never rerun the analysis', async (t) => {
  let finish,
    ran = 0
  const waiting = new Promise((resolve) => {
    finish = resolve
  })
  const { server, token } = serve({
    run: async (emit) => {
      ran++
      emit({ stage: 'scan', phase: 'Читаю диалоги', read: 1, found: 2 })
      await waiting
      return revision({ mode: 'demo' })
    },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    finish()
    server.close()
  })
  const post = (route, data = {}, headers = {}) =>
    fetch('http://127.0.0.1:' + server.address().port + '/' + route, {
      method: 'POST',
      headers: { 'X-Key': token, ...headers },
      body: JSON.stringify({ days: 0, exclude: [], ...data }),
    })
  const res = await post('scan')
  const reader = res.body.getReader()
  const first = await reader.read()
  assert.equal(JSON.parse(new TextDecoder().decode(first.value)).read, 1)
  finish()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    rest += new TextDecoder().decode(value)
  }
  assert.equal(JSON.parse(rest.trim()).report.total, 124)
  const req = { kind: 'directory' }
  assert.equal((await post('detail', req, { 'X-Key': 'wrong' })).status, 403)
  assert.equal(
    (await post('detail', req, { Origin: 'https://invalid.example' })).status,
    403,
  )
  assert.equal((await (await post('detail', req)).json()).detail.length, 124)
  assert.ok(
    (await (await post('detail', { kind: 'chat', key: '../' })).json()).error,
  )
  assert.equal(ran, 1)
})
test('archive command is optional, refuses collisions and removes only managed shortcuts', (t) => {
  const { root } = make(t)
  const config = join(root, 'config')
  const run = (...args) =>
    spawnSync(process.execPath, ['install.mjs', ...args], {
      env: {
        ...process.env,
        HOME: root,
        USERPROFILE: root,
        OPENCODE_CONFIG_DIR: config,
      },
    })
  const file = join(config, 'commands', '51-archive.md')
  assert.equal(run().status, 0)
  assert.ok(!existsSync(file))
  assert.equal(run('--archive', root).status, 0)
  assert.equal(run('--archive', root).status, 0)
  assert.match(readFileSync(file, 'utf8'), /--chat --db /)
  assert.equal(run('--remove-archive').status, 0)
  const unsafe = join(root, '$unsafe')
  mkdirSync(unsafe)
  writeFileSync(join(unsafe, 'opencode.db'), '')
  assert.notEqual(run('--archive', unsafe).status, 0)
  writeFileSync(file, 'existing')
  assert.notEqual(run('--archive', root).status, 0)
  assert.notEqual(run('--remove-archive').status, 0)
  assert.equal(readFileSync(file, 'utf8'), 'existing')
  rmSync(file)
  assert.equal(run('--archive', root).status, 0)
  assert.equal(run('--remove').status, 0)
  assert.ok(!existsSync(file))
  assert.ok(existsSync(join(root, 'opencode.db')))
})
