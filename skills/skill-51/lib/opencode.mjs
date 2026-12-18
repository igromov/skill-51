import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const levels = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
export const identifier = (x) =>
  typeof x === 'string' &&
  /^[a-zA-Z0-9][a-zA-Z0-9_.:/@+-]{0,149}$/.test(x) &&
  !/^(sk-|gh[pousr]_|github_pat_)/i.test(x)
export function projectModel(m) {
  if (
    !m.enabled ||
    !identifier(m.providerID) ||
    !identifier(m.id) ||
    m.providerID.includes('/')
  )
    return
  // Only project explicitly public fields. The catalog can contain credentials.
  const variants = [],
    ranks = []
  for (const v of m.variants || []) {
    if (!identifier(v.id)) return
    const candidate =
      v.body?.reasoning_effort ??
      v.body?.reasoning?.effort ??
      v.settings?.reasoningEffort ??
      v.id
    const rank = levels.indexOf(
      typeof candidate === 'string' ? candidate.toLowerCase() : '',
    )
    const budget =
      v.body?.thinking?.budget_tokens ?? v.settings?.thinking?.budgetTokens
    variants.push(v.id)
    ranks.push({ id: v.id, rank, budget, effort: levels[rank] })
  }
  let best, level
  if (
    ranks.some((v) => v.rank !== 0) &&
    ranks.every(
      (v) => v.rank === 0 || (Number.isSafeInteger(v.budget) && v.budget > 0),
    )
  ) {
    best = ranks.sort((a, b) => (b.budget || 0) - (a.budget || 0))[0]
    level = 'бюджет ' + best.budget
  } else if (ranks.length && ranks.every((v) => v.rank >= 0)) {
    best = ranks.sort((a, b) => b.rank - a.rank)[0]
    level = best.effort
  }
  return {
    id: m.id,
    providerID: m.providerID,
    variants,
    suggested: best?.id,
    level,
    context: Number.isSafeInteger(m.limit?.context)
      ? m.limit.context
      : undefined,
  }
}
export const errors = {
  offline:
    'Не удалось запустить локальный OpenCode. Проверьте доступность opencode в PATH.',
  unsupported:
    'Нужен OpenCode с поддержкой generate/text и явного выбора модели.',
  model:
    'Модель или вариант недоступны. Проверьте /connect и модель в чате. Другая модель не выбрана.',
  empty:
    'Нет доступных моделей. Проверьте /connect и глобальную конфигурацию OpenCode.',
  provider:
    'OpenCode не вернул ответ. Проверьте подключение, доступ и лимиты провайдера.',
  timeout: 'Время ожидания истекло. Провайдер мог принять запрос.',
  schema:
    'Ответ не прошёл проверку формата или ссылок на примеры. Выводы скрыты.',
  large:
    'Для такого объёма может не хватить контекста. Выберите в чате модель с большим контекстом.',
  chatDb:
    'Не удалось прочитать базу текущего чата. Проверьте локальный профиль OpenCode и OPENCODE_DB.',
  chatLink:
    'Не удалось однозначно связать /51 с сообщением в локальной базе. Проверьте, где запущен OpenCode.',
  chatStopped:
    'Ответ на /51 прерван или вместо отчёта запущен инструмент. Повторите /51 в новом чате.',
  invalid:
    'Не удалось подготовить данные. Проверьте текст, количество и размер фрагментов.',
}
const deny = [
  'tool.use',
  'skill.use',
  'plugin.use',
  'mcp.use',
  'websearch.use',
].map((action) => ({ action, resource: '*', effect: 'deny' }))
const opts = {
  share: 'disabled',
  update: 'disable',
  automations: false,
  warming: false,
  snapshots: false,
  policies: deny,
  permissions: [{ action: '*', resource: '*', effect: 'deny' }],
}
export async function connect(signal, env = process.env) {
  signal.throwIfAborted()
  let inherited = {}
  if (env.OPENCODE_CONFIG_CONTENT) {
    try {
      inherited = JSON.parse(env.OPENCODE_CONFIG_CONTENT)
    } catch {
      throw Error('unsupported')
    }
  }
  const settings = {
    ...inherited,
    ...opts,
    policies: [...(inherited.policies || []), ...deny],
  }
  const dir = mkdtempSync(join(tmpdir(), 'skill-51-'))
  const password = randomBytes(32).toString('hex')
  const win = process.platform === 'win32'
  const child = spawn(
    'opencode',
    ['serve', '--hostname', '127.0.0.1', '--port', '0', '--log-level', 'none'],
    {
      cwd: dir,
      windowsHide: true,
      detached: !win,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...env,
        OPENCODE_DISABLE_PROJECT_CONFIG: '1',
        OPENCODE_DISABLE_AUTOUPDATE: '1',
        OPENCODE_DISABLE_DEFAULT_PLUGINS: '1',
        OPENCODE_SERVER_USERNAME: 'opencode',
        OPENCODE_SERVER_PASSWORD: password,
        OPENCODE_CONFIG_CONTENT: JSON.stringify(settings),
      },
    },
  )
  let stopped = false
  function close() {
    if (stopped) return
    stopped = true
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      if (win) {
        const kill = spawn(
          join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
          ['/pid', String(child.pid), '/t', '/f'],
          { windowsHide: true, stdio: 'ignore' },
        )
        kill.on('error', () => child.kill())
      } else
        try {
          process.kill(-child.pid, 'SIGTERM')
        } catch {
          child.kill()
        }
    }
  }
  signal.addEventListener('abort', close, { once: true })
  child.once('close', () => {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {}
  })
  const fail = () => {
    throw Error('offline')
  }
  try {
    const port = await new Promise((resolve, reject) => {
      let banner = ''
      const stop = () => reject(Error('offline'))
      child.once('error', stop)
      child.once('exit', stop)
      signal.addEventListener('abort', stop, { once: true })
      const read = (b) => {
        if (banner.length > 8192) return stop()
        banner += b
        const m = banner.match(/listening on http:\/\/127\.0\.0\.1:(\d+)\s/)
        if (m) resolve(m[1])
      }
      child.stdout.on('data', read)
      child.stderr.on('data', read)
    })
    const root = 'http://127.0.0.1:' + port
    async function api(endpoint, body, unlocked = false) {
      if (stopped || child.exitCode !== null || child.signalCode !== null)
        fail()
      const res = await fetch(root + endpoint, {
        method: body ? 'POST' : 'GET',
        headers: unlocked
          ? {}
          : {
              Authorization:
                'Basic ' +
                Buffer.from('opencode:' + password).toString('base64'),
              'Content-Type': 'application/json',
            },
        redirect: 'error',
        signal,
        body: body && JSON.stringify(body),
      })
      if (unlocked) {
        await res.body?.cancel()
        if (res.status !== 401) fail()
        return
      }
      if (!res.ok) {
        if (res.status === 404 && body) {
          const err = await res.json().catch(() => ({}))
          if (
            err._tag === 'ModelNotFoundError' &&
            err.providerID === body.model.providerID &&
            err.modelID === body.model.id
          )
            throw Error('cold')
        }
        throw Error(body ? 'provider' : 'offline')
      }
      const bytes = []
      let total = 0
      for await (const part of res.body) {
        total += part.length
        if (total > (body ? 512000 : 16000000)) throw Error('large')
        bytes.push(part)
      }
      const json = JSON.parse(Buffer.concat(bytes).toString())
      return json.data ?? json
    }
    await api('/api/model', null, true)
    const spec = await api('/openapi.json')
    const endpoint = '/api/experimental/generate/text'
    if (
      !spec.paths?.[endpoint]?.post ||
      !spec.components?.schemas?.['Model.Ref']?.properties?.variant
    )
      throw Error('unsupported')
    async function catalog() {
      return (await api('/api/model'))
        .map(projectModel)
        .filter(Boolean)
        .sort((a, b) =>
          (a.providerID + '/' + a.id).localeCompare(b.providerID + '/' + b.id),
        )
    }
    async function models(wanted) {
      await catalog()
      // The endpoint returns an empty or partial list while integrations initialise.
      await delay(850, null, { signal })
      let list = await catalog()
      for (let i = 0; i < 12; i++) {
        if (
          list.some(
            (x) => x.providerID === wanted.providerID && x.id === wanted.id,
          )
        )
          break
        await delay(400, null, { signal })
        list = await catalog()
      }
      if (!list.length) throw Error('empty')
      return list
    }
    async function resolveModel(model) {
      const found = (await models(model)).find(
        (x) => x.id === model.id && x.providerID === model.providerID,
      )
      if (!found) throw Error('model')
      const variant = found.suggested ?? model.variant
      if (variant !== undefined && !found.variants.includes(variant))
        throw Error('model')
      return {
        id: found.id,
        providerID: found.providerID,
        variant,
        context: found.context,
      }
    }
    async function generate(found, prompt, onReady) {
      if (found.context && prompt.length + 1800 > found.context)
        throw Error('large')
      const request = {
        model: {
          providerID: found.providerID,
          id: found.id,
          variant: found.variant,
        },
        prompt,
      }
      onReady()
      for (let i = 0; i < 3; i++) {
        try {
          const response = await api(endpoint, request)
          if (typeof response.text !== 'string') throw Error('provider')
          return response.text
        } catch (e) {
          // v2 starts the stateless catalog lazily. Retry only its pre-routing 404.
          if (e.message !== 'cold') throw e
          if (i === 2) throw Error('model')
          await delay(800, null, { signal })
        }
      }
    }
    return { resolveModel, generate, close }
  } catch (e) {
    close()
    throw e
  }
}
