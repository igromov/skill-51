import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const self = fileURLToPath(import.meta.url)
const source = dirname(self)
const home = homedir()
const config = resolve(
  process.env.OPENCODE_CONFIG_DIR ||
    join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode'),
)
const managed = join(config, 'skills', 'skill-51')
const canonical = join(home, '.agents', 'skills', 'skill-51')
const command = join(config, 'commands', '51.md')
const archiveCommand = join(config, 'commands', '51-archive.md')
const receipt = '.skill-51.sha256'
const v4Files = [
  'SKILL.md',
  'setup.mjs',
  'start.mjs',
  'package.json',
  'lib/analyze.mjs',
  'lib/demo.mjs',
  'lib/history.mjs',
  'lib/scan.mjs',
  'web/app.js',
  'lib/opencode.mjs',
  'web/index.html',
  'lib/report.mjs',
  'web/style.css',
]
const v5Files = [...v4Files, 'lib/revision.mjs']
const files = [...v5Files, 'lib/chat.mjs']
const previousFiles = v4Files.map((f) =>
  f === 'lib/opencode.mjs'
    ? 'web/draft.js'
    : f === 'lib/report.mjs'
      ? 'web/match.js'
      : f,
)
const stat = (path) => fs.lstatSync(path, { throwIfNoEntry: false })
const hash = (text) => createHash('sha256').update(text).digest('hex')
const fail = (message) => {
  throw new Error(message)
}
function read(path) {
  if (!stat(path)?.isFile())
    fail('Файл отсутствует или заменён ссылкой: ' + path)
  return fs.readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
}
function digest(dir, inventory = files) {
  return hash(
    JSON.stringify(inventory.map((file) => [file, read(join(dir, file))])),
  )
}
function verifyInventory(dir, expected) {
  function visit(base) {
    for (const entry of fs.readdirSync(join(dir, base), {
      withFileTypes: true,
    })) {
      const key = base + entry.name
      if (entry.isDirectory() && expected.some((f) => f.startsWith(key + '/')))
        visit(key + '/')
      else if (!entry.isFile() || !expected.includes(key))
        fail('Есть посторонние файлы или ссылки. Оставляю папку без изменений.')
    }
  }
  visit('')
}
function shellPath(raw) {
  const value = raw.replaceAll('\\', '/')
  if (!/^[\p{L}\p{N} :_./()+-]+$/u.test(value))
    fail('Для /51 нужен путь без специальных символов оболочки.')
  return '"' + value + '"'
}
function oldCommandBody(target) {
  const flag = process.execArgv.includes('--experimental-sqlite')
    ? ' --experimental-sqlite'
    : ''
  const launch =
    'node' + flag + ' ' + shellPath(join(target, 'start.mjs')) + ' --detach'
  return (
    '---\ndescription: Открыть локальный отчёт OpenCode · skill-51\n---\n!\x60' +
    launch +
    '\x60\nОтветь одной строкой о запуске. Не читай историю, настройки или файлы и не запускай другие инструменты.\n'
  )
}

function v5CommandBody(target) {
  const flag = process.execArgv.includes('--experimental-sqlite')
    ? ' --experimental-sqlite'
    : ''
  const launch = 'node' + flag + ' ' + shellPath(join(target, 'start.mjs'))
  return [
    '---',
    'description: Анализ скиллов · фрагменты истории отправятся модели чата',
    'subagent: false',
    '---',
    '!\x60' + launch + ' --ticket\x60',
    'Пользователь запустил /51. Сообщи «Анализирую скиллы…». Затем один раз вызови инструмент оболочки с таймаутом 360000 мс, дождись результата. Скопируй без изменений строку node с параметром --session.',
    'Не добавляй параметры и не запускай другие инструменты. Не читай историю, настройки или отчёт. Передай только итоговый статус, включая ошибку, если она была. Не повторяй запуск.',
    '',
  ].join('\n')
}

function commandBody(target, archive) {
  const flag = process.execArgv.includes('--experimental-sqlite')
    ? ' --experimental-sqlite'
    : ''
  // GUI-launched macOS apps can omit Homebrew directories.
  const runtime =
    process.platform === 'darwin'
      ? 'PATH="$PATH:/opt/homebrew/bin:/usr/local/bin" node'
      : 'node'
  const launch = runtime + flag + ' ' + shellPath(join(target, 'start.mjs'))
  return [
    '---',
    archive
      ? 'description: Ревизия архива · фрагменты старых диалогов сохранятся в этом чате'
      : 'description: Ревизия скиллов · фрагменты истории сохранятся в этом чате',
    'subagent: false',
    '---',
    '!\x60' +
      launch +
      ' --chat' +
      (archive ? ' --db ' + shellPath(archive) : '') +
      '\x60',
    '',
  ].join('\n')
}

