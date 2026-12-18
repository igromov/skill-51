import http from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

export function serve(options) {
  const token = randomBytes(24).toString('hex')
  const files = {
    '/draft.js': ['draft.js', 'text/javascript'],
    '/': ['index.html', 'text/html'],
    '/app.js': ['app.js', 'text/javascript'],
    '/match.js': ['match.js', 'text/javascript'],
    '/style.css': ['style.css', 'text/css'],
  }
  let cache, timeout
  const server = http.createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address().port
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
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
    let body = ''
    for await (const b of req) {
      body += b
      if (body.length > 65536) return reject()
    }
    try {
      const { days, exclude, refresh } = JSON.parse(body)
      if (![0, 7, 30, 90].includes(days) || !Array.isArray(exclude))
        return reject()
      clearTimeout(timeout)
      timeout = setTimeout(() => server.close(), 1800000).unref()
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
      const emit = (data) => res.write(JSON.stringify(data) + '\n')
      const { scan } = await import('./lib/scan.mjs')
      if (!cache || refresh) cache = scan(options, emit)
      const report = await cache
      emit({ report: report({ days, exclude }) })
    } catch {
      cache = null
    }
    res.end()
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
