// M15-5 (#332), Shiye R-1, R-2, R-9. Bundled Shiye Notes page backed by Longe.Shiye.Worker.
// Every page <-> worker round-trip stays within 64 KiB UTF-8 JSON; long notes stream in chunks.
// Opening a book or editing unsaved text never exposes anything or grants access to Agent.
const CHUNK_BUDGET = 36 * 1024

const el = id => document.getElementById(id)
const statusEl = el('status')
const saveBtn = el('saveBtn')
const openMigrateBtn = el('openMigrateBtn')
const migrateBanner = el('migrateBanner')
const migrateNowBtn = el('migrateNowBtn')
const dismissMigrateBtn = el('dismissMigrateBtn')
const bookListEl = el('bookList')
const noteListEl = el('noteList')
const newBookBtn = el('newBookBtn')
const newBookForm = el('newBookForm')
const newBookName = el('newBookName')
const confirmNewBook = el('confirmNewBook')
const newNoteBtn = el('newNoteBtn')
const bookBar = el('bookBar')
const bookNameInput = el('bookNameInput')
const bookIdTag = el('bookIdTag')
const bookSourceTag = el('bookSourceTag')
const rebindSourceBtn = el('rebindSourceBtn')
const rebindSourceForm = el('rebindSourceForm')
const rebindSourceInput = el('rebindSourceInput')
const confirmRebindBtn = el('confirmRebindBtn')
const cancelRebindBtn = el('cancelRebindBtn')
const deleteNoteBtn = el('deleteNoteBtn')
const emptyEditor = el('emptyEditor')
const emptyMessage = el('emptyMessage')
const editorBody = el('editorBody')
const noteIdTag = el('noteIdTag')
const noteChars = el('noteChars')
const noteUpdated = el('noteUpdated')
const noteTitle = el('noteTitle')
const noteBody = el('noteBody')

let revision = 0
let books = []
let notes = []
let selectedBookId = null
let selectedNoteId = null
let activeNote = null // { id, title, body, updatedAt, isNew }
let bookNameDirty = false
let noteDirty = false
let busy = false
let migrationDismissed = false
let legacyAvailable = false
let loadSeq = 0

const refusals = {
  stale: '笔记刚在别处存过，请再试一次。',
  corrupted: '私有目录索引或笔记本文件损坏，未覆盖原文件。请先到应用管理导出数据。',
  not_found: '找不到目标笔记本或笔记。',
  bad_id: '编号格式无效。',
  bad_source_key: '来源书目键格式应为 <提供方应用身份>/<容器编号>。',
  duplicate_source_key: '另一本笔记本已关联该来源书目键，请先解除原关联。',
  bad_chunk: '分段保存校验失败，请重试。',
  incomplete: '正文未传完整，已取消保存。',
  busy: '正在进行的保存过多，请稍后再试。'
}
const hostErrors = {
  PROVIDER_STOPPED: '拾页后台程序暂不可用，请到应用管理检查或重试。',
  STORAGE_PAUSED: '本机存储已暂停写入，未保存。请先清理空间并重新检查。',
  PROVIDER_FAILED: '后台程序未完成答复，请重试。',
  OFFLINE: '与宿主的连接已断开。'
}
const explain = err => err?.refused ? (refusals[err.message] || '操作未完成。') : (hostErrors[err?.message] || '操作失败，请重试。')

function setStatus(text, tone = '') {
  statusEl.textContent = text
  statusEl.className = 'status' + (tone ? ' ' + tone : '')
}

async function ask(operation, input = {}) {
  const answer = await window.Longe.worker(operation, input)
  if (answer?.refused) throw Object.assign(new Error(answer.refused), { refused: true, detail: answer.detail })
  return answer
}

// Slice text into surrogate-safe chunks whose JSON-escaped UTF-8 byte length stays <= CHUNK_BUDGET.
function sliceChunk(text, from) {
  let at = from
  let room = CHUNK_BUDGET
  for (; at < text.length; at++) {
    const code = text.charCodeAt(at)
    const need = code === 34 || code === 92 || code === 10 || code === 13 || code === 9 || code === 8 || code === 12
      ? 2 : code < 32 ? 6 : code < 0x80 ? 1 : code < 0x800 ? 2 : 3
    room -= need
    if (room < 0) break
  }
  if (at < text.length) {
    const code = text.charCodeAt(at)
    if (code >= 0xdc00 && code <= 0xdfff) at--
  }
  if (at === from && from < text.length) {
    const code = text.charCodeAt(from)
    at = code >= 0xd800 && code <= 0xdbff && from + 1 < text.length ? from + 2 : from + 1
  }
  return { chunk: text.slice(from, at), next: at < text.length ? at : null }
}