// Recognise only the exact 0.1.0 generated pair, apart from the two absolute paths.
function legacyPair(dir) {
  const skill = join(dir, 'SKILL.md')
  if (!stat(command)?.isFile() || !stat(skill)?.isFile()) return false
  const a = read(command),
    b = read(skill)
  const line = a.match(
    /!\x60((?:node|"[^"\n]+")(?: --experimental-sqlite)? "[^"\n]+\/start\.mjs" --detach)\x60/,
  )?.[1]
  return (
    line &&
    hash(a.replace(line, 'LAUNCH')) ===
      '831becca1714bf899818249159d5a0b469c91a073562b943b1d8195efce9ed0d' &&
    hash(b.replace(line, 'LAUNCH')) ===
      'b8deabcc44019e0964e7df157ce8d73ad38c4c41c92ff7c0b9442b73b3a6985a'
  )
}

function locate() {
  const paths = [
    canonical,
    managed,
    join(config, 'skill', 'skill-51'),
    join(home, '.claude', 'skills', 'skill-51'),
  ]
  const found = paths.filter((p) => stat(p))
  if (new Set(found.map((p) => fs.realpathSync(p))).size > 1)
    fail('Найдено несколько установок skill-51. Сначала устраните дубликаты.')
  if (found[0] && ![managed, canonical].includes(found[0]))
    fail('Уже есть другая установка skill-51.')
  return found[0] || managed
}

// No user arguments in the shell template. The user binds one local file
// explicitly; /51 itself always reads the active OpenCode profile.
function ownArchive(target) {
  if (!stat(archiveCommand)?.isFile()) return false
  const body = read(archiveCommand)
  const file = body.match(/ --chat --db "([^"\n]+)"\x60/)?.[1]
  if (!file) return false
  try {
    return body === commandBody(target, file)
  } catch {
    return false
  }
}
function archiveShortcut(file) {
  const target = locate()
  if (!file) {
    if (!stat(archiveCommand)) return 'Ярлык /51-archive отсутствует.'
    if (!ownArchive(target))
      fail('Команда /51-archive изменена. Оставляю её без изменений.')
    fs.unlinkSync(archiveCommand)
    return 'Ярлык /51-archive удалён. Архив сохранён.'
  }
  apply('--check')
  if (/^[\\/]{2}/.test(file)) fail('Выберите локальный файл opencode.db.')
  let path = resolve(file)
  if (stat(path)?.isDirectory()) path = join(path, 'opencode.db')
  if (!stat(path)?.isFile() || !/[\\/]opencode\.db$/i.test(path))
    fail('Укажите локальный файл opencode.db или папку с ним.')
  if (stat(join(config, 'command', '51-archive.md')))
    fail('Есть другая команда /51-archive.')
  const expected = commandBody(target, path)
  if (stat(archiveCommand)) {
    if (!ownArchive(target) || read(archiveCommand) !== expected)
      fail(
        'Команда /51-archive занята. Для смены архива сначала выполните --remove-archive.',
      )
  } else fs.writeFileSync(archiveCommand, expected, { flag: 'wx', mode: 0o600 })
  return 'Перезапустите OpenCode. /51-archive отправит отфильтрованные фрагменты из архива в текущий чат. Команда /51 работает как прежде.'
}

