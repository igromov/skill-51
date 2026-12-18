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
  readdirSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'

test(
  '/51 in OpenCode v2: saved credential, session model, isolated generation, browser handoff',
  { skip: process.env.TEST_OPENCODE !== '1', timeout: 65000 },
  async (t) => {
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
      const marker =
        msg.role === 'user' &&
        typeof msg.content === 'string' &&
        msg.content.match(/^skill-51:session:([a-f0-9]{24})/)
      const call = marker && {
        index: 0,
        id: 'call_51',
        type: 'function',
        function: {
          name: 'shell',
          arguments: JSON.stringify({
            command: msg.content.split('\n')[1],
            description: 'Анализирую скиллы',
            timeout: 360000,
          }),
        },
      }
      for (const [delta, finish_reason] of call
        ? [
            [
              {
                role: 'assistant',
                content: 'Анализирую скиллы…',
                tool_calls: [call],
              },
              null,
            ],
            [{}, 'tool_calls'],
          ]
        : [
            [{ role: 'assistant', content: JSON.stringify(result) }, null],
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
      fake.close()
      await delay(400)
      rmSync(root, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200,
      })
    })
    const cfg = {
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
    const install = spawnSync(process.execPath, ['install.mjs'], {
      env,
      encoding: 'utf8',
    })
    assert.equal(install.status, 0, install.stderr)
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
      const {report}=JSON.parse(await res.text())
      const fs=await import('node:fs')
      fs.writeFileSync(new URL('./handoff.json',import.meta.url),JSON.stringify({model:report.model,count:report.findings.length,error:report.error}))
      return false
    }
    function background`,
      ),
    )
    const boot = spawn(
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
    const stop = () => {
      if (boot.exitCode !== null || boot.signalCode !== null) return
      if (process.platform === 'win32')
        spawn(
          join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
          ['/pid', String(boot.pid), '/t', '/f'],
          { windowsHide: true, stdio: 'ignore' },
        )
      else boot.kill()
    }
    t.after(stop)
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
    const reportFile = join(dir, 'skills/skill-51/handoff.json')
    let report
    for (let i = 0; i < 70; i++) {
      await delay(200)
      try {
        report = JSON.parse(readFileSync(reportFile, 'utf8'))
        break
      } catch {}
    }

    assert.deepEqual(report, { model: 'corp/testmodel#xhigh', count: 1 })
    await delay(700)
    const generations = requests.filter(
      (q) => q.body.reasoning_effort === 'xhigh',
    )
    assert.equal(generations.length, 1)
    const [q] = generations
    assert.ok(q.matched)
    assert.equal(q.url, '/v1/chat/completions')
    assert.equal(q.body.model, 'testmodel')
    assert.equal(q.body.tools, undefined)
    assert.equal(q.body.messages.length, 1)
    const prompt = q.body.messages[0].content
    assert.match(prompt, /Сопоставь макет/)
    assert.doesNotMatch(
      prompt,
      /HIDDEN_PROFILE_INSTRUCTION|skill-51:session:|apiKey|baseURL/,
    )
    assert.ok(!prompt.includes(root) && !prompt.includes(key))
    const command = requests.find((q) =>
      q.body.messages.at(-1)?.content?.startsWith?.('skill-51:session:'),
    )
    assert.equal(command.body.reasoning_effort, 'low')
    assert.ok(
      !command.body.messages
        .at(-1)
        .content.includes(root.replaceAll('\\', '/')),
    )

    const db = new DatabaseSync(join(root, 'data/opencode/opencode.db'), {
      readOnly: true,
    })
    try {
      const parts = db
        .prepare(
          "select data from session_part where session_id=? and type='tool'",
        )
        .all(path.slice(8))
      const data = JSON.stringify(parts)
      assert.match(data, /Анализ завершён/)
      assert.doesNotMatch(
        data,
        /127[.]0[.]0[.]1|Сопоставь макет|apiKey|baseURL/,
      )
      assert.equal(db.prepare('select count(*) n from session_v2').get().n, 3)
    } finally {
      db.close()
    }
    const logs = join(root, 'data/opencode/log')
    for (const name of readdirSync(logs))
      assert.ok(
        !readFileSync(join(logs, name), 'utf8').includes(
          'Ты проводишь ревизию набора скиллов',
        ),
      )
    stop()
  },
)
