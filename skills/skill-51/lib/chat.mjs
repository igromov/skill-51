import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { defaultDB } from './history.mjs'
import { validate } from './report.mjs'

// Only the final text for the marked command. Never select other replies,
// reasoning, tool output, session credentials or a "latest" active session.
export function reader(file = defaultDB) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    db.exec(
      'PRAGMA query_only=ON;PRAGMA trusted_schema=OFF;PRAGMA busy_timeout=1000',
    )
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((r) => r.name),
    )
    const sources = []
    if (tables.has('session_message')) {
      const user = db.prepare(
        "SELECT session_id,seq FROM session_message WHERE type='user' AND time_created>=? AND instr(data,?)>0 LIMIT 2",
      )
      const next = db.prepare(
        "SELECT id,type,json_extract(data,'$.time.completed') completed,json_extract(data,'$.finish') finish,json_extract(data,'$.error') IS NOT NULL failed FROM session_message WHERE session_id=? AND seq>? AND type IN ('assistant','user') ORDER BY seq LIMIT 1",
      )
      const split = tables.has('session_part')
        ? db.prepare(
            "SELECT json_extract(data,'$.text') text FROM session_part WHERE session_id=? AND message_id=? AND type='text' ORDER BY ordinal",
          )
        : null
      const inline = db.prepare(
        "SELECT json_extract(p.value,'$.text') text FROM session_message m,json_each(m.data,'$.content') p WHERE m.session_id=? AND m.id=? AND json_extract(p.value,'$.type')='text' ORDER BY p.key",
      )
      sources.push({
        user,
        next: (m) => next.get(m.session_id, m.seq),
        parts: (m, a) => {
          const rows = split?.all(m.session_id, a.id)
          return rows?.length ? rows : inline.all(m.session_id, a.id)
        },
      })
    }
    if (tables.has('message') && tables.has('part')) {
      const user = db.prepare(
        "SELECT DISTINCT m.id,m.session_id FROM message m JOIN part p ON p.session_id=m.session_id AND p.message_id=m.id WHERE m.time_created>=? AND instr(p.data,?)>0 AND json_extract(m.data,'$.role')='user' AND json_extract(p.data,'$.type')='text' LIMIT 2",
      )
      const next = db.prepare(
        "SELECT id,'assistant' type,json_extract(data,'$.time.completed') completed,json_extract(data,'$.finish') finish,json_extract(data,'$.error') IS NOT NULL failed FROM message WHERE session_id=? AND json_extract(data,'$.parentID')=? AND json_extract(data,'$.role')='assistant' ORDER BY time_created,id LIMIT 1",
      )
      const parts = db.prepare(
        "SELECT json_extract(data,'$.text') text FROM part WHERE session_id=? AND message_id=? AND json_extract(data,'$.type')='text' ORDER BY time_created,id",
      )
      sources.push({
        user,
        next: (m) => next.get(m.session_id, m.id),
        parts: (m, a) => parts.all(m.session_id, a.id),
      })
    }
    if (!sources.length) throw Error('chatDb')
    return {
      close: () => db.close(),
      bind(marker, since) {
        const matches = sources.flatMap((source) =>
          source.user.all(since, marker).map((m) => ({ source, m })),
        )
        if (matches.length > 1) throw Error('chatLink')
        if (!matches.length) return
        const [{ source, m }] = matches
        return () => {
          const a = source.next(m)
          if (!a) return
          if (a.type !== 'assistant' || a.failed) throw Error('chatStopped')
          if (!a.completed) return
          if (a.finish && !['stop', 'end_turn', 'end-turn'].includes(a.finish))
            throw Error('chatStopped')
          return source
            .parts(m, a)
            .map((r) => r.text)
            .join('\n')
        }
      },
    }
  } catch (e) {
    db.close()
    throw e
  }
}

export function parseReply(text, data) {
  if (typeof text !== 'string' || text.length > 100000) throw Error('schema')
  const blocks = [
    ...text.matchAll(
      /^[ \t]*\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)^\x60{3}[ \t]*\r?$/gim,
    ),
  ]
  if (blocks.length > 1) throw Error('schema')
  return validate(blocks[0]?.[1] ?? text, data)
}

export async function chat(
  input,
  publish,
  { file = defaultDB, timeout = 300000, onReply = () => {} } = {},
) {
  const marker = 'skill-51:chat:' + randomBytes(16).toString('hex')
  const started = Date.now()
  let db, reply
  try {
    db = reader(file)
    publish(marker + '\n' + input.prompt)
    while (Date.now() - started < timeout) {
      reply ??= db.bind(marker, started - 60000)
      if (!reply && Date.now() - started > 30000) throw Error('chatLink')
      const text = reply?.()
      if (text !== undefined) {
        try {
          onReply()
          return parseReply(text, input.data)
        } catch {
          throw Error('schema')
        }
      }
      await delay(reply ? 600 : 300)
    }
    throw Error('timeout')
  } catch (e) {
    if (['chatLink', 'chatStopped', 'schema', 'timeout'].includes(e.message))
      throw e
    throw Error('chatDb')
  } finally {
    db?.close()
  }
}
