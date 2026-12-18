import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root =
  process.env.OPENCODE_CONFIG_DIR ||
  join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode')
const path = fileURLToPath(new URL('./start.mjs', import.meta.url)).replaceAll(
  '\\',
  '/',
)
const node = process.execPath.replaceAll('\\', '/')
if (!/^[\p{L}\p{N} :_./()+-]+$/u.test(node + path))
  throw Error('Для установки выберите путь без специальных символов')
const launch =
  (process.platform === 'win32' ? 'node ' : '"' + node + '" ') +
  (process.execArgv.includes('--experimental-sqlite')
    ? '--experimental-sqlite '
    : '') +
  '"' +
  path +
  '" --detach'
const title =
  'Открыть локальную карту скиллов OpenCode и найти повторяющиеся инструкции'
const files = [
  [
    'commands',
    '51.md',
    '---\ndescription: ' +
      title +
      '\n---\n!\x60' +
      launch +
      '\x60\nОтветь одной строкой о запуске. Не читай историю, настройки или файлы и не запускай другие инструменты.\n',
  ],
  [
    'skills/skill-51',
    'SKILL.md',
    '---\nname: skill-51\ndescription: ' +
      title +
      ' по явной просьбе пользователя о 51-м скилле.\n---\nЗапусти один раз через shell следующую команду без аргументов от пользователя.\n\n    ' +
      launch +
      '\n\nНе читай базу и отчёт, не отправляй примеры в модель. Сообщи только о запуске.\n',
  ],
]
for (const [dir, name, data] of files) {
  const file = join(root, dir, name)
  if (existsSync(file) && readFileSync(file, 'utf8') !== data)
    throw Error('Уже существует другой файл: ' + file)
}
for (const [dir, name, data] of files) {
  mkdirSync(join(root, dir), { recursive: true })
  const file = join(root, dir, name)
  if (!existsSync(file)) writeFileSync(file, data, { flag: 'wx' })
}
console.log(
  'Готово. Перезапустите OpenCode и введите /51. Оставьте папку проекта на месте.',
)
