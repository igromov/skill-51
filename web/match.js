// Deliberately small vocabulary. Every hit can be traced to a word.
const vocabulary = [
  ['test', 'тест'],
  ['case', 'кейс'],
  ['scenario', 'сценар', 'сценари'],
  ['negative', 'негативн'],
  ['boundary', 'boundarie', 'граничн'],
  ['value', 'значен', 'знач'],
  ['code', 'код'],
  ['review', 'ревью'],
  ['contract', 'контракт'],
  ['schema', 'схем'],
  ['response', 'ответ'],
  ['request', 'запрос', 'query', 'querie'],
  ['design', 'макет'],
  ['requirement', 'требован', 'требовани'],
  ['release', 'релиз'],
  ['note', 'замет'],
  ['error', 'ошиб'],
  ['log', 'лог'],
  ['security', 'безопасност'],
  ['acceptance', 'приемк'],
  ['criteria', 'критер'],
  ['regression', 'регрессионн'],
  ['migration', 'миграц'],
  ['bug', 'дефект', 'баг'],
  ['report', 'отчет'],
  ['performance', 'производительност'],
]
const dictionary = new Map(
  vocabulary.flatMap((row) => row.map((w) => [w, row[0]])),
)
const common = new Set(
  'это как или для про при что без если все уже надо нужно давай есть мне тебе можешь можно надо пожалуйста сделай делай используй использовать когда каждый перед после всегда только просто еще потом также сразу снова этот этой так чтобы сначала проекта проект файлы файла файл кода код проверь проверить проверки проверка добавь добавлять новый новые the and for with use this that from when your'.split(
    ' ',
  ),
)
export function words(s) {
  const list = (
    s
      .toLowerCase()
      .replaceAll('ё', 'е')
      .match(/[\p{L}\d]+/gu) || []
  ).filter(
    (x) =>
      x.length >= 3 &&
      (!common.has(x) || x.startsWith('код')) &&
      !/^\d+$/.test(x),
  )
  return [
    ...new Set(
      list
        .map((x) =>
          x
            .replace(
              /^([а-я]{3,}?)(аний|ения|иями|ами|ого|ому|ыми|ить|ать|ять|ьте|ах|ов|ия|ий|ие|ую|ой|ым|ом|ей|ий|ое|ых|ая|ые|ый|ка|ки|ку|и|ы|а|я|е|у|о)$/,
              '$1',
            )
            .replace(/^([a-z]{3,})s$/, '$1'),
        )
        .map((w) => dictionary.get(w) || w),
    ),
  ]
}
export function overlap(a, b) {
  const set = new Set(b)
  return a.filter((x) => set.has(x))
}
export function match(request, description) {
  return overlap(words(request), words(description)).length >= 2
}
export function compareTerms(request, old, next) {
  const tokens = words(request)
  const before = overlap(tokens, words(old))
  const after = overlap(tokens, words(next))
  return {
    kept: overlap(before, after),
    added: after.filter((t) => !before.includes(t)),
    lost: before.filter((t) => !after.includes(t)),
  }
}
export function suggest(m) {
  const current = new Set(words(m.desc))
  const counts = new Map()
  for (const e of m.examples) {
    const unique = new Set()
    for (const word of e.prompt.toLowerCase().match(/[а-яёa-z]{4,}/g) || []) {
      const token = words(word)[0]
      if (!token || current.has(token) || unique.has(token)) continue
      unique.add(token)
      const group = counts.get(token) || { word, n: 0 }
      group.n++
      counts.set(token, group)
    }
  }
  // Restrict automatic additions to generic concepts, never copy a raw prompt.
  const concepts = [
    [/^лимит/, 'лимиты'],
    [/^сумм/, 'суммы'],
    [/^авторизац/, 'авторизация'],
    [/^парол/, 'пароли'],
    [/^форм/, 'формы'],
    [/^оплат/, 'оплата'],
    [/^вход/, 'вход'],
    [/^ответ/, 'ответы API'],
    [/^контракт/, 'контракты API'],
    [/^ошиб/, 'ошибки'],
    [/^лог/, 'логи'],
    [/^миграц/, 'миграции'],
  ]
  const cues = concepts
    .filter(([re]) =>
      [...counts.values()].some((x) => x.n >= 2 && re.test(x.word)),
    )
    .map(([, label]) => label)
  return cues.length
    ? m.desc.replace(/\.$/, '') +
        '. Дополнительные темы — «' +
        cues.join('», «') +
        '».'
    : m.desc
}