// The revision belongs to the whole library: a save in another window or by Longe moves it without touching what
// is open here. Naming, adding and removing stay right after such a move, so they ask once more.
async function change(operation, input) {
  try { return await ask(operation, { ...input, revision }) }
  catch (err) {
    if (!err.refused || err.message !== 'stale') throw err
    revision = (await ask('state', { from: 0 })).revision
    return ask(operation, { ...input, revision })
  }
}

function shortId(id) {
  return id && id.length > 8 ? id.slice(-6) : (id || '')
}

const currentBook = () => books.find(b => b.id === selectedBookId) || null
const hasDirty = () => bookNameDirty || noteDirty

function updateMigrationChrome() {
  openMigrateBtn.hidden = !legacyAvailable
  migrateBanner.hidden = !(legacyAvailable && !migrationDismissed)
}

function renderBooks() {
  const nameCounts = new Map()
  for (const b of books) nameCounts.set(b.name, (nameCounts.get(b.name) || 0) + 1)
  bookListEl.textContent = ''
  if (!books.length) {
    const empty = document.createElement('div')
    empty.className = 'emptyPane'
    empty.textContent = '还没有笔记本。'
    bookListEl.append(empty)
    return
  }
  for (const b of books) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.role = 'option'
    btn.className = 'rowItem' + (b.id === selectedBookId ? ' selected' : '')
    btn.setAttribute('aria-selected', b.id === selectedBookId ? 'true' : 'false')
    btn.dataset.bookId = b.id
    const top = document.createElement('div')
    top.className = 'rowTop'
    const title = document.createElement('span')
    title.className = 'rowTitle'
    title.textContent = b.name
    const count = document.createElement('span')
    count.className = 'rowCount'
    count.textContent = String(b.noteCount ?? 0)
    top.append(title, count)
    btn.append(top)
    const sub = document.createElement('span')
    sub.className = 'rowSub'
    const sourceBadge = b.sourceKey ? ' · 已关联来源' : (b.isUncategorized ? ' · 未归类' : '')
    sub.textContent = (nameCounts.get(b.name) > 1 ? '同名 #' : '#') + shortId(b.id) + sourceBadge
    btn.append(sub)
    btn.onclick = () => goToBook(b.id)
    bookListEl.append(btn)
  }
}

function renderNotes() {
  const book = currentBook()
  newNoteBtn.disabled = !book || busy
  noteListEl.textContent = ''
  if (!book) {
    const empty = document.createElement('div')
    empty.className = 'emptyPane'
    empty.textContent = '先选一本笔记本。'
    noteListEl.append(empty)
    return
  }
  const displayNotes = [...notes]
  if (activeNote?.isNew && !displayNotes.some(n => n.id === activeNote.id)) {
    displayNotes.push({ id: activeNote.id, title: activeNote.title || '新笔记', updatedAt: '' })
  }
  if (!displayNotes.length) {
    const empty = document.createElement('div')
    empty.className = 'emptyPane'
    empty.textContent = '这本里还没有笔记。'
    noteListEl.append(empty)
    return
  }
  for (const n of displayNotes) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.role = 'option'
    btn.className = 'rowItem' + (n.id === selectedNoteId ? ' selected' : '')
    btn.setAttribute('aria-selected', n.id === selectedNoteId ? 'true' : 'false')
    btn.dataset.noteId = n.id
    const top = document.createElement('div')
    top.className = 'rowTop'
    const title = document.createElement('span')
    title.className = 'rowTitle'
    title.textContent = (n.id === activeNote?.id ? activeNote.title : n.title) || '无标题'
    top.append(title)
    const sub = document.createElement('span')
    sub.className = 'rowSub'
    sub.textContent = n.id === activeNote?.id && activeNote.isNew ? '未保存草稿' : '#' + shortId(n.id)
    btn.append(top, sub)
    btn.onclick = () => goToNote(n.id)
    noteListEl.append(btn)
  }
}

