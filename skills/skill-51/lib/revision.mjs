import { chat } from './chat.mjs'
import { connect, errors, identifier } from './opencode.mjs'
import { prepare, validate } from './report.mjs'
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
  let n = examples.length,
    k = Math.min(ordered.length, 1200)
  while (n >= 2) {
    try {
      const input = prepare(
        report,
        [...examples.slice(0, n), ...ordered.slice(0, k)],
        inChat,
      )
      if (input.prompt.length <= limit) return input
    } catch (e) {
      if (e.message !== 'large') throw e
    }
    if (n > 12 || !k) n = Math.max(1, Math.floor(n * 0.8))
    else k = Math.floor(k * 0.8)
  }
  throw Error('large')
}

export async function revision(
  options,
  emit = () => {},
  signal = new AbortController().signal,
) {
  const filtered = await scan(options, emit)
  const report = filtered({})
  const view = ({ days = 0, exclude = [] } = {}) =>
    days || exclude.length
      ? { ...filtered({ days, exclude }), filtered: true }
      : report
  const { sample } = report
  report.findings = []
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
      const result = await chat(input, options.publish)
      Object.assign(report, result, {
        model: 'Текущий чат',
        coverage: {
          examples: input.data.examples.length,
          catalog: input.data.catalog.length,
        },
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
    emit({ phase: 'Проверяю модель OpenCode' })
    client = await connect(ctrl.signal, options.env)
    const selected = await client.resolveModel(options.model)
    const { prompt, data } = packet(report, selected.context)
    report.model =
      selected.providerID +
      '/' +
      selected.id +
      (selected.variant ? '#' + selected.variant : '')
    report.coverage = {
      examples: data.examples.length,
      catalog: data.catalog.length,
    }
    const raw = await client.generate(selected, prompt, () =>
      emit({
        phase: 'Анализирую загрузки и пересечения скиллов',
        ...report.coverage,
      }),
    )
    emit({ phase: 'Проверяю выводы и ссылки на примеры' })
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
