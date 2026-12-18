function parse(text) {
  const steps = text
    .replace(/^сначала\s+/i, '')
    .split(
      /(?:,? затем |,? потом |,? после этого | и (?=выпиши|покажи|составь|сохрани|выведи|верни|сравни|сверь|оформи|проверь|подготовь|укажи))/i,
    )
  const comparison = steps[0].match(
    /^(?:сравни|сверь|сопоставь|сравните|сопоставьте|сверьте) (.+?) (?:с|со|и) (.+)$/i,
  )
  const type = comparison
    ? 'Сравнение двух источников'
    : /^(проверь|протестируй|проведи проверку)/i.test(text)
      ? 'Проверка'
      : /сводк|резюме|отч[её]т/i.test(text)
        ? 'Сводка'
        : 'Общий'
  return { steps, comparison, type }
}
export const template = (h) =>
  h.rule ? 'Правило' : h.existing ? 'Дополнение' : parse(h.text).type

export function markdown(h) {
  const text = h.text.replace(/^(нет[, ]+|я же просил[, ]+)/i, '')
  if (h.rule) return '- ' + text + '.'
  if (h.existing) return '## Дополнение к ' + h.existing + '\n\n- ' + text + '.'
  const { steps, comparison, type } = parse(text)
  const slug = steps[0]
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(
      /[а-я]/g,
      (c) =>
        'a b v g d e zh z i y k l m n o p r s t u f h ts ch sh sch _ y _ e yu ya'.split(
          ' ',
        )[c.charCodeAt(0) - 1072],
    )
    .replace(/[^a-z0-9]+/g, '-')
    .split('-')
    .filter(Boolean)
    .slice(0, 4)
    .join('-')
    .slice(0, 48)
    .replace(/-$/, '')
  const input = comparison
    ? 'Для задачи «' +
      steps[0] +
      '» нужны оба источника. Уточни версии, период и границы сравнения.'
    : 'Уточни объект для задачи «' +
      steps[0] +
      '» и недостающие исходные материалы.'
  const output =
    steps.length > 1
      ? steps.at(-1) + '.'
      : 'Покажи результат и перечисли непроверенные пункты.'
  const extra = comparison
    ? [
        'Сопоставь элементы по общему признаку. Отметь, что есть только в одном источнике.',
        'Подкрепи различия ссылками на оба источника. Отдельно укажи то, что нельзя сопоставить.',
      ]
    : type === 'Проверка'
      ? [
          'Зафиксируй критерий успеха. Для каждого пункта укажи ожидаемый и наблюдаемый результат.',
        ]
      : type === 'Сводка'
        ? [
            'Определи период, сгруппируй факты по темам и укажи источники. Отдели решения от открытых вопросов.',
          ]
        : []
  const actions = [
    steps[0] + '.',
    ...extra,
    ...steps.slice(1, -1).map((s) => s + '.'),
  ]
  const table = comparison
    ? [
        '',
        '| Объект | Первый источник | Второй источник | Расхождение | Уточнить |',
        '| --- | --- | --- | --- | --- |',
      ]
    : []
  return [
    '---',
    'name: ' + (slug || 'personal-workflow'),
    'description: ' +
      JSON.stringify('Используй для задачи «' + steps[0] + '».'),
    '---',
    '',
    '## Вход',
    input,
    '',
    '## Действия',
    ...actions.map((s, i) => i + 1 + '. ' + s[0].toUpperCase() + s.slice(1)),
    '',
    '## Результат',
    output[0].toUpperCase() + output.slice(1),
    ...table,
  ].join('\n')
}
