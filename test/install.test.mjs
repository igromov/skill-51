import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'

const flags = process.execArgv.filter((x) => x === '--experimental-sqlite')
function profile(t) {
  const home = fs.mkdtempSync(join(tmpdir(), 'Skill 51 test '))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const root = join(home, '.config', 'opencode')
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    OPENCODE_CONFIG_DIR: root,
  }
  const target = join(root, 'skills', 'skill-51')
  const cli = join(home, '.agents', 'skills', 'skill-51')
  const command = join(root, 'commands', '51.md')
  const run = (file, ...args) =>
    spawnSync(process.execPath, [...flags, file, ...args], {
      env,
      encoding: 'utf8',
      timeout: 8000,
    })
  const install = (...args) => run(resolve('install.mjs'), ...args)
  return { home, root, target, cli, command, env, run, install }
}
function ok(p) {
  assert.equal(p.status, 0, p.stderr)
}
function reject(p) {
  assert.equal(p.status, 1)
}
async function demo(folder, env) {
  const child = spawn(
    process.execPath,
    [...flags, join(folder, 'start.mjs'), '--demo', '--no-open'],
    { env, stdio: ['ignore', 'pipe', 'inherit'] },
  )
  try {
    const [data] = await once(child.stdout, 'data', {
      signal: AbortSignal.timeout(6000),
    })
    const url = new URL(data.toString().trim().split('\n').at(-1))
    assert.equal(url.hostname, '127.0.0.1')
    for (const path of [
      '/',
      '/app.js',
      '/draft.js',
      '/match.js',
      '/style.css',
    ]) {
      const r = await fetch(url.origin + path)
      assert.equal(r.status, 200)
      await r.text()
    }
    const r = await fetch(url.origin + '/scan', {
      method: 'POST',
      headers: { 'X-Key': url.hash.slice(1) },
      body: JSON.stringify({ days: 0, exclude: [] }),
    })
    const result = JSON.parse((await r.text()).trim().split('\n').at(-1)).report
    assert.equal(result.mode, 'demo')
    assert.equal(result.loads, 135)
  } finally {
    child.kill()
  }
}
test('agent installation and update survive deletion of the clone', async (t) => {
  const { home, command, target, run, install, env } = profile(t)
  const repo = join(home, 'temporary clone')
  fs.mkdirSync(repo)
  fs.copyFileSync('install.mjs', join(repo, 'install.mjs'))
  fs.cpSync('skills', join(repo, 'skills'), { recursive: true })
  fs.appendFileSync(
    join(repo, 'skills', 'skill-51', 'web', 'style.css'),
    '/* previous */',
  )
  ok(run(join(repo, 'install.mjs')))
  ok(run(join(repo, 'install.mjs'), '--check'))
  assert.ok(!fs.readFileSync(command, 'utf8').includes('temporary clone'))
  fs.rmSync(repo, { recursive: true })
  await demo(target, env)
  ok(install())
  ok(install('--check'))
  assert.doesNotMatch(
    fs.readFileSync(join(target, 'web', 'style.css'), 'utf8'),
    /previous/,
  )
  ok(run(join(target, 'setup.mjs'), '--remove'))
  assert.ok(!fs.existsSync(command) && !fs.existsSync(target))
  ok(install('--remove'))
})
test('unmanaged and edited files survive install and removal', (t) => {
  const { root, command, target, install } = profile(t)
  fs.mkdirSync(join(root, 'commands'), { recursive: true })
  fs.writeFileSync(command, 'custom')
  reject(install())
  assert.equal(fs.existsSync(target), false)
  fs.unlinkSync(command)
  ok(install())
  fs.writeFileSync(join(target, 'notes.md'), 'mine')
  reject(install('--remove'))
  fs.unlinkSync(join(target, 'notes.md'))
  fs.appendFileSync(join(target, 'SKILL.md'), 'mine')
  reject(install())
  reject(install('--remove'))
  reject(install('--check'))
  assert.match(fs.readFileSync(join(target, 'SKILL.md'), 'utf8'), /mine$/)
  assert.ok(fs.existsSync(command))
})
test('reuse a CLI skill, register only /51, never replace CLI files', async (t) => {
  const { cli, command, target, install, run, env } = profile(t)
  fs.cpSync('skills/skill-51', cli, { recursive: true })
  const hook = join(cli, 'setup.mjs')
  ok(run(hook, '--command'))
  ok(run(hook, '--check'))
  ok(install())
  assert.ok(!fs.existsSync(target))
  assert.ok(!fs.existsSync(join(cli, '.skill-51.sha256')))
  assert.ok(
    fs.readFileSync(command, 'utf8').includes(cli.replaceAll('\\', '/')),
  )
  await demo(cli, env)
  reject(install('--remove'))
  ok(run(hook, '--remove-command'))
  assert.ok(!fs.existsSync(command))
  fs.unlinkSync(join(cli, 'web', 'index.html'))
  reject(run(hook, '--command'))
  assert.ok(!fs.existsSync(command))
})
test('do not follow a foreign command symlink or replace a skill', (t) => {
  const { root, home, target, command, install } = profile(t)
  fs.mkdirSync(target, { recursive: true })
  fs.writeFileSync(join(target, 'SKILL.md'), 'local')
  reject(install())
  assert.equal(fs.existsSync(command), false)
  fs.mkdirSync(join(root, 'commands'), { recursive: true })
  fs.symlinkSync(
    home,
    command,
    process.platform === 'win32' ? 'junction' : 'dir',
  )
  reject(install())
  assert.equal(fs.readFileSync(join(target, 'SKILL.md'), 'utf8'), 'local')
})
