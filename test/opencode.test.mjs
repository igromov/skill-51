import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  readFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'

test(
  '/51 in OpenCode: current session, no tool calls or extra generation, browser handoff',
  { skip: !['1', 'v1'].includes(process.env.TEST_OPENCODE), timeout: 65000 },
  async (t) => {
    const legacy = process.env.TEST_OPENCODE === 'v1'
    let boot
    const root = mkdtempSync(join(tmpdir(), 'skill 51 check '))
    const dir = join(root, 'config', 'opencode')
    mkdirSync(dir, { recursive: true })
    const key = 'synthetic-key-for-loopback'
    const requests = []
    const fake = createServer(async (req, res) => {
      let raw = ''
      for await (const b of req) raw += b
      requests.push({
        url: req.url,
        matched: req.headers.authorization === 'Bearer ' + key,
        body: JSON.parse(raw || '{}'),
      })
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const result = {
        findings: [
          {
            kind: 'workflow',
            title: 'Проверка экрана',
            why: 'В обоих запросах просят сверить требования с интерфейсом.',
            target: 'AGENTS.md',
            ids: ['E1', 'E2'],
            skills: [],
            draft:
              'При проверке макета перечисли расхождения с требованиями по каждому экрану.',
          },
        ],
      }
      const msg = requests.at(-1).body.messages.at(-1)
      const revision = JSON.stringify(msg.content).includes('skill-51:chat:')
      const content = revision
        ? 'Анализирую скиллы…\n\x60\x60\x60json\n' +
          JSON.stringify(result) +
          '\n\x60\x60\x60\nГотово.'
        : 'ОК'
      for (const [delta, finish_reason] of [
        [{ role: 'assistant', content }, null],
        [{}, 'stop'],
      ])
        res.write(
          'data: ' +
            JSON.stringify({
              id: 'chatcmpl-mock',
              model: 'testmodel',
              object: 'chat.completion.chunk',
              created: 1760000000,
              choices: [{ index: 0, delta, finish_reason }],
            }) +
            '\n\n',
        )
      res.end('data: [DONE]\n\n')
    })
    fake.listen(0, '127.0.0.1')
    await once(fake, 'listening')
    t.after(async () => {
      stop()
      fake.close()
      await delay(400)
      rmSync(root, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200,
      })
    })
    const cfg = legacy
      ? {
          model: 'corp/testmodel',
          enabled_providers: ['corp'],
          provider: {
            corp: {
              npm: '@ai-sdk/openai-compatible',
              name: 'corp',
              options: {
                baseURL: 'http://127.0.0.1:' + fake.address().port + '/v1',
                apiKey: key,
              },
              models: { testmodel: { name: 'example' } },
            },
          },
        }
      : {
          permissions: [{ action: '*', resource: '*', effect: 'allow' }],
          providers: {
            corp: {
              name: 'Example',
              package: '@opencode/ai/providers/openai-compatible',
              settings: {
                baseURL: 'http://127.0.0.1:' + fake.address().port + '/v1',
              },
              models: {
                testmodel: {
                  capabilities: {
                    reasoning: {
                      supported: true,
                      effort: ['low', 'high', 'xhigh'],
                    },
                  },
                  variants: ['low', 'high', 'xhigh'].map((id) => ({
                    id,
                    body: { reasoning_effort: id },
                  })),
                },
              },
            },
          },
        }
    writeFileSync(join(dir, 'opencode.json'), JSON.stringify(cfg))
    writeFileSync(join(dir, 'AGENTS.md'), 'HIDDEN_PROFILE_INSTRUCTION')
    const env = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(([k]) =>
          /^(path|systemroot|windir|comspec|pathext|tmp|temp|lang|localappdata|appdata)$/i.test(
            k,
          ),
        ),
      ),
      HOME: root,
      USERPROFILE: root,
      XDG_DATA_HOME: join(root, 'data'),
      XDG_CONFIG_HOME: join(root, 'config'),
      XDG_STATE_HOME: join(root, 'state'),
      XDG_CACHE_HOME: join(root, 'cache'),
      OPENCODE_DISABLE_MODELS_FETCH: '1',
      OPENCODE_DISABLE_AUTOUPDATE: '1',
      OPENCODE_DISABLE_PROJECT_CONFIG: '1',
      OPENCODE_SERVER_PASSWORD: 'local-test-only',
    }
    if (!legacy) env.OPENCODE_DB = 'custom.db'
    env.OPENCODE_DISABLE_DEFAULT_PLUGINS = '1'
    env.OPENCODE_DISABLE_CLAUDE_CODE = '1'
    env.npm_config_registry = 'http://127.0.0.1:1'
    for (let i = 0; i < 100; i++) {
      const skill = join(dir, 'skills', 'check-' + i)
      mkdirSync(skill, { recursive: true })
      writeFileSync(
        join(skill, 'SKILL.md'),
        '---\nname: check-' +
          i +
          '\ndescription: Check input boundaries and expected responses for the form\n---\n',
      )
    }
    const install = spawnSync(process.execPath, ['install.mjs'], {
      env,
      encoding: 'utf8',
    })
    assert.equal(install.status, 0, install.stderr)
    const archive = join(root, 'Old machine')
    mkdirSync(archive)
    const snapshot = new DatabaseSync(join(archive, 'opencode.db'))
    snapshot.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE session_v2(id TEXT PRIMARY KEY,title TEXT,directory TEXT,time_created INT);
      CREATE TABLE session_message(id TEXT PRIMARY KEY,session_id TEXT,type TEXT,seq INT,time_created INT,data TEXT);
      INSERT INTO session_v2 VALUES ('a','LOCAL_ONLY','/Users/sample/INTERNAL_OWNER',123),('b','LOCAL_ONLY','/Users/sample/INTERNAL_OWNER',456);
      INSERT INTO session_message VALUES ('m1','a','user',1,123,'{"text":"Для архива сопоставь экраны и требования"}'),('m2','b','user',1,456,'{"text":"Проверь макет по условиям задачи"}');
    `)
    snapshot.close()
    for (const f of ['memory.json', 'settings.json', 'preferences.json'])
      writeFileSync(join(archive, f), '{"test":"MUST_NOT_USE"}')
    const bind = spawnSync(
      process.execPath,
      ['install.mjs', '--archive', archive],
      { env, encoding: 'utf8' },
    )
    assert.equal(bind.status, 0, bind.stderr)
    const start = join(dir, 'skills/skill-51/start.mjs')
    const source = readFileSync(start, 'utf8')
    // Observe the browser handoff in this disposable installation, without opening a window.
    writeFileSync(
      start,
      source.replace(
        /function openBrowser.*?function background/s,
        `async function openBrowser(url){
      const u=new URL(url)
      const res=await fetch(u.origin+'/scan',{method:'POST',headers:{'X-Key':u.hash.slice(1)},body:JSON.stringify({days:0,exclude:[]})})
      const progress=(await res.text()).trim().split('\\n').map(s=>JSON.parse(s))
      const {report}=progress.at(-1)
      const fs=await import('node:fs')
      fs.writeFileSync(new URL('./handoff.json',import.meta.url),JSON.stringify({model:report.model,count:report.findings.length,error:report.error,dialogs:report.coverage?.chats.length,source:report.stats.source,progress:progress.some(x=>x.stage==='model'&&x.examples===2)}))
      return false
    }
    function background`,
      ),
    )
    const texts = [
      'Сопоставь макет с требованиями по экрану',
      'Проверь, где интерфейс отличается от спецификации',
    ]
    const reportFile = join(dir, 'skills/skill-51/handoff.json')
    if (legacy) {
      for (const args of [[texts[0]], [texts[1]], ['--command', '51']]) {
        const p = spawn(
          'opencode',
          ['run', '--title', 'test', '--model', 'corp/testmodel', ...args],
          {
            env,
            cwd: root,
            windowsHide: true,
            stdio: 'ignore',
            timeout: 15000,
          },
        )
        assert.equal((await once(p, 'close'))[0], 0)
      }
      await delay(1200)
      assert.equal(requests.length, 3)
      assert.match(
        JSON.stringify(requests.at(-1).body.messages.at(-1)),
        /skill-51:chat:/,
      )
      assert.deepEqual(JSON.parse(readFileSync(reportFile, 'utf8')), {
        model: 'Текущий чат',
        count: 1,
        dialogs: 2,
        source: 'local',
        progress: true,
      })
      return
    }
    boot = spawn(
      'opencode',
      [
        'serve',
        '--port',
        '0',
        '--hostname',
        '127.0.0.1',
        '--log-level',
        'none',
      ],
      { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    function stop() {
      if (!boot) return
      if (boot.exitCode !== null || boot.signalCode !== null) return
      if (process.platform === 'win32')
        spawn(
          join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
          ['/pid', String(boot.pid), '/t', '/f'],
          { windowsHide: true, stdio: 'ignore' },
        )
      else boot.kill()
    }

    let banner = ''
    for (const s of [boot.stdout, boot.stderr])
      s.on('data', (b) => (banner += b))
    for (let n = 0; n < 100 && !/127\.0\.0\.1:\d+\s/.test(banner); n++)
      await delay(100)
    const port = banner.match(/127\.0\.0\.1:(\d+)/)?.[1]
    assert.ok(port)
    const api = (path, body) =>
      fetch('http://127.0.0.1:' + port + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization:
            'Basic ' +
            Buffer.from('opencode:' + env.OPENCODE_SERVER_PASSWORD).toString(
              'base64',
            ),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      })
    for (let n = 0; n < 25; n++) {
      if (
        (await (await api('integration')).json()).data.some(
          (x) => x.id === 'corp',
        )
      )
        break
      await delay(200)
    }
    assert.equal((await api('integration/corp/connect/key', { key })).ok, true)
    const session = async () => {
      const res = await api('session', {
        title: '51',
        model: { providerID: 'corp', id: 'testmodel', variant: 'low' },
      })
      return 'session/' + (await res.json()).data.id
    }
    for (const text of [
      'Сопоставь макет с требованиями по экрану',
      'Проверь, где интерфейс отличается от спецификации',
    ]) {
      const path = await session()
      assert.ok((await api(path + '/prompt', { text })).ok)
    }
    await delay(800)
    const path = await session()
    assert.ok((await api(path + '/command', { name: '51', text: '' })).ok)

    let report
    for (let i = 0; i < 70; i++) {
      await delay(200)
      try {
        report = JSON.parse(readFileSync(reportFile, 'utf8'))
        break
      } catch {}
    }

    assert.deepEqual(report, {
      model: 'Текущий чат',
      count: 1,
      dialogs: 2,
      source: 'local',
      progress: true,
    })
    await delay(400)
    assert.equal(requests.length, 3)
    const q = requests.at(-1)
    assert.ok(q.matched)
    assert.equal(q.body.model, 'testmodel')
    assert.equal(q.body.reasoning_effort, 'low')
    const prompt = q.body.messages.at(-1).content
    assert.match(prompt, /skill-51:chat:/)
    assert.match(prompt, /Сопоставь макет/)
    assert.match(prompt, /S100/)
    assert.match(prompt, /Не вызывай инструменты/)
    assert.doesNotMatch(prompt, /127[.]0[.]0[.]1|apiKey|baseURL/)
    assert.ok(!prompt.includes(root) && !prompt.includes(key))
    const db = new DatabaseSync(join(root, 'data/opencode/custom.db'), {
      readOnly: true,
    })
    try {
      const split = db
        .prepare(
          "select 1 from sqlite_master where type='table' and name='session_part'",
        )
        .get()
      const toolSQL = split
        ? "select count(*) n from session_part where session_id=? and type='tool'"
        : "select count(*) n from session_message m,json_each(m.data,'$.content') p where m.session_id=? and json_extract(p.value,'$.type')='tool'"
      assert.equal(db.prepare(toolSQL).get(path.slice(8)).n, 0)
      assert.equal(db.prepare('select count(*) n from session_v2').get().n, 3)
    } finally {
      db.close()
    }
    // The command must source the archived data but watch for its answer
    // in the actual active chat. Only the two synthetic prompts leave the archive.
    rmSync(reportFile)
    const review = await session()
    assert.ok(
      (await api(review + '/command', { name: '51-archive', text: '' })).ok,
    )
    for (let i = 0; i < 70; i++) {
      await delay(200)
      try {
        report = JSON.parse(readFileSync(reportFile, 'utf8'))
        break
      } catch {}
    }
    assert.deepEqual(report, {
      model: 'Текущий чат',
      count: 1,
      dialogs: 2,
      source: 'archive',
      progress: true,
    })
    assert.equal(requests.length, 4)
    const archived = requests.at(-1).body.messages.at(-1).content
    assert.match(archived, /Для архива сопоставь/)
    assert.doesNotMatch(
      archived,
      /Сопоставь макет|INTERNAL_OWNER|Old machine|LOCAL_ONLY|MUST_NOT_USE|127[.]0[.]0[.]1|opencode[.]db|apiKey|baseURL/,
    )
    assert.ok(!archived.includes(root) && !archived.includes(key))
    stop()
  },
)
