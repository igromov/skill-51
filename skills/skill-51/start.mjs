import http from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { homedir } from 'node:os'
import {
  revision,
  issue,
  sessionModel,
  explicitModel,
} from './lib/revision.mjs'
export function serve({ view }) {
  const token = randomBytes(24).toString('hex')
  const files = {
    '/': ['index.html', 'text/html'],
    '/app.js': ['app.js', 'text/javascript'],

    '/style.css': ['style.css', 'text/css'],
  }
  let timeout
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
      req.url !== '/scan' ||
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
      const { days, exclude } = JSON.parse(body)
      if (
        ![0, 7, 30, 90].includes(days) ||
        !Array.isArray(exclude) ||
        !exclude.every((x) => Number.isSafeInteger(x) && x >= 0)
      )
        return reject()
      clearTimeout(timeout)
      timeout = setTimeout(() => server.close(), 1800000).unref()
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
      emit({ report: view({ days, exclude }) })
    } catch {
      emit({ error: 'Не удалось прочитать отчёт.' })
    } finally {
      res.end()
    }
  })
  server.once('listening', () => {
    timeout = setTimeout(() => server.close(), 1800000).unref()
  })
  return { server, token }
}

function openBrowser(url) {
  const [bin, ...params] =
    process.platform === 'win32'
      ? ['rundll32.exe', 'url.dll,FileProtocolHandler']
      : process.platform === 'darwin'
        ? ['open']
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
  if (args.length === 1 && args[0] === '--ticket') {
    const marker = issue()
    const file = process.argv[1].replaceAll('\\', '/')
    const home = homedir().replaceAll('\\', '/') + '/'
    const path = file.startsWith(home)
      ? '$HOME/' + file.slice(home.length)
      : file
    const flag = process.execArgv.includes('--experimental-sqlite')
      ? ' --experimental-sqlite'
      : ''
    console.log(
      marker +
        '\nnode' +
        flag +
        ' "' +
        path +
        '" --session ' +
        marker.split(':').at(-1),
    )
    return
  }
  const seen = new Set()
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]
    if (seen.has(flag)) throw Error()
    seen.add(flag)
    if (['--session', '--json', '--db', '--model'].includes(flag)) {
      const val = args[++i]
      if (!val || val.startsWith('--')) throw Error()
    } else if (
      !['--worker', '--detach', '--demo', '--example', '--no-open'].includes(
        flag,
      )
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
  const session = args.includes('--session')
  const worker = args.includes('--worker')
  if (worker && !process.send) throw Error()
  if (
    session &&
    (args[0] !== '--session' ||
      args.length !== (worker ? 3 : 2) ||
      !/^[a-f0-9]{24}$/.test(args[1]))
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

  if (session) {
    try {
      options.model = sessionModel(args[1])
    } catch {
      options.failure = true
    }
  } else if (args.includes('--model') && mode !== 'demo') {
    options.model = explicitModel(value('--model'))
  } else if (mode === 'example') throw Error('model')
  let done = false
  const ctrl = new AbortController()
  if (worker)
    process.once('disconnect', () => {
      if (!done) ctrl.abort()
    })
  const status = (text) => {
    if (worker && process.connected) process.send({ text })
  }
  let previous
  const view = await revision(
    options,
    ({ phase, examples, catalog, read }) => {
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
      : options.model
        ? 'Мало подходящих фрагментов для ИИ. Готова локальная статистика.'
        : 'Отчёт готов.'
  if (worker) status(summary)
  else console.error(summary)
  const { server, token } = serve({ view })
  server.listen(0, '127.0.0.1', async () => {
    const url = 'http://127.0.0.1:' + server.address().port + '/#' + token
    if (!worker)
      console.log('51 · Ссылка только для вас (30 минут бездействия)\n' + url)
    if (!args.includes('--no-open')) {
      const ok = await openBrowser(url)
      if (worker && process.connected) {
        done = true
        process.send({
          done: true,
          text: ok
            ? 'Готовый отчёт передан браузеру.'
            : 'Не удалось открыть браузер на компьютере OpenCode.',
        })
      }
      if (!ok && worker) server.close()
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