function renderEditor() {
  const book = currentBook()
  bookBar.hidden = !book
  if (book) {
    if (document.activeElement !== bookNameInput && !bookNameDirty) bookNameInput.value = book.name
    bookIdTag.textContent = book.id
    if (book.sourceKey) {
      bookSourceTag.hidden = false
      bookSourceTag.textContent = '来源 ' + book.sourceKey
      bookSourceTag.title = '来源书目键：' + book.sourceKey + '（改名不影响自动归类）'
    } else {
      bookSourceTag.hidden = true
      bookSourceTag.textContent = ''
    }
    rebindSourceBtn.disabled = busy
    deleteNoteBtn.disabled = !activeNote || busy
  } else {
    rebindSourceForm.hidden = true
  }
  if (!book || !activeNote) {
    editorBody.hidden = true
    emptyEditor.hidden = false
    emptyMessage.textContent = book ? '点击「新建」在这本笔记本中写入笔记。' : '新建或选择一本笔记本开始写作。'
    return
  }
  emptyEditor.hidden = true
  editorBody.hidden = false
  noteIdTag.textContent = activeNote.isNew ? '保存后分配编号' : activeNote.id
  noteChars.textContent = `${activeNote.body.length.toLocaleString('zh-CN')} 字`
  noteUpdated.textContent = activeNote.updatedAt
    ? new Date(activeNote.updatedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    : ''
  if (document.activeElement !== noteTitle) noteTitle.value = activeNote.title
  if (document.activeElement !== noteBody) noteBody.value = activeNote.body
}

function render() {
  updateMigrationChrome()
  renderBooks()
  renderNotes()
  renderEditor()
  saveBtn.disabled = busy || !hasDirty()
}

async function fetchBooks() {
  for (let round = 0; round < 5; round++) {
    let part = await ask('state', { from: 0 })
    const rev = part.revision
    const list = [...(part.books || [])]
    migrationDismissed = !!part.migrationDismissed
    while (part.next != null) {
      part = await ask('state', { from: part.next })
      if (part.revision !== rev) break
      list.push(...(part.books || []))
    }
    if (part.revision === rev || round === 4) {
      revision = part.revision
      books = list
      return
    }
  }
}

async function fetchBookNotes(bookId) {
  for (let round = 0; round < 5; round++) {
    let part = await ask('book', { bookId, from: 0 })
    const rev = part.revision
    const list = [...(part.notes || [])]
    while (part.next != null) {
      part = await ask('book', { bookId, from: part.next })
      if (part.revision !== rev) break
      list.push(...(part.notes || []))
    }
    if (part.revision === rev || round === 4) {
      revision = part.revision
      notes = list
      return
    }
  }
}

async function fetchNoteBody(bookId, noteId) {
  let body = ''
  let from = 0
  let meta = null
  while (from != null) {
    const part = await ask('note', { bookId, noteId, from })
    revision = part.revision
    meta = part.note
    body += part.text || ''
    from = part.next
  }
  return { id: meta.id, title: meta.title || '', body, updatedAt: meta.updatedAt || '', digest: meta.digest, isNew: false }
}

// Unsaved text never goes away by itself. Going to another note saves first, and a failed save stays here.
async function settled() {
  if (busy) return false
  if (hasDirty()) await saveAll()
  return !busy && !hasDirty()
}

async function goToBook(bookId) {
  if (bookId !== selectedBookId && await settled()) await selectBook(bookId)
}

async function goToNote(noteId) {
  if (noteId !== selectedNoteId && await settled()) await selectNote(noteId)
}

// Something was saved elsewhere. Lists follow it; what is being written here stays.
async function refreshOutside(bookId = selectedBookId, noteId = selectedNoteId) {
  if (!busy && !hasDirty()) return reloadAll(bookId, noteId)
  const open = selectedBookId
  try {
    await fetchBooks()
    if (open && open === selectedBookId && books.some(b => b.id === open)) await fetchBookNotes(open)
    render()
  } catch { /* The lists stay as they were; saving explains itself. */ }
}

async function openPointer(reference) {
  if (busy || hasDirty()) return setStatus('当前有未保存内容，请先保存，再点一次指针', 'error')
  await reloadAll(reference.id, reference.itemId)
  const known = selectedBookId === reference.id && (!reference.itemId || notes.some(n => n.id === reference.itemId))
  if (!known) return setStatus('找不到这条笔记，它可能已被删除', 'error')
  // #336. A range counts Unicode code points; the text field counts UTF-16 units.
  if (!reference.span || activeNote?.id !== reference.itemId) return
  const units = (text, points) => {
    let at = 0
    for (let n = 0; n < points && at < text.length; n++) at += text.codePointAt(at) > 0xffff ? 2 : 1
    return at
  }
  const text = noteBody.value
  noteBody.focus()
  noteBody.setSelectionRange(units(text, reference.span.start), units(text, reference.span.end))
}

async function selectBook(bookId, preferNoteId = null) {
  const seq = ++loadSeq
  selectedBookId = bookId
  selectedNoteId = null
  activeNote = null
  bookNameDirty = false
  noteDirty = false
  rebindSourceForm.hidden = true
  notes = []
  render()
  if (!bookId) return
  try {
    await fetchBookNotes(bookId)
    if (seq !== loadSeq || window.Longe.signal.aborted) return
    const targetNote = (preferNoteId && notes.some(n => n.id === preferNoteId)) ? preferNoteId : (notes[0]?.id || null)
    if (targetNote) {
      await selectNote(targetNote, seq)
    } else {
      render()
    }
  } catch (err) {
    if (seq === loadSeq) setStatus(explain(err), 'error')
  }
}

async function selectNote(noteId, parentSeq = null) {
  if (!selectedBookId || !noteId) return
  if (activeNote?.isNew && activeNote.id === noteId) {
    selectedNoteId = noteId
    render()
    return
  }
  const seq = parentSeq ?? ++loadSeq
  selectedNoteId = noteId
  noteDirty = false
  setStatus('正在读取笔记…')
  render()
  try {
    const loaded = await fetchNoteBody(selectedBookId, noteId)
    if (seq !== loadSeq || window.Longe.signal.aborted) return
    if (hasDirty() && activeNote) { selectedNoteId = activeNote.id; render(); return }
    activeNote = loaded
    setStatus('已保存', 'ok')
    render()
  } catch (err) {
    if (seq === loadSeq) setStatus(explain(err), 'error')
  }
}

async function reloadAll(keepBookId = null, keepNoteId = null) {
  const seq = ++loadSeq
  setStatus('正在加载…')
  try {
    await fetchBooks()
    if (seq !== loadSeq || window.Longe.signal.aborted) return
    const nextBook = (keepBookId && books.some(b => b.id === keepBookId))
      ? keepBookId
      : (selectedBookId && books.some(b => b.id === selectedBookId) ? selectedBookId : (books[0]?.id || null))
    selectedBookId = nextBook
    bookNameDirty = false
    noteDirty = false
    activeNote = null
    notes = []
    if (nextBook) {
      await selectBook(nextBook, keepNoteId || selectedNoteId)
    } else {
      setStatus('已就绪')
      render()
    }
  } catch (err) {
    if (seq === loadSeq) {
      setStatus(explain(err), 'error')
      render()
    }
  }
}

// Sends one text in pieces. The note is looked at first: a revision that moved on for another reason is taken
// over, a note that changed under this edit is not written over.
async function sendNote(note, title, body) {
  for (let round = 0; ; round++) {
    if (!note.isNew) {
      let current = null
      try { current = await ask('note', { bookId: selectedBookId, noteId: note.id, from: 0 }) }
      catch (err) { if (!err.refused || err.message !== 'not_found') throw err }
      if (current?.note.digest !== note.digest) throw Object.assign(new Error('changed'), { refused: true })
      revision = current.revision
    }
    try {
      let offset = 0, uploadId = null
      while (true) {
        const { chunk, next } = sliceChunk(body, offset)
        const isLast = next == null
        const payload = { bookId: selectedBookId, chunk, offset, total: body.length, commit: isLast, revision }
        if (!note.isNew) payload.noteId = note.id
        if (uploadId) payload.uploadId = uploadId
        if (isLast) payload.title = title
        const res = await ask('saveNote', payload)
        revision = res.revision
        if (isLast) return res.note
        uploadId = res.uploadId
        offset = next
      }
    } catch (err) {
      if (!err.refused || err.message !== 'stale' || round === 2) throw err
      revision = (await ask('state', { from: 0 })).revision
    }
  }
}

async function saveAll() {
  if (busy || !selectedBookId || !hasDirty()) return
  busy = true
  saveBtn.disabled = true
  setStatus('保存中…')
  try {
    if (bookNameDirty) {
      const typed = bookNameInput.value
      const renamed = await change('renameBook', { bookId: selectedBookId, name: typed.trim().slice(0, 48) || '未命名笔记本' })
      revision = renamed.revision
      const bk = currentBook()
      if (bk) bk.name = renamed.book.name
      bookNameDirty = bookNameInput.value !== typed
    }
    if (noteDirty && activeNote) {
      const { title: typedTitle, body } = activeNote
      const saved = await sendNote(activeNote, typedTitle.slice(0, 120) || '无标题', body)
      // What was typed while it was being saved is still unsaved.
      const typedOn = activeNote.title !== typedTitle || activeNote.body !== body
      activeNote = { id: saved.id, title: typedOn ? activeNote.title : saved.title, body: activeNote.body,
        updatedAt: saved.updatedAt, digest: saved.digest, isNew: false }
      selectedNoteId = saved.id
      noteDirty = typedOn
      await fetchBooks()
      await fetchBookNotes(selectedBookId)
    }
    if (hasDirty()) setStatus('有修改未保存', 'dirty')
    else setStatus('已保存', 'ok')
  } catch (err) {
    if (err?.refused && err.message === 'changed') {
      // Both stay: the saved one as it is, and this one as a new note.
      activeNote = { ...activeNote, id: 'draft_' + Date.now(), updatedAt: '', digest: undefined, isNew: true }
      selectedNoteId = activeNote.id
      setStatus('这条笔记已在别处改过。再按保存，会把你写的另存为一条，两份都留。', 'error')
      await fetchBookNotes(selectedBookId).catch(() => {})
    } else {
      setStatus(explain(err), 'error')
    }
  } finally {
    busy = false
    render()
  }
}

newBookBtn.onclick = () => {
  newBookForm.hidden = !newBookForm.hidden
  if (!newBookForm.hidden) {
    newBookName.value = ''
    newBookName.focus()
  }
}

async function createBook() {
  if (!await settled()) return
  const name = newBookName.value.trim().slice(0, 48) || '未命名笔记本'
  busy = true
  setStatus('正在新建笔记本…')
  render()
  try {
    const res = await change('createBook', { name })
    revision = res.revision
    newBookForm.hidden = true
    await fetchBooks()
    busy = false
    await selectBook(res.book.id)
    setStatus('已保存', 'ok')
  } catch (err) {
    busy = false
    setStatus(explain(err), 'error')
    render()
  }
}
confirmNewBook.onclick = createBook
newBookName.onkeydown = e => {
  if (e.key === 'Enter') { e.preventDefault(); createBook() }
  else if (e.key === 'Escape') newBookForm.hidden = true
}

newNoteBtn.onclick = async () => {
  if (!currentBook() || !await settled()) return
  const draftId = 'draft_' + Date.now()
  activeNote = { id: draftId, title: '新笔记', body: '', updatedAt: '', isNew: true }
  selectedNoteId = draftId
  noteDirty = true
  setStatus('有修改未保存', 'dirty')
  render()
  noteTitle.focus()
  noteTitle.select()
}

deleteNoteBtn.onclick = async () => {
  const book = currentBook()
  if (!book || !activeNote || busy) return
  if (activeNote.isNew) {
    activeNote = null
    selectedNoteId = notes[0]?.id || null
    noteDirty = false
    if (selectedNoteId) await selectNote(selectedNoteId)
    else { setStatus('已取消草稿'); render() }
    return
  }
  busy = true
  setStatus('正在删除…')
  render()
  try {
    const res = await change('deleteNote', { bookId: book.id, noteId: activeNote.id })
    revision = res.revision
    activeNote = null
    selectedNoteId = null
    noteDirty = false
    await fetchBooks()
    busy = false
    await selectBook(book.id)
    setStatus('已删除', 'ok')
  } catch (err) {
    busy = false
    setStatus(explain(err), 'error')
    render()
  }
}

bookNameInput.oninput = () => {
  const book = currentBook()
  if (!book) return
  bookNameDirty = true
  setStatus('有修改未保存', 'dirty')
  saveBtn.disabled = busy
}

noteTitle.oninput = () => {
  if (!activeNote) return
  activeNote.title = noteTitle.value.slice(0, 120)
  noteDirty = true
  setStatus('有修改未保存', 'dirty')
  renderNotes()
  saveBtn.disabled = busy
}

noteBody.oninput = () => {
  if (!activeNote) return
  activeNote.body = noteBody.value
  noteDirty = true
  noteChars.textContent = `${activeNote.body.length.toLocaleString('zh-CN')} 字`
  setStatus('有修改未保存', 'dirty')
  saveBtn.disabled = busy
}

rebindSourceBtn.onclick = () => {
  const book = currentBook()
  if (!book || busy) return
  rebindSourceForm.hidden = !rebindSourceForm.hidden
  if (!rebindSourceForm.hidden) {
    rebindSourceInput.value = book.sourceKey || ''
    rebindSourceInput.focus()
    rebindSourceInput.select()
  }
}

cancelRebindBtn.onclick = () => {
  rebindSourceForm.hidden = true
}

async function confirmRebindSource() {
  const book = currentBook()
  if (!book || busy) return
  const nextSourceKey = rebindSourceInput.value.trim()
  busy = true
  setStatus('正在关联来源…')
  render()
  try {
    const res = await change('rebindSource', { bookId: book.id, sourceKey: nextSourceKey })
    revision = res.revision
    rebindSourceForm.hidden = true
    await fetchBooks()
    busy = false
    setStatus(nextSourceKey ? '已关联新来源' : '已解除来源关联', 'ok')
    render()
  } catch (err) {
    busy = false
    setStatus(explain(err), 'error')
    render()
  }
}

confirmRebindBtn.onclick = confirmRebindSource
rebindSourceInput.onkeydown = e => {
  if (e.key === 'Enter') { e.preventDefault(); confirmRebindSource() }
  else if (e.key === 'Escape') rebindSourceForm.hidden = true
}

saveBtn.onclick = saveAll

document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    if (!saveBtn.disabled) saveBtn.click()
  }
})

