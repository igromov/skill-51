import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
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
import { serve } from '../skills/skill-51/start.mjs'

test(
  'OpenCode v2 stateless generation and saved credential on localhost',
  { skip: process.env.TEST_OPENCODE !== '1', timeout: 65000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'skill51-check-'))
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
      for (const [delta, finish_reason] of [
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
    const closed = once(boot, 'close')
    stop()
    await closed
    const file = join(root, 'input.json')
    writeFileSync(
      file,
      JSON.stringify(
        [
          'Сопоставь макет с требованиями по экрану',
          'Проверь, где интерфейс отличается от спецификации',
          'Пропусти эту строку',
        ].map((text, i) => ({
          info: { id: 'hidden-' + i, directory: root },
          messages: [{ type: 'user', text, time_created: 200 + i }],
        })),
      ),
    )
    const { server, token } = serve({ mode: 'json', file, env })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    async function post(url, input) {
      const res = await fetch(
        'http://127.0.0.1:' + server.address().port + '/' + url,
        {
          method: 'POST',
          headers: { 'X-Key': token },
          body: JSON.stringify(input),
        },
      )
      const raw = await res.text()
      assert.ok(
        !raw.includes(key) &&
          !raw.includes('apiKey') &&
          !raw.includes('baseURL'),
      )
      return JSON.parse(raw.trim().split('\n').at(-1))
    }
    const { report } = await post('scan', { days: 0, exclude: [] })
    const { version } = report
    const list = await post('models', { version })
    assert.ok(list.models, list.error)
    const m = list.models.find((x) => x.providerID === 'corp')
    assert.equal(m?.suggested, 'xhigh')
    const selection = report.sample.examples
      .filter((x) => x.id !== 'E3')
      .map(({ id, text }) => ({ id, text }))
    selection[0].text += ' ручная правка'
    const { prompt, digest } = await post('preview', { version, selection })
    const input = {
      version,
      selection,
      digest,
      model: { providerID: 'corp', id: 'testmodel', variant: 'xhigh' },
    }
    assert.ok((await post('run', { ...input, digest: 'stale' })).error)
    assert.ok(
      (
        await post('run', {
          ...input,
          model: { ...input.model, variant: 'low' },
        })
      ).error,
    )
    assert.equal(requests.length, 0)
    const out = await post('run', input)
    assert.ok(out.findings, out.error)
    assert.equal(out.findings.length, 1)
    assert.equal(requests.length, 1)
    const q = requests[0]
    assert.ok(q.matched)
    assert.equal(q.url, '/v1/chat/completions')
    assert.equal(q.body.model, 'testmodel')
    assert.equal(q.body.reasoning_effort, 'xhigh')
    assert.equal(q.body.tools, undefined)
    assert.deepEqual(q.body.messages, [{ role: 'user', content: prompt }])
    assert.ok(
      prompt.includes('ручная правка') &&
        !prompt.includes('Пропусти эту') &&
        !prompt.includes(root),
    )
    assert.ok(!JSON.stringify(q.body).includes('HIDDEN_PROFILE_INSTRUCTION'))
    await delay(500)
    const db = new DatabaseSync(join(root, 'data/opencode/opencode.db'), {
      readOnly: true,
    })
    try {
      for (const table of ['session_v2', 'session_message'])
        assert.equal(db.prepare('select count(*) n from ' + table).get().n, 0)
    } finally {
      db.close()
    }
    const logs = join(root, 'data/opencode/log')
    for (const name of readdirSync(logs))
      assert.ok(
        !readFileSync(join(logs, name), 'utf8').includes('ручная правка'),
      )
  },
)