function apply(mode) {
  const remove = mode === '--remove',
    check = mode === '--check',
    shortcut = mode === '--command'
  const target = locate()
  const exists = !!stat(target)
  const previous = stat(command) ? read(command) : null
  const expected = commandBody(target)
  const oldShortcut =
    previous === v5CommandBody(target) ||
    previous === oldCommandBody(target) ||
    previous ===
      oldCommandBody(target).replace(
        'локальный отчёт',
        'локальную карту скиллов',
      )
  const owned = target === managed && exists && !!stat(join(target, receipt))
  const legacy =
    target === managed &&
    exists &&
    !owned &&
    mode === 'install' &&
    legacyPair(target)
  if (previous !== null && previous !== expected && !legacy && !oldShortcut)
    fail('Команда /51 уже существует или изменена. Оставляю её без изменений.')
  if (mode === '--remove-command') {
    if (ownArchive(target)) fs.unlinkSync(archiveCommand)
    if (previous === expected || oldShortcut) fs.unlinkSync(command)
    return 'Ярлык /51 удалён. Скилл сохранён.'
  }
  if (stat(join(config, 'command', '51.md')))
    fail('Обнаружена другая команда в command/51.md.')
  if (remove && !exists) {
    if (ownArchive(target)) fs.unlinkSync(archiveCommand)
    if (previous === expected || oldShortcut) fs.unlinkSync(command)
    return 'Установка отсутствует.'
  }
  if ((check || shortcut) && !exists) fail('Сначала установите skill-51.')
  if (exists && !stat(target).isDirectory() && !stat(target).isSymbolicLink())
    fail('Путь скилла занят.')
  if (owned || legacy) {
    if (stat(target).isSymbolicLink())
      fail('Управляемая папка заменена ссылкой.')
    const inventory = stat(join(target, 'web/match.js'))
      ? previousFiles
      : stat(join(target, 'lib/revision.mjs'))
        ? stat(join(target, 'lib/chat.mjs'))
          ? files
          : v5Files
        : v4Files
    verifyInventory(target, legacy ? ['SKILL.md'] : [...inventory, receipt])
    if (
      owned &&
      digest(target, inventory) !== read(join(target, receipt)).trim()
    )
      fail(
        'Установленные файлы изменены вручную. Сохраните изменения отдельно.',
      )
  } else if (exists) {
    if (remove)
      fail(
        'Эта установка принадлежит другому установщику. Используйте Skills CLI.',
      )
    if (digest(target) !== digest(source))
      fail(
        'Уже есть другая версия skill-51. Обновите её исходным установщиком.',
      )
  }
  const outdated = owned && !stat(join(target, 'lib/chat.mjs'))
  if (outdated && !remove && mode !== 'install')
    fail('Сначала обновите скилл через установщик.')
  if (check) {
    if (previous !== expected || digest(target) !== digest(source))
      fail('Комплект или /51 отличается от ожидаемой версии.')
    return 'Проверено: skill-51, файлы отчёта и /51 на месте.'
  }
  const replace =
    mode === 'install' &&
    (!exists ||
      legacy ||
      (owned && (outdated || digest(source) !== digest(target))))
  if (!remove && !replace && previous === expected)
    return 'Скилл и /51 уже установлены.'
  fs.mkdirSync(config, { recursive: true })
  const stage = fs.mkdtempSync(join(config, '.skill-51-'))
  const next = join(stage, 'next'),
    backup = join(stage, 'old'),
    oldCommand = join(stage, '51.md'),
    oldArchive = join(stage, '51-archive.md')
  let installed = false,
    added = false
  try {
    if (replace) {
      for (const file of files) {
        const dest = join(next, file)
        fs.mkdirSync(dirname(dest), { recursive: true })
        fs.writeFileSync(dest, read(join(source, file)), { flag: 'wx' })
      }
      if (digest(next) !== digest(source)) fail('Ошибка копирования скилла.')
      fs.writeFileSync(join(next, receipt), digest(next) + '\n', { flag: 'wx' })
      fs.mkdirSync(dirname(managed), { recursive: true })
    }
    if (!remove) fs.mkdirSync(dirname(command), { recursive: true })
    if (previous !== null && (remove || legacy || oldShortcut))
      fs.renameSync(command, oldCommand)
    if (remove && ownArchive(target)) fs.renameSync(archiveCommand, oldArchive)
    if (exists && (remove || replace)) fs.renameSync(managed, backup)
    if (replace) {
      fs.renameSync(next, managed)
      installed = true
    }
    if (!remove && (previous === null || legacy || oldShortcut)) {
      fs.writeFileSync(command, expected, { flag: 'wx' })
      added = true
    }
    if (
      !remove &&
      (read(command) !== expected || digest(target) !== digest(source))
    )
      fail('Проверка установки не пройдена.')
  } catch (err) {
    if (added) fs.unlinkSync(command)
    if (installed) fs.renameSync(managed, next)
    if (stat(backup)) fs.renameSync(backup, managed)
    if (stat(oldCommand)) fs.renameSync(oldCommand, command)
    if (stat(oldArchive)) fs.renameSync(oldArchive, archiveCommand)
    throw err
  } finally {
    if (!stat(backup) && !stat(oldCommand) && !stat(oldArchive))
      fs.rmSync(stage, { recursive: true, force: true })
  }
  if (stat(stage)) fs.rmSync(stage, { recursive: true, force: true })
  return remove
    ? 'Скилл и /51 удалены.'
    : 'Готово. Перезапустите OpenCode и введите /51.'
}

export function run(args, repo = false) {
  try {
    const mode = args[0] || (repo ? 'install' : '--check')
    const allowed = ['--check', '--command', '--remove-command', '--remove']
    if (repo) allowed.push('install')
    if (
      (mode === '--archive' && args.length === 2 && args[1]) ||
      (mode === '--remove-archive' && args.length === 1)
    ) {
      console.log(archiveShortcut(args[1]))
      return
    }
    if (args.length > 1 || !allowed.includes(mode))
      fail('Неизвестный режим установки.')
    if (!process.getBuiltinModule('node:sqlite'))
      fail('Для запуска нужен Node.js 24.')
    console.log(apply(mode))
  } catch (err) {
    console.error(
      err.code ? 'Не удалось завершить установку: ' + err.code : err.message,
    )
    process.exitCode = 1
  }
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === self)
  run(process.argv.slice(2))
