import http from 'node:http'
import { randomBytes, createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { prepare, validate } from './lib/report.mjs'
import { connect, errors } from './lib/opencode.mjs'
import { demoReport } from './lib/demo.mjs'
export function serve(options) {
  const token = randomBytes(24).toString('hex')
  const files = {
    '/': ['index.html', 'text/html'],
    '/app.js': ['app.js', 'text/javascript'],

    '/style.css': ['style.css', 'text/css'],
  }
  let cache,
    timeout,
    current,
    busy = false,
    active
  const hash = (s) => createHash('sha256').update(s).digest('hex')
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
      !['/scan', '/models', '/preview', '/run', '/cancel'].includes(req.url) ||
      req.headers['x-key'] !== token
    )
      return reject()
    const emit = (data) => {
      if (!res.destroyed) res.write(JSON.stringify(data) + '\n')
    }
    const ctrl = new AbortController()
    res.on('close', () => ctrl.abort())
    let connection,
      deadline,
      locked = false
    try {
      let body = ''
      req.setEncoding('utf8')
      for await (const b of req) {
        body += b
        if (body.length > 65536) return reject()
      }
      const input = JSON.parse(body)
      const route = req.url
      if (options.mode === 'demo' && ['/models', '/run'].includes(route))
        return reject()
      clearTimeout(timeout)
      timeout = setTimeout(() => server.close(), 1800000).unref()
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
      if (route === '/cancel') {
        if (
          active &&
          active.id === input.task &&
          current?.version === input.version
        ) {
          active.controller.abort()
          await active.finished
        }
        emit({ cancelled: true })
        return
      }
      if (busy) throw Error('busy')
      if (route === '/scan') {
        const { days, exclude, refresh, part = 0, shelf = 0 } = input
        if (
          ![0, 7, 30, 90].includes(days) ||
          !Array.isArray(exclude) ||
          ![part, shelf, ...exclude].every(
            (x) => Number.isSafeInteger(x) && x >= 0,
          )
        )
          throw Error('invalid')
        const { scan } = await import('./lib/scan.mjs')
        if (!cache || refresh) cache = scan(options, emit)
        const report = (await cache)({ days, exclude, part, shelf })
        report.version = randomBytes(12).toString('hex')
        if (report.mode === 'demo') {
          const { examples, catalog } = report.sample
          report.findings = validate(
            JSON.stringify({ findings: demoReport(report.sample) }),
            { examples, catalog },
          ).findings
        }
        current = report
        emit({ report })
      } else {
        if (!current || input.version !== current.version) throw Error('stale')
        let preview = null
        if (route !== '/models') {
          try {
            preview = prepare(current, input.selection)
          } catch {
            throw Error('invalid')
          }
        }
        if (route === '/preview') {
          emit({ prompt: preview.prompt, digest: hash(preview.prompt) })
        } else {
          if (
            route === '/run' &&
            (!input.model || input.digest !== hash(preview.prompt))
          )
            throw Error('stale')
          busy = locked = true
          let finish
          const finished = new Promise((resolve) => {
            finish = resolve
          })
          active = { controller: ctrl, id: input.task, finished, finish }
          deadline = setTimeout(
            () => ctrl.abort(new Error('timeout')),
            route === '/models' ? 20000 : 180000,
          )
          emit({ phase: 'Подключаюсь к OpenCode' })
          connection = await connect(ctrl.signal, options.env)
          if (route === '/models') emit({ models: await connection.models() })
          else {
            const raw = await connection.generate(
              input.model,
              preview.prompt,
              () => emit({ phase: 'Ожидаю ответ модели' }),
            )
            emit({ phase: 'Проверяю выводы и ссылки на примеры' })
            try {
              emit(validate(raw, preview.data))
            } catch {
              throw Error('schema')
            }
          }
        }
      }
    } catch (err) {
      if (req.url === '/scan') cache = null
      const code = ctrl.signal.aborted
        ? 'timeout'
        : Object.hasOwn(errors, err.message)
          ? err.message
          : req.url === '/run'
            ? 'provider'
            : req.url === '/models'
              ? 'offline'
              : 'invalid'
      emit({ error: errors[code] })
    } finally {
      clearTimeout(deadline)
      connection?.close()
      if (locked) {
        active.finish()
        active = null
        busy = false
      }
      res.end()
    }
  })
  server.once('listening', () => {
    timeout = setTimeout(() => server.close(), 1800000).unref()
  })
  return { server, token }
}

export function launch() {
  const args = process.argv.slice(2)
  if (!process.getBuiltinModule('node:sqlite')) {
    console.error(
      'Установите Node.js 24 или запустите node --experimental-sqlite start.mjs с Node.js 22.12.',
    )
    process.exit(1)
  }
  const value = (key) => args[args.indexOf(key) + 1]
  const mode = args.includes('--demo')
    ? 'demo'
    : args.includes('--example')
      ? 'example'
      : args.includes('--json')
        ? 'json'
        : 'local'
  const file =
    mode === 'json'
      ? value('--json')
      : args.includes('--db')
        ? value('--db')
        : undefined
  if (args.includes('--detach')) {
    const child = spawn(
      process.execPath,
      [
        ...process.execArgv,
        fileURLToPath(import.meta.url),
        ...args.filter((x) => x !== '--detach'),
      ],
      { detached: true, stdio: 'ignore', windowsHide: true },
    )
    child.unref()
    console.log(
      'Запуск локального отчёта. Если браузер не открылся, запустите вручную.',
    )
  } else {
    const { server, token } = serve({ mode, file })
    server.listen(0, '127.0.0.1', () => {
      const url = 'http://127.0.0.1:' + server.address().port + '/#' + token
      console.log('51 · Ссылка только для вас (30 минут бездействия)\n' + url)
      if (!args.includes('--no-open')) {
        const [bin, ...params] =
          process.platform === 'win32'
            ? ['rundll32.exe', 'url.dll,FileProtocolHandler']
            : process.platform === 'darwin'
              ? ['open']
              : ['xdg-open']
        spawn(bin, [...params, url], { stdio: 'ignore', windowsHide: true })
          .on('error', () => console.log('Откройте ссылку вручную.'))
          .unref()
      }
    })
  }
}

if (
  process.argv[1] &&
  pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url
)
  launch()
