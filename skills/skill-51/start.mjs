import http from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { revision, explicitModel } from './lib/revision.mjs'
function summaryForPage(report) {
  const wanted = new Set(report.findings?.flatMap((f) => f.ids))
  const examples = report.sample.examples
    .filter((e) => wanted.has(e.id))
    .map(({ attempted, ...e }) => e)
  const titles = Object.fromEntries(
    examples.map((e) => [e.chat, report.titles[e.chat]]),
  )
  return { ...report, sample: { audit: report.sample.audit, examples }, titles }
}
export function serve({ view, run }) {
  const token = randomBytes(24).toString('hex')
  const files = {
    '/': ['index.html', 'text/html'],
    '/app.js': ['app.js', 'text/javascript'],

    '/style.css': ['style.css', 'text/css'],
  }
  let timeout, current, finished
  const observers = new Set()
  const publish = (event) => {
    current = { ...current, ...event }
    for (const emit of observers) emit(current)
  }
  const server = http.createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address().port
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src data:; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
    )
    const reject = () => res.writeHead(403).end()
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== 'http://' + host)
    )
      return reject()
    if (req.method === 'GET' && Object.hasOwn(files, req.url)) {
      const [file, mime] = files[req.url]
      return res
        .writeHead(200, { 'Content-Type': mime + '; charset=utf-8' })
        .end(readFileSync(new URL('./web/' + file, import.meta.url)))
    }
    if (
      req.method !== 'POST' ||
      !['/scan', '/detail'].includes(req.url) ||
      req.headers['x-key'] !== token
    )
      return reject()
    const emit = (data) => {
      if (!res.destroyed) res.write(JSON.stringify(data) + '\n')
    }

    try {
      let body = ''
      req.setEncoding('utf8')
      for await (const b of req) {
        body += b
        if (body.length > 65536) return reject()
      }
      const { days, exclude, kind, key } = JSON.parse(body)
      if (
        ![0, 7, 30, 90].includes(days) ||
        !Array.isArray(exclude) ||
        !exclude.every((x) => Number.isSafeInteger(x) && x >= 0)
      )
        return reject()
      clearTimeout(timeout)
      timeout = setTimeout(() => server.close(), 1800000).unref()
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
      if (!view && finished) {
        if (current) emit(current)
        observers.add(emit)
        res.on('close', () => observers.delete(emit))
        await finished
        observers.delete(emit)
      }
      if (res.destroyed) return
      const report = view({ days, exclude })
      if (req.url === '/detail') {
        if (
          !['directory', 'chat', 'skill'].includes(kind) ||
          (kind !== 'directory' && typeof key !== 'string')
        )
          throw Error()
        const detail = report.inspect(kind, key)
        if (!detail) throw Error()
        emit({ detail })
      } else emit({ report: summaryForPage(report) })
    } catch {
      emit({ error: 'Не удалось прочитать отчёт.' })
    } finally {
      res.end()
    }
  })
  server.once('listening', () => {
    if (run)
      finished = new Promise((resolve) => setImmediate(resolve))
        .then(() => run(publish))
        .then(
          (ready) => {
            view = ready
          },
          () => {
            view = () => {
              throw Error()
            }
          },
        )
    timeout = setTimeout(() => server.close(), 1800000).unref()
  })
  return { server, token }
}

function openBrowser(url) {
  const [bin, ...params] =
    process.platform === 'win32'
      ? ['rundll32.exe', 'url.dll,FileProtocolHandler']
      : process.platform === 'darwin'
        ? ['/usr/bin/open']
        : ['xdg-open']
  return new Promise((resolve) => {
    const child = spawn(bin, [...params, url], {
      stdio: 'ignore',
      windowsHide: true,
    })
    child.once('error', () => resolve(false))
    child.once('exit', (code) => resolve(code === 0))
    child.unref()
  })
}

function background(args) {
  const child = spawn(
    process.execPath,
    [
      ...process.execArgv.filter((x) => x === '--experimental-sqlite'),
      fileURLToPath(import.meta.url),
      ...args.filter((x) => x !== '--detach'),
      '--worker',
    ],
    {
      detached: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      windowsHide: true,
    },
  )
  let ready = false
  child.on('message', ({ text, done }) => {
    if (text) console.log(text)
    if (done) {
      ready = true
      child.disconnect()
      child.unref()
    }
  })
  const fail = () => {
    if (!ready) {
      console.error('Не удалось подготовить отчёт.')
      process.exitCode = 1
    }
  }
  child.once('exit', fail)
  child.once('error', fail)
}

