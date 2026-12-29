#!/usr/bin/env node
// M15 #334. Local mock Dengxia HTTP server using purely synthetic books.
// Serves /open/v1/* endpoints (books, volume fragments, code-point text excerpts, search, style, guide, me, echo, timeout)
// plus local-only control endpoints under /__mock/* (visibility, mode, state, reset).
// Usage: node tests/applications/dengxia-mock/server.mjs [port]

import http from 'node:http'
import { fileURLToPath } from 'node:url'
import {
  MALICIOUS_FRAGMENT_PAYLOAD,
  SYNTHETIC_STYLE_CSS,
  codePointLength,
  createSyntheticCorpus,
  sliceCodePoints
} from './corpus.mjs'

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  })
  res.end(body)
}

function readBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > maxBytes) {
        reject(new Error('BODY_TOO_LARGE'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function parsePartsParam(partsParam) {
  if (!partsParam || typeof partsParam !== 'string') return null
  const items = partsParam.split(',').map(s => s.trim()).filter(Boolean)
  if (!items.length || items.length > 32) return null
  const out = []
  for (const item of items) {
    const m = /^(0|[1-9][0-9]{0,8})-(0|[1-9][0-9]{0,8})$/.exec(item)
    if (!m) return null
    const start = Number(m[1])
    const end = Number(m[2])
    if (start >= end) return null
    out.push({ start, end })
  }
  return out
}

export function startMockDengxiaServer(options = {}) {
  const port = options.port ?? 0
  const validToken = options.validToken ?? 'mock-dengxia-token'
  const books = createSyntheticCorpus()
  const hiddenBooks = new Set(options.hiddenBooks || [])
  const state = {
    mode: options.mode ?? 'normal', // 'normal' | 'malicious' | 'timeout'
    timeoutMs: options.timeoutMs ?? 36000,
    requestCount: 0,
    requests: []
  }

  function isAuthenticated(req) {
    const auth = req.headers.authorization || ''
    return auth === `Bearer ${validToken}`
  }

  function isBookVisible(book, authed) {
    if (hiddenBooks.has(book.id)) return false
    if (book.visibility === 'group' && !authed) return false
    return true
  }

  function summarizeBook(book) {
    return {
      id: book.id,
      title: book.title,
      edition: book.edition,
      author: book.author,
      visibility: book.visibility,
      group: book.group,
      volumes: book.volumes.map(v => ({
        id: v.id,
        title: v.title,
        contentVersion: v.contentVersion,
        codePointLength: v.codePointLength
      }))
    }
  }

  const pendingTimers = new Set()

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = url.pathname
    const authed = isAuthenticated(req)

    // Mock control plane (never under /open/v1/, unreachable from sandboxed apps).
    if (pathname.startsWith('/__mock/')) {
      if (pathname === '/__mock/state' && req.method === 'GET') {
        return sendJson(res, 200, {
          mode: state.mode,
          timeoutMs: state.timeoutMs,
          hiddenBooks: [...hiddenBooks],
          requestCount: state.requestCount,
          recentRequests: state.requests.slice(-20)
        })
      }
      if (pathname === '/__mock/reset' && req.method === 'POST') {
        hiddenBooks.clear()
        state.mode = 'normal'
        state.timeoutMs = options.timeoutMs ?? 36000
        state.requestCount = 0
        state.requests.length = 0
        return sendJson(res, 200, { ok: true })
      }
      if (pathname === '/__mock/visibility' && req.method === 'POST') {
        try {
          const body = JSON.parse(await readBody(req) || '{}')
          if (!body.bookId || !books.some(b => b.id === body.bookId)) {
            return sendJson(res, 404, { error: 'unknown_book' })
          }
          if (body.visible === false) hiddenBooks.add(body.bookId)
          else hiddenBooks.delete(body.bookId)
          return sendJson(res, 200, { ok: true, bookId: body.bookId, visible: !hiddenBooks.has(body.bookId) })
        } catch {
          return sendJson(res, 400, { error: 'bad_json' })
        }
      }
      if (pathname === '/__mock/mode' && req.method === 'POST') {
        try {
          const body = JSON.parse(await readBody(req) || '{}')
          if (!['normal', 'malicious', 'timeout'].includes(body.mode)) {
            return sendJson(res, 400, { error: 'invalid_mode' })
          }
          state.mode = body.mode
          if (Number.isInteger(body.timeoutMs) && body.timeoutMs >= 50) {
            state.timeoutMs = body.timeoutMs
          }
          return sendJson(res, 200, { ok: true, mode: state.mode, timeoutMs: state.timeoutMs })
        } catch {
          return sendJson(res, 400, { error: 'bad_json' })
        }
      }
      return sendJson(res, 404, { error: 'unknown_mock_route' })
    }

    // Record /open/v1/* traffic
    state.requestCount++
    state.requests.push({
      method: req.method,
      pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      authenticated: authed,
      hasCookie: Boolean(req.headers.cookie)
    })
    if (state.requests.length > 100) state.requests.shift()

    if (pathname === '/open/v1/timeout' || state.mode === 'timeout') {
      const delay = Number(url.searchParams.get('ms')) || state.timeoutMs
      const timer = setTimeout(() => {
        pendingTimers.delete(timer)
        if (!res.writableEnded) {
          sendJson(res, 200, { delayed: true, delayMs: delay })
        }
      }, delay)
      pendingTimers.add(timer)
      req.on('close', () => {
        clearTimeout(timer)
        pendingTimers.delete(timer)
      })
      return
    }

    if (pathname === '/open/v1/echo') {
      let body = ''
      try { body = await readBody(req) } catch { return sendJson(res, 413, { error: 'too_large' }) }
      return sendJson(res, 200, {
        ok: true,
        method: req.method,
        pathname,
        query: Object.fromEntries(url.searchParams.entries()),
        authenticated: authed,
        receivedCookie: req.headers.cookie || null,
        receivedHeaders: Object.keys(req.headers).sort(),
        body
      })
    }

    if (pathname === '/open/v1/style' && req.method === 'GET') {
      return sendJson(res, 200, { version: 'mock-style-1', css: SYNTHETIC_STYLE_CSS })
    }

    if (pathname === '/open/v1/me' && req.method === 'GET') {
      if (!authed) return sendJson(res, 401, { error: 'unauthorized' })
      return sendJson(res, 200, {
        authenticated: true,
        user: { id: 'mock-reader-1', name: '研习读者（本机样例）' },
        groups: ['yanxi']
      })
    }

    if (pathname === '/open/v1/books' && req.method === 'GET') {
      const visible = books.filter(b => isBookVisible(b, authed)).map(summarizeBook)
      return sendJson(res, 200, { books: visible })
    }

    if (pathname === '/open/v1/find' && req.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim()
      const bookFilter = (url.searchParams.get('book') || '').trim()
      if (!q) return sendJson(res, 400, { error: 'missing_query' })
      const hits = []
      const qLen = codePointLength(q)
      for (const book of books) {
        if (!isBookVisible(book, authed)) continue
        if (bookFilter && book.id !== bookFilter) continue
        for (const vol of book.volumes) {
          const text = vol.plainText
          let fromUtf16 = 0
          while (hits.length < 50) {
            const idx = text.indexOf(q, fromUtf16)
            if (idx < 0) break
            const startCp = codePointLength(text.slice(0, idx))
            const endCp = startCp + qLen
            const snippetStart = Math.max(0, startCp - 12)
            const snippetEnd = Math.min(vol.codePointLength, endCp + 16)
            hits.push({
              bookId: book.id,
              bookTitle: book.title,
              edition: book.edition,
              volumeId: vol.id,
              volumeTitle: vol.title,
              contentVersion: vol.contentVersion,
              start: startCp,
              end: endCp,
              snippet: sliceCodePoints(text, snippetStart, snippetEnd).replaceAll('\n', ' '),
              pointer: `longe://dengxia/${book.id}/${vol.id}:${startCp}-${endCp}`
            })
            fromUtf16 = idx + q.length
          }
        }
      }
      return sendJson(res, 200, { query: q, hits })
    }

    // /open/v1/books/{book}...
    const segs = pathname.split('/').filter(Boolean)
    if (segs[0] === 'open' && segs[1] === 'v1' && segs[2] === 'books' && segs.length >= 4 && req.method === 'GET') {
      const book = books.find(b => b.id === segs[3])
      if (!book || !isBookVisible(book, authed)) {
        return sendJson(res, 404, { error: 'not_found' })
      }
      if (segs.length === 4) {
        return sendJson(res, 200, summarizeBook(book))
      }
      if (segs.length === 5 && segs[4] === 'guide') {
        return sendJson(res, 200, { bookId: book.id, title: book.title, guide: book.guide })
      }
      const vol = book.volumes.find(v => v.id === segs[4])
      if (!vol) return sendJson(res, 404, { error: 'volume_not_found' })
      if (segs.length === 5) {
        const html = state.mode === 'malicious'
          ? vol.html + '\n' + MALICIOUS_FRAGMENT_PAYLOAD
          : vol.html
        return sendJson(res, 200, {
          bookId: book.id,
          bookTitle: book.title,
          edition: book.edition,
          volumeId: vol.id,
          volumeTitle: vol.title,
          contentVersion: vol.contentVersion,
          codePointLength: vol.codePointLength,
          html
        })
      }
      if (segs.length === 6 && segs[5] === 'text') {
        const partsParam = url.searchParams.get('parts')
        const ranges = parsePartsParam(partsParam)
        if (!ranges) return sendJson(res, 400, { error: 'invalid_parts' })
        const parts = ranges.map(({ start, end }) => ({
          start,
          end,
          text: sliceCodePoints(vol.plainText, start, end),
          pointer: `longe://dengxia/${book.id}/${vol.id}:${start}-${end}`
        }))
        return sendJson(res, 200, {
          bookId: book.id,
          bookTitle: book.title,
          volumeId: vol.id,
          volumeTitle: vol.title,
          contentVersion: vol.contentVersion,
          parts
        })
      }
    }

    return sendJson(res, 404, { error: 'not_found', pathname })
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address()
      const boundPort = typeof addr === 'object' && addr ? addr.port : port
      const origin = `http://127.0.0.1:${boundPort}`
      resolve({
        port: boundPort,
        origin,
        validToken,
        setBookVisibility(bookId, visible) {
          if (visible) hiddenBooks.delete(bookId)
          else hiddenBooks.add(bookId)
        },
        setMode(mode, timeoutMs) {
          state.mode = mode
          if (Number.isInteger(timeoutMs) && timeoutMs >= 50) state.timeoutMs = timeoutMs
        },
        reset() {
          hiddenBooks.clear()
          state.mode = 'normal'
          state.timeoutMs = options.timeoutMs ?? 36000
          state.requestCount = 0
          state.requests.length = 0
        },
        getState() {
          return {
            mode: state.mode,
            timeoutMs: state.timeoutMs,
            hiddenBooks: [...hiddenBooks],
            requestCount: state.requestCount,
            requests: [...state.requests]
          }
        },
        close() {
          for (const t of pendingTimers) clearTimeout(t)
          pendingTimers.clear()
          return new Promise(done => server.close(() => done()))
        }
      })
    })
  })
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const port = Number(process.argv[2] || 17420)
  const srv = await startMockDengxiaServer({ port })
  process.stdout.write(JSON.stringify({ ready: true, origin: srv.origin, port: srv.port }) + '\n')
  const shutdown = async () => {
    await srv.close()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}