migrateNowBtn.onclick = () => {
  if (window.Longe.openShiyeMigration) window.Longe.openShiyeMigration()
}
openMigrateBtn.onclick = () => {
  if (window.Longe.openShiyeMigration) window.Longe.openShiyeMigration()
}
dismissMigrateBtn.onclick = async () => {
  migrationDismissed = true
  updateMigrationChrome()
  try {
    const res = await ask('dismissMigration', { dismissed: true })
    revision = res.revision
  } catch { /* Non-fatal; keep hidden in current session */ }
}

window.addEventListener('longe:workspace', ({ detail }) => {
  if (detail?.preferences?.theme) document.documentElement.dataset.theme = detail.preferences.theme
  if (detail?.legacyMigration) {
    if (typeof detail.legacyMigration.available === 'boolean') {
      legacyAvailable = detail.legacyMigration.available
      updateMigrationChrome()
    }
    if (detail.legacyMigration.migrated) {
      refreshOutside()
    }
  }
  if (detail?.noteCaptured) {
    const ptr = typeof detail.noteCaptured.pointer === 'string' ? detail.noteCaptured.pointer : ''
    const match = ptr.match(/^longe:\/\/note\/([^/]+)\/([^/]+)$/)
    refreshOutside(match ? match[1] : selectedBookId, match ? match[2] : selectedNoteId)
  }
  // R-8, #334. The Host already parsed the pointer. Unsaved writing stays where it is.
  if (detail?.reference?.kind === 'note') openPointer(detail.reference)
})

window.Longe.signal.addEventListener('abort', () => {
  for (const elNode of document.querySelectorAll('button, input, textarea')) elNode.disabled = true
  setStatus('应用已停止或版本已变化', 'error')
})

async function syncExternalChanges() {
  if (busy || hasDirty() || window.Longe.checking || window.Longe.signal.aborted) return
  try {
    const part = await ask('state', { from: 0 })
    if (part.revision !== revision && !busy && !hasDirty() && !window.Longe.signal.aborted) {
      await reloadAll(selectedBookId, selectedNoteId)
    }
  } catch { /* Ignore background refresh errors */ }
}
window.addEventListener('focus', () => { void syncExternalChanges() })
document.addEventListener('visibilitychange', () => { if (!document.hidden) void syncExternalChanges() })
if (typeof IntersectionObserver === 'function') {
  new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) void syncExternalChanges()
  }).observe(document.documentElement)
}

window.Longe.ready()
// R-38: a copy on trial has no worker to ask; worker trial runs separately on the Host.
if (!window.Longe.checking) reloadAll()
