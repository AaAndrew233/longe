import assert from 'node:assert/strict'
import test from 'node:test'
import { startMockDengxiaServer } from './applications/dengxia-mock/server.mjs'

// M15 #334 (S-82, S-83, A-145). Unit verification for local fake Dengxia HTTP server.
test('dengxia-mock serves 3 synthetic books (2 same-title, 1 group-only), excerpts, search, dynamic hiding, echo, malicious mode and timeout', async () => {
  const srv = await startMockDengxiaServer({ timeoutMs: 120 })
  try {
    const getJson = async (path, headers = {}) => {
      const res = await fetch(srv.origin + path, { headers })
      return { status: res.status, data: await res.json() }
    }

    // Guest sees 2 public books with identical title "山林考略" and distinct IDs; group-only book is hidden.
    const guestBooks = await getJson('/open/v1/books')
    assert.equal(guestBooks.status, 200)
    assert.deepEqual(guestBooks.data.books.map(b => b.id), ['shanlin-jia', 'shanlin-yi'])
    assert.equal(guestBooks.data.books[0].title, '山林考略')
    assert.equal(guestBooks.data.books[1].title, '山林考略')
    assert.equal(guestBooks.data.books[0].volumes.length, 2)

    // Guest cannot read or search group-only book.
    const hiddenRead = await getJson('/open/v1/books/qunzu-miben/v1')
    assert.equal(hiddenRead.status, 404)
    const guestSearchSecret = await getJson('/open/v1/find?q=QUNZU-SECRET-ALPHA-8821')
    assert.equal(guestSearchSecret.status, 200)
    assert.equal(guestSearchSecret.data.hits.length, 0)

    // Authenticated member sees all 3 books and can read + search group-only book.
    const authHeader = { Authorization: `Bearer ${srv.validToken}` }
    const memberBooks = await getJson('/open/v1/books', authHeader)
    assert.equal(memberBooks.status, 200)
    assert.deepEqual(memberBooks.data.books.map(b => b.id), ['shanlin-jia', 'shanlin-yi', 'qunzu-miben'])
    const memberRead = await getJson('/open/v1/books/qunzu-miben/v1', authHeader)
    assert.equal(memberRead.status, 200)
    assert.ok(memberRead.data.html.includes('QUNZU-SECRET-ALPHA-8821'))
    const memberSearch = await getJson('/open/v1/find?q=QUNZU-SECRET-ALPHA-8821', authHeader)
    assert.equal(memberSearch.data.hits.length, 1)
    assert.equal(memberSearch.data.hits[0].bookId, 'qunzu-miben')
    assert.ok(memberSearch.data.hits[0].pointer.startsWith('longe://dengxia/qunzu-miben/v1:'))

    // Code-point text excerpt aligns with search coordinates and preserves 4-byte surrogate code points.
    const findSurrogate = await getJson('/open/v1/find?q=𠀀字')
    assert.equal(findSurrogate.data.hits.length, 1)
    const hit = findSurrogate.data.hits[0]
    const excerpt = await getJson(`/open/v1/books/${hit.bookId}/${hit.volumeId}/text?parts=${hit.start}-${hit.end}`)
    assert.equal(excerpt.status, 200)
    assert.equal(excerpt.data.parts[0].text, '𠀀字')
    assert.equal(excerpt.data.parts[0].pointer, hit.pointer)

    // Invalid ranges rejected with 400.
    const badRange = await getJson('/open/v1/books/shanlin-jia/v1/text?parts=10-5')
    assert.equal(badRange.status, 400)

    // Dynamic visibility toggle hides shanlin-jia from list, read, text, and search.
    const hideRes = await fetch(srv.origin + '/__mock/visibility', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookId: 'shanlin-jia', visible: false })
    })
    assert.equal(hideRes.status, 200)
    assert.equal((await getJson('/open/v1/books/shanlin-jia/v1')).status, 404)
    assert.equal((await getJson('/open/v1/find?q=SHANLIN-JIA-V1')).data.hits.length, 0)
    // Same-title shanlin-yi remains unaffected.
    assert.equal((await getJson('/open/v1/books/shanlin-yi/v1')).status, 200)
    assert.equal((await getJson('/open/v1/find?q=SHANLIN-YI-V1')).data.hits.length, 1)

    // Restore visibility & verify malicious mode injects script/event/style payloads.
    srv.setBookVisibility('shanlin-jia', true)
    srv.setMode('malicious')
    const malFrag = await getJson('/open/v1/books/shanlin-jia/v1')
    assert.equal(malFrag.status, 200)
    assert.ok(malFrag.data.html.includes('<script>'))
    assert.ok(malFrag.data.html.includes('onerror='))
    assert.ok(malFrag.data.html.includes('javascript:'))

    // Echo & timeout modes.
    srv.setMode('normal')
    const echo = await getJson('/open/v1/echo?tag=ok')
    assert.equal(echo.status, 200)
    assert.equal(echo.data.query.tag, 'ok')

    const t0 = Date.now()
    const slow = await getJson('/open/v1/timeout?ms=120')
    assert.equal(slow.status, 200)
    assert.equal(slow.data.delayed, true)
    assert.ok(Date.now() - t0 >= 100)
  } finally {
    await srv.close()
  }
})