async function start() {
  const args = process.argv.slice(2)
  if (!process.getBuiltinModule('node:sqlite')) throw Error('node')
  const seen = new Set()
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]
    if (seen.has(flag)) throw Error()
    seen.add(flag)
    if (['--json', '--db', '--model'].includes(flag)) {
      const val = args[++i]
      if (!val || val.startsWith('--')) throw Error()
    } else if (
      ![
        '--chat',
        '--worker',
        '--detach',
        '--demo',
        '--example',
        '--no-open',
      ].includes(flag)
    )
      throw Error()
  }
  if (
    ['--db', '--json', '--example', '--demo'].filter((k) => seen.has(k))
      .length > 1 ||
    (seen.has('--no-open') && seen.has('--detach'))
  )
    throw Error()
  const value = (key) =>
    args.includes(key) ? args[args.indexOf(key) + 1] : undefined
  const session = args.includes('--chat')
  const worker = args.includes('--worker')
  if (worker && !process.send) throw Error()
  const flags = worker ? args.slice(0, -1) : args
  if (
    session &&
    (args[0] !== '--chat' ||
      (worker && args.at(-1) !== '--worker') ||
      !(flags.length === 1 || (flags.length === 3 && flags[1] === '--db')))
  )
    throw Error()
  if ((session || args.includes('--detach')) && !worker) return background(args)
  const mode = args.includes('--demo')
    ? 'demo'
    : args.includes('--example')
      ? 'example'
      : args.includes('--json')
        ? 'json'
        : 'local'
  const options = {
    mode,
    file: mode === 'json' ? value('--json') : value('--db'),
  }

  let published = false
  if (session) {
    options.publish = (text) => {
      if (!process.connected) throw Error('chatStopped')
      published = true
      process.send({ text, done: true })
    }
  } else if (args.includes('--model') && mode !== 'demo') {
    options.model = explicitModel(value('--model'))
  } else if (mode === 'example') throw Error('model')
  let done = false
  const ctrl = new AbortController()
  if (worker)
    process.once('disconnect', () => {
      if (!done && !published) ctrl.abort()
    })
  const status = (text) => {
    if (!session && worker && process.connected) process.send({ text })
  }
  let previous
  async function run(publish) {
    const view = await revision(
      options,
      (event) => {
        publish(event)
        const { phase, examples, catalog, read } = event
        if (previous === phase) return
        previous = phase
        const text =
          phase +
          (examples
            ? ' · фрагменты ' + examples + ' · описания ' + catalog
            : read
              ? ' · диалоги ' + read
              : '')
        if (worker) status(text)
        else console.error(text)
      },
      ctrl.signal,
    )
    ctrl.signal.throwIfAborted()
    const report = view()
    const summary = report.error
      ? 'Только локальная статистика. ' + report.error
      : report.model
        ? 'Анализ завершён. Выводов: ' + report.findings.length + '.'
        : options.model || session
          ? 'Мало подходящих фрагментов для ИИ. Готова локальная статистика.'
          : 'Отчёт готов.'
    if (session) {
      if (!published)
        options.publish(
          'skill-51:session:status\nНе используй инструменты. Передай только статус. ' +
            summary,
        )
    } else if (worker) status(summary)
    else console.error(summary)
    return view
  }
  const { server, token } = serve({
    run: async (publish) => {
      try {
        return await run(publish)
      } catch (e) {
        if (session && !published && process.connected)
          options.publish(
            'Не используй инструменты. Не удалось прочитать историю для /51.',
          )
        throw e
      }
    },
  })
  server.listen(0, '127.0.0.1', async () => {
    const url = 'http://127.0.0.1:' + server.address().port + '/#' + token
    if (!worker)
      console.log('51 · Ссылка только для вас (30 минут бездействия)\n' + url)
    if (!args.includes('--no-open')) {
      const ok = await openBrowser(url)
      if (worker && !session && process.connected) {
        done = true
        process.send({
          done: true,
          text: ok
            ? 'Браузер открыт. Ход анализа виден на странице.'
            : 'Не удалось открыть браузер на компьютере OpenCode.',
        })
      }
      if (!ok && worker && !session) server.close()
      if (!ok && session) server.close()
    } else if (worker) server.close()
  })
}
export function launch() {
  return start().catch((err) => {
    console.error(
      err.message === 'node'
        ? 'Нужен Node.js 24.'
        : err.message === 'model'
          ? 'Укажите --model provider/model или запустите /51 в чате.'
          : 'Не удалось запустить отчёт. Проверьте параметры запуска.',
    )
    process.exitCode = 1
  })
}
if (
  process.argv[1] &&
  pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url
)
  launch()
