import { chat } from './chat.mjs'
import { connect, errors, identifier } from './opencode.mjs'
import { prepare, validate, representatives } from './report.mjs'
import { demoReport } from './demo.mjs'
import { scan } from './scan.mjs'

export function explicitModel(value) {
  const [, providerID, id, variant] =
    /^([^/]+)\/([^#]+)(?:#(.+))?$/.exec(value || '') || []
  if (
    !identifier(providerID) ||
    !identifier(id) ||
    (variant && !identifier(variant))
  )
    throw Error('model')
  return { providerID, id, variant }
}

// One bounded generation. Keep the whole usable catalogue together whenever possible.
export function packet(report, context, inChat = false) {
  const { examples, catalog } = report.sample
  const limit = Math.min(96000, context ? context - 1800 : 32000)
  const used = catalog.filter((k) => k.loads),
    idle = catalog.filter((k) => !k.loads)
  const ordered = []
  for (let i = 0; i < Math.max(used.length, idle.length); i++) {
    if (used[i]) ordered.push(used[i])
    if (idle[i]) ordered.push(idle[i])
  }
  function fit(n, k) {
    try {
      const entries = representatives(examples, n)
      const input = prepare(
        report,
        [...entries, ...ordered.slice(0, k)],
        inChat,
      )
      if (input.prompt.length <= limit) return input
    } catch (e) {
      if (e.message !== 'large') throw e
    }
  }
  // Start with the complete catalogue and every eligible turn. Reduce the
  // selection only when the actual serialized prompt doesn't fit.
  let k = Math.min(ordered.length, 1200)
  const all = fit(examples.length, k)
  if (all) return all
  const baseline = Math.min(12, examples.length)
  while (k > 0 && !fit(baseline, k)) k = Math.floor(k * 0.85)
  let lo = 2,
    hi = examples.length,
    best
  while (lo <= hi) {
    const n = Math.floor((lo + hi) / 2)
    const input = fit(n, k)
    if (input) {
      best = input
      lo = n + 1
    } else hi = n - 1
  }
  if (best) return best
  throw Error('large')
}

export async function revision(
  options,
  emit = () => {},
  signal = new AbortController().signal,
) {
  const filtered = await scan(options, emit)
  const report = filtered({})
  let last, signature
  const view = ({ days = 0, exclude = [] } = {}) => {
    if (!days && !exclude.length) return report
    const key = JSON.stringify([days, exclude])
    if (signature !== key) {
      last = { ...filtered({ days, exclude }), filtered: true }
      signature = key
    }
    return last
  }
  const { sample } = report
  report.findings = []
  function track(input) {
    const { examples, catalog } = input.data
    const chats = [...new Set(examples.map((e) => e.chat))]
    report.coverage = {
      examples: examples.length,
      catalog: catalog.length,
      chats,
      turns: examples.map((e) => [e.chat, e.order]),
      available: report.eligibleDialogs,
      eligibleCatalog: sample.catalog.length,
    }
    emit({
      stage: 'model',
      phase: 'Жду ответ модели',
      examples: examples.length,
      dialogs: chats.length,
      catalog: catalog.length,
    })
  }
  if (options.mode === 'demo') {
    Object.assign(
      report,
      validate(JSON.stringify({ findings: demoReport(sample) }), sample),
    )
    return view
  }
  if (options.publish) {
    if (sample.examples.length < 2) return view
    try {
      const input = packet(report, undefined, true)
      const result = await chat(
        input,
        (text) => {
          options.publish(text)
          track(input)
        },
        {
          onReply: () =>
            emit({ stage: 'validate', phase: 'Проверяю рекомендации' }),
        },
      )
      Object.assign(report, result, {
        model: 'Текущий чат',
      })
    } catch (err) {
      report.error = Object.hasOwn(errors, err.message)
        ? errors[err.message]
        : errors.chatDb
    }
    return view
  }
  if (!options.model || sample.examples.length < 2) return view
  const ctrl = new AbortController()
  const abort = () => ctrl.abort()
  signal.throwIfAborted()
  signal.addEventListener('abort', abort, { once: true })
  const deadline = setTimeout(abort, 240000)
  let client
  try {
    emit({ stage: 'connect', phase: 'Проверяю модель OpenCode' })
    client = await connect(ctrl.signal, options.env)
    const selected = await client.resolveModel(options.model)
    const { prompt, data } = packet(report, selected.context)
    report.model =
      selected.providerID +
      '/' +
      selected.id +
      (selected.variant ? '#' + selected.variant : '')
    const raw = await client.generate(selected, prompt, () => track({ data }))
    emit({ stage: 'validate', phase: 'Проверяю рекомендации' })
    try {
      Object.assign(report, validate(raw, data))
    } catch {
      throw Error('schema')
    }
  } catch (err) {
    signal.throwIfAborted()
    report.error = ctrl.signal.aborted
      ? errors.timeout
      : Object.hasOwn(errors, err.message)
        ? errors[err.message]
        : errors.provider
  } finally {
    clearTimeout(deadline)
    signal.removeEventListener('abort', abort)
    client?.close()
  }
  return view
}
