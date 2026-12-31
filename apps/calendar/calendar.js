// D-121, Calendar R-1..R-7. Bundled Longe Calendar app backed by Longe.Calendar.Worker.
// Strictly offline, zero external network requests, every worker round-trip <= 64 KiB UTF-8 JSON.
const Almanac = globalThis.LongeAlmanac
const Scenes = globalThis.LongeCalendarScenes
const CHUNK_BUDGET = 32 * 1024

const MOODS = [
  ['calm', '平静'],
  ['focused', '专注'],
  ['joy', '喜悦'],
  ['tired', '疲惫'],
  ['reflective', '沉思']
]
const RECUR_LABELS = {
  none: '单次', daily: '每天', weekly: '每周', monthly: '每月', yearly: '每年', lunar_yearly: '农历每年'
}
const CAT_LABELS = { preference: '偏好', context: '背景', lesson: '经验', status: '状态' }

const $ = id => document.getElementById(id)
const node = (tag, text, cls) => {
  const el = document.createElement(tag)
  if (text != null) el.textContent = text
  if (cls) el.className = cls
  return el
}

let revision = 0
let busy = false
let activeTab = 'calendar'
let selectedDate = Almanac.todayStr()
let viewYear = +selectedDate.slice(0, 4)
let viewMonth = +selectedDate.slice(5, 7)

let monthDaysMap = new Map()
let yearHeatmapMap = new Map()
let allReminders = []
let pendingReminders = []
let stats = { totalDaysWithLogs: 0, totalMoments: 0, totalMemoryLinks: 0, activeReminderCount: 0, pendingInboxCount: 0 }

let currentDay = null
let currentSameDay = []
let currentDayReminders = []
let currentFootprint = { date: '', sessions: [], memories: [] }
let savedSnapshot = { title: '', mood: '', tags: [], sensitivity: 'public', body: '' }
let draftTags = []
let draftMood = ''
let draftSensitivity = 'public'

function setStatus(text, kind = '') {
  const el = $('statusLine')
  el.textContent = text || ''
  el.className = 'statusLine' + (kind ? ' ' + kind : '')
}

function explainError(err) {
  const code = err?.message || String(err || '')
  const map = {
    STORAGE_PAUSED: '磁盘空间不足，当前仅可浏览，暂不能保存。',
    STALE: '内容已在别处更新，正在为你同步最新内容…',
    INBOX_FULL: '待收提醒已满 50 条，请先处理已有条目。',
    PROVIDER_STOPPED: '日历后台程序未就绪，请稍后重试。',
    DENIED: '当前操作未获授权。',
    BAD_INPUT: '输入格式有误，请检查后重试。'
  }
  return map[code] || err?.detail || '操作未完成，请稍后重试。'
}

async function ask(operation, input = {}) {
  const res = await window.Longe.worker(operation, input)
  if (res && res.refused) {
    const err = new Error(res.refused)
    err.detail = res.detail
    throw err
  }
  return res
}

function isDirty() {
  return $('dayTitleInput').value !== savedSnapshot.title ||
    $('journalBody').value !== savedSnapshot.body ||
    draftMood !== savedSnapshot.mood ||
    draftSensitivity !== savedSnapshot.sensitivity ||
    JSON.stringify(draftTags) !== JSON.stringify(savedSnapshot.tags)
}

function updateSaveBtn() {
  $('saveDayBtn').disabled = busy || !isDirty() || window.Longe.signal.aborted
  $('journalChars').textContent = `${$('journalBody').value.length} 字`
}

function renderBanner() {
  const info = Almanac.dayInfo(selectedDate)
  if (!info) return
  $('sceneDate').textContent = `${info.year} 年 ${info.month} 月 ${info.day} 日 · ${info.weekdayText}`
  const seal = $('sceneSeal')
  seal.textContent = info.scene.badge
  seal.className = 'sceneSeal' + (info.scene.isHoliday ? '' : ' termSeal')
  $('sceneLunar').textContent = info.lunar ? `${info.lunar.fullLabel}（${info.lunar.zodiac}年）` : ''
  $('sceneTerm').textContent = `${info.term.name} · ${info.term.pentadLabel} · ${info.term.pentadName}` +
    (info.statutory === 'off' ? ' · 法定节假日' : info.statutory === 'work' ? ' · 调休上班' : '')
  $('sceneNote').textContent = info.scene.note || ''
  const dark = document.documentElement.dataset.theme === 'dark'
  Scenes.paintScene($('sceneCanvas'), info.scene, dark)
}

function renderMonthGrid() {
  $('monthTitle').textContent = `${viewYear} 年 ${viewMonth} 月`
  const grid = $('daysGrid')
  grid.replaceChildren()
  const today = Almanac.todayStr()
  const cells = Almanac.monthGrid(viewYear, viewMonth)

  // Map reminders matching each visible cell date
  const remDates = new Set()
  for (const c of cells) {
    if (allReminders.some(r => r.status === 'active' && reminderMatchesCell(r, c))) remDates.add(c.date)
  }

  for (const c of cells) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'dayCell' +
      (c.inMonth ? '' : ' outside') +
      (c.date === today ? ' today' : '') +
      (c.date === selectedDate ? ' selected' : '')
    btn.dataset.date = c.date
    btn.setAttribute('aria-label', `${c.date} ${c.lunar ? c.lunar.monthText + c.lunar.dayText : ''} ${c.festival || ''}`.trim())
    if (c.date === selectedDate) btn.setAttribute('aria-current', 'date')

    if (c.statutory === 'off' || c.statutory === 'work') {
      btn.append(node('span', c.statutory === 'off' ? '休' : '班', 'statBadge ' + c.statutory))
    }
    btn.append(node('span', String(c.day), 'dayNum'))
    btn.append(node('span', c.cellLabel, 'daySub' + (c.cellLabelKind !== 'lunar' ? ' ' + c.cellLabelKind : '')))

    const meta = monthDaysMap.get(c.date)
    const hasLog = !!(meta && (meta.hasBody || meta.momentCount > 0))
    const hasMem = !!(meta && meta.memoryLinkCount > 0)
    const hasRem = remDates.has(c.date)
    if (hasLog || hasRem || hasMem) {
      const dots = node('span', null, 'dayDots')
      if (hasLog) dots.append(node('span', null, 'dot log'))
      if (hasRem) dots.append(node('span', null, 'dot rem'))
      if (hasMem) dots.append(node('span', null, 'dot mem'))
      btn.append(dots)
    }

    btn.onclick = () => selectDate(c.date)
    grid.append(btn)
  }

  $('statDays').textContent = String(stats.totalDaysWithLogs || 0)
  $('statMoments').textContent = String(stats.totalMoments || 0)
  $('statMemories').textContent = String(stats.totalMemoryLinks || 0)
}

function reminderMatchesCell(r, cell) {
  if (r.date === cell.date) return true
  if (cell.date < r.date) return false
  const orig = Almanac.parseDateStr(r.date)
  if (!orig) return false
  if (r.recurrence === 'daily') return true
  if (r.recurrence === 'weekly') {
    const ow = new Date(orig.year, orig.month - 1, orig.day).getDay()
    return ow === cell.weekday
  }
  if (r.recurrence === 'monthly') {
    const last = new Date(cell.year, cell.month, 0).getDate()
    return cell.day === Math.min(orig.day, last)
  }
  if (r.recurrence === 'yearly') {
    const last = new Date(cell.year, cell.month, 0).getDate()
    return cell.month === orig.month && cell.day === Math.min(orig.day, last)
  }
  if (r.recurrence === 'lunar_yearly' && cell.lunar && r.lunarMonth && r.lunarDay) {
    return cell.lunar.month === r.lunarMonth && cell.lunar.day === r.lunarDay && (!!cell.lunar.isLeap === !!r.lunarLeap)
  }
  return false
}

function renderInboxInto(container, items) {
  container.replaceChildren()
  for (const r of items) {
    const box = node('div', null, 'inboxItem')
    box.append(node('div', r.title, 'inboxItemTitle'))
    const meta = [
      r.date + (r.time ? ' ' + r.time : ' 全天'),
      r.recurrence && r.recurrence !== 'none' ? RECUR_LABELS[r.recurrence] || r.recurrence : '',
      r.sourceLabel || 'Agent 提议'
    ].filter(Boolean).join(' · ')
    box.append(node('div', meta, 'inboxItemMeta'))
    if (r.notes) box.append(node('div', r.notes, 'inboxItemMeta'))
    const acts = node('div', null, 'inboxActions')
    const acceptBtn = node('button', '收下', 'primary')
    acceptBtn.type = 'button'
    acceptBtn.onclick = () => resolveInbox(r.id, 'accept')
    const dismissBtn = node('button', '忽略', 'quiet')
    dismissBtn.type = 'button'
    dismissBtn.onclick = () => resolveInbox(r.id, 'dismiss')
    acts.append(acceptBtn, dismissBtn)
    if (r.sessionPointer && r.sessionPointer.startsWith('longe://session/')) {
      const sid = r.sessionPointer.slice('longe://session/'.length)
      const jumpBtn = node('button', '回原会话', 'quiet')
      jumpBtn.type = 'button'
      jumpBtn.onclick = () => window.Longe.calendarOpenSession(sid).catch(() => {})
      acts.append(jumpBtn)
    }
    box.append(acts)
    container.append(box)
  }
}

function renderInbox() {
  const n = pendingReminders.length
  $('inboxCard').hidden = n === 0
  $('allInboxPanel').hidden = n === 0
  $('inboxCount').textContent = String(n)
  $('remTabBadge').textContent = n > 0 ? ` (${n})` : ''
  if (n > 0) {
    renderInboxInto($('inboxList'), pendingReminders)
    renderInboxInto($('allInboxList'), pendingReminders)
  }
}

function renderMoodAndTags() {
  const mg = $('moodGroup')
  mg.replaceChildren()
  for (const [key, label] of MOODS) {
    const b = node('button', label, 'moodBtn')
    b.type = 'button'
    b.setAttribute('aria-pressed', String(draftMood === key))
    b.onclick = () => {
      draftMood = draftMood === key ? '' : key
      renderMoodAndTags()
      updateSaveBtn()
    }
    mg.append(b)
  }

  const lock = $('sensitivityBtn')
  const isSecret = draftSensitivity === 'secret'
  lock.setAttribute('aria-pressed', String(isSecret))
  lock.textContent = isSecret ? '仅本机 · 云模型不可读' : '公开 · 允许模型回查'

  const tl = $('tagList')
  tl.replaceChildren()
  for (const t of draftTags) {
    const chip = node('span', null, 'tagChip')
    chip.append(node('span', '#' + t))
    const rm = node('button', '×')
    rm.type = 'button'
    rm.setAttribute('aria-label', '移除标签 ' + t)
    rm.onclick = () => {
      draftTags = draftTags.filter(x => x !== t)
      renderMoodAndTags()
      updateSaveBtn()
    }
    chip.append(rm)
    tl.append(chip)
  }
}

function buildReminderRow(r, showDate = false) {
  const row = node('div', null, 'remRow' + (r.status === 'done' ? ' done' : ''))
  const cb = document.createElement('input')
  cb.type = 'checkbox'
  cb.checked = r.status === 'done'
  cb.setAttribute('aria-label', (r.status === 'done' ? '标为未完成：' : '标为已完成：') + r.title)
  cb.onchange = () => toggleReminderDone(r)

  const main = node('div', null, 'remMain')
  main.append(node('div', r.title, 'remTitle'))
  const meta = node('div', null, 'remMeta')
  if (showDate) meta.append(node('span', r.date))
  meta.append(node('span', r.time || '全天'))
  if (r.recurrence && r.recurrence !== 'none') meta.append(node('span', RECUR_LABELS[r.recurrence] || r.recurrence, 'pill'))
  if (r.source === 'agent') meta.append(node('span', r.sourceLabel || 'Agent', 'pill agent'))
  if (r.notes) meta.append(node('span', r.notes))
  main.append(meta)

  const ops = node('div', null, 'remRowActions')
  if (r.sessionPointer && r.sessionPointer.startsWith('longe://session/')) {
    const sid = r.sessionPointer.slice('longe://session/'.length)
    const jump = node('button', '回会话', 'quiet')
    jump.type = 'button'
    jump.onclick = () => window.Longe.calendarOpenSession(sid).catch(() => {})
    ops.append(jump)
  }
  const del = node('button', '删除', 'quiet danger')
  del.type = 'button'
  del.onclick = () => removeReminder(r.id)
  ops.append(del)

  row.append(cb, main, ops)
  return row
}

function renderDayReminders() {
  const list = $('dayRemList')
  list.replaceChildren()
  const activeCount = currentDayReminders.filter(r => r.status !== 'done').length
  $('dayRemSub').textContent = currentDayReminders.length
    ? `${activeCount} 项待办 / 共 ${currentDayReminders.length} 项`
    : '今天暂无提醒'
  if (currentDayReminders.length === 0) {
    list.append(node('p', '在下方添加今日提醒，或直接告诉工作台 Agent 帮你记下来。', 'emptyHint'))
    return
  }
  for (const r of currentDayReminders) list.append(buildReminderRow(r, false))
}

function renderMoments() {
  const list = $('momentList')
  list.replaceChildren()
  const moments = currentDay?.moments || []
  if (moments.length === 0) {
    list.append(node('p', '今天还没有闪念，随时写一句留个时间戳。', 'emptyHint'))
    return
  }
  for (const m of moments) {
    const row = node('div', null, 'momentRow')
    row.append(node('span', m.time || '--:--', 'momentTime'))
    row.append(node('div', m.text, 'momentBody'))
    const ops = node('div', null, 'momentOps')
    if (m.memoryId) {
      ops.append(node('span', '已入记忆', 'pill mem'))
    } else {
      const memBtn = node('button', '记入记忆', 'quiet')
      memBtn.type = 'button'
      memBtn.onclick = () => pushSnippetToMemory(m.text, m.id)
      ops.append(memBtn)
    }
    const delBtn = node('button', '删', 'quiet danger')
    delBtn.type = 'button'
    delBtn.title = '删除这条闪念'
    delBtn.onclick = () => deleteMoment(m.id)
    ops.append(delBtn)
    row.append(ops)
    list.append(row)
  }
}

function renderJournalMemoryLinks() {
  const bar = $('memLinksBar')
  bar.replaceChildren()
  const links = currentDay?.memoryLinks || []
  for (const l of links) {
    const pill = node('span', `已入记忆 · ${CAT_LABELS[l.category] || l.category}`, 'pill mem')
    pill.title = l.excerpt || ''
    bar.append(pill)
  }
  $('journalSavedMeta').textContent = currentDay?.updatedAt
    ? '上次保存 ' + new Date(currentDay.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    : '尚未保存'
}

function renderSameDayHistory() {
  const panel = $('sameDayPanel')
  const list = $('sameDayList')
  list.replaceChildren()
  if (!currentSameDay.length) {
    panel.hidden = true
    return
  }
  panel.hidden = false
  for (const h of currentSameDay) {
    const row = node('div', null, 'footRow')
    const left = node('div')
    left.append(node('strong', h.date + (h.title ? ' · ' + h.title : '')))
    if (h.excerpt) left.append(node('div', h.excerpt))
    const openBtn = node('button', '查看', 'quiet')
    openBtn.type = 'button'
    openBtn.onclick = () => selectDate(h.date)
    row.append(left, openBtn)
    list.append(row)
  }
}

function renderFootprint() {
  const list = $('footprintList')
  list.replaceChildren()
  const sessions = currentFootprint.sessions || []
  const memories = currentFootprint.memories || []
  if (!sessions.length && !memories.length) {
    list.append(node('p', '这一天暂无非无痕工作台会话或新增记忆记录。', 'emptyHint'))
    return
  }
  for (const s of sessions) {
    const row = node('div', null, 'footRow')
    const left = node('div')
    left.append(node('strong', `${s.time} · ${s.title}`))
    if (s.project) left.append(node('span', ` （${s.project} · ${s.messageCount} 条消息）`))
    const jump = node('button', '打开会话', 'quiet')
    jump.type = 'button'
    jump.onclick = () => window.Longe.calendarOpenSession(s.sessionId).catch(() => {})
    row.append(left, jump)
    list.append(row)
  }
  for (const m of memories) {
    const row = node('div', null, 'footRow')
    row.append(node('span', `记忆 [${CAT_LABELS[m.category] || m.category}] ${m.content}`), node('span', m.time, 'num'))
    list.append(row)
  }
}

function renderRemindersHub() {
  const active = allReminders.filter(r => r.status === 'active')
  const done = allReminders.filter(r => r.status === 'done')
  $('activeRemCount').textContent = `${active.length} 项`
  $('doneRemCount').textContent = `${done.length} 项`
  const al = $('activeRemList'), dl = $('doneRemList')
  al.replaceChildren()
  dl.replaceChildren()
  if (!active.length) al.append(node('p', '暂无进行中的提醒。', 'emptyHint'))
  else for (const r of active) al.append(buildReminderRow(r, true))
  if (!done.length) dl.append(node('p', '暂无已完成提醒。', 'emptyHint'))
  else for (const r of done) dl.append(buildReminderRow(r, true))
  if (!$('fullRemDate').value) $('fullRemDate').value = selectedDate
}

function renderYearView() {
  $('yearHeatmapTitle').textContent = `${viewYear} 年日志足迹`
  $('termsGalleryTitle').textContent = `${viewYear} 年二十四节气岁时图鉴`

  const grid = $('heatmapGrid')
  grid.replaceChildren()
  for (let m = 1; m <= 12; m++) {
    const box = node('div', null, 'hmMonth')
    box.append(node('div', `${m} 月`, 'hmMonthTitle'))
    const cells = node('div', null, 'hmCells')
    const days = new Date(viewYear, m, 0).getDate()
    for (let d = 1; d <= days; d++) {
      const ds = Almanac.formatDate(viewYear, m, d)
      const hm = yearHeatmapMap.get(ds)
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'hmCell' + (hm ? ` lv${hm.score}${hm.mem ? ' hasMem' : ''}` : '')
      b.title = hm ? `${ds}（已记录${hm.mem ? ' · 已入记忆' : ''}）` : ds
      b.setAttribute('aria-label', b.title)
      b.onclick = () => {
        switchTab('calendar')
        selectDate(ds)
      }
      cells.append(b)
    }
    box.append(cells)
    grid.append(box)
  }

  const gallery = $('termsGallery')
  gallery.replaceChildren()
  for (const t of Almanac.solarTermDatesInYear(viewYear)) {
    const card = node('button', null, 'termCard')
    card.type = 'button'
    card.append(node('strong', t.name), node('span', t.date), node('span', t.note))
    card.onclick = () => {
      switchTab('calendar')
      selectDate(t.date)
    }
    gallery.append(card)
  }
}

function switchTab(tab) {
  activeTab = tab
  $('tabCalendar').setAttribute('aria-selected', String(tab === 'calendar'))
  $('tabReminders').setAttribute('aria-selected', String(tab === 'reminders'))
  $('tabYear').setAttribute('aria-selected', String(tab === 'year'))
  $('viewCalendar').hidden = tab !== 'calendar'
  $('viewReminders').hidden = tab !== 'reminders'
  $('viewYear').hidden = tab !== 'year'
  if (tab === 'reminders') renderRemindersHub()
  if (tab === 'year') renderYearView()
}

// ---- Worker Data Loading & Saving ----

async function loadState(year = viewYear, month = viewMonth) {
  const res = await ask('state', { year, month })
  revision = res.revision
  viewYear = res.year
  viewMonth = res.month
  monthDaysMap = new Map((res.monthDays || []).map(d => [d.date, d]))
  yearHeatmapMap = new Map((res.yearHeatmap || []).map(d => [d.date, d]))
  allReminders = res.reminders || []
  pendingReminders = res.pendingReminders || []
  stats = res.stats || stats
  renderMonthGrid()
  renderInbox()
  if (activeTab === 'reminders') renderRemindersHub()
  if (activeTab === 'year') renderYearView()
}

async function loadDay(date) {
  let body = ''
  let from = 0
  let first = null
  while (true) {
    const res = await ask('day', { date, from })
    if (!first) first = res
    revision = res.revision
    body += res.body || ''
    if (res.next == null) break
    from = res.next
  }
  currentDay = first.day
  currentSameDay = first.sameDayHistory || []
  currentDayReminders = first.reminders || []

  $('dayTitleInput').value = currentDay?.title || ''
  $('journalBody').value = body
  draftMood = currentDay?.mood || ''
  draftTags = [...(currentDay?.tags || [])]
  draftSensitivity = currentDay?.sensitivity === 'secret' ? 'secret' : 'public'
  savedSnapshot = {
    title: $('dayTitleInput').value,
    mood: draftMood,
    tags: [...draftTags],
    sensitivity: draftSensitivity,
    body
  }

  renderBanner()
  renderMoodAndTags()
  renderDayReminders()
  renderMoments()
  renderJournalMemoryLinks()
  renderSameDayHistory()
  updateSaveBtn()
  void loadFootprint(date)
}

async function loadFootprint(date) {
  try {
    const fp = await window.Longe.calendarFootprint(date)
    if (date !== selectedDate) return
    currentFootprint = fp || { date, sessions: [], memories: [] }
    renderFootprint()
  } catch {
    currentFootprint = { date, sessions: [], memories: [] }
    renderFootprint()
  }
}

async function selectDate(date) {
  if (!Almanac.parseDateStr(date)) return
  if (isDirty()) {
    await saveDay().catch(() => {})
  }
  selectedDate = date
  const y = +date.slice(0, 4), m = +date.slice(5, 7)
  const monthChanged = y !== viewYear || m !== viewMonth
  if (monthChanged) {
    viewYear = y
    viewMonth = m
    await loadState(viewYear, viewMonth)
  } else {
    renderMonthGrid()
  }
  await loadDay(selectedDate)
}

async function saveDay() {
  if (busy || window.Longe.signal.aborted) return
  busy = true
  updateSaveBtn()
  setStatus('正在保存…')
  try {
    const title = $('dayTitleInput').value
    const body = $('journalBody').value
    const meta = {
      date: selectedDate,
      title,
      mood: draftMood,
      tags: draftTags,
      sensitivity: draftSensitivity,
      revision
    }
    let res
    if (new TextEncoder().encode(body).length <= CHUNK_BUDGET) {
      res = await ask('saveDay', { ...meta, body, commit: true })
    } else {
      let offset = 0
      let uploadId = null
      const total = body.length
      while (offset < total) {
        let end = Math.min(total, offset + 12000)
        if (end < total && body.charCodeAt(end - 1) >= 0xd800 && body.charCodeAt(end - 1) <= 0xdbff) end--
        const chunk = body.slice(offset, end)
        const isLast = end >= total
        res = await ask('saveDay', {
          ...meta,
          chunk,
          offset,
          total,
          uploadId: uploadId || undefined,
          commit: isLast
        })
        if (res.uploadId) uploadId = res.uploadId
        offset = end
      }
    }
    revision = res.revision
    savedSnapshot = { title, mood: draftMood, tags: [...draftTags], sensitivity: draftSensitivity, body }
    await loadState(viewYear, viewMonth)
    if (currentDay) currentDay.updatedAt = res.day?.updatedAt || new Date().toISOString()
    renderJournalMemoryLinks()
    window.Longe.calendarChanged()
    setStatus('已保存', 'ok')
  } catch (err) {
    setStatus(explainError(err), 'error')
    if (err?.message === 'STALE') await reloadAll()
  } finally {
    busy = false
    updateSaveBtn()
  }
}

async function addMoment(text) {
  if (busy || !text.trim()) return
  busy = true
  try {
    const now = new Date()
    const time = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0')
    const res = await ask('addMoment', { date: selectedDate, time, text: text.trim(), revision })
    revision = res.revision
    $('momentInput').value = ''
    await Promise.all([loadState(viewYear, viewMonth), loadDay(selectedDate)])
    window.Longe.calendarChanged()
    setStatus('已记下一条闪念', 'ok')
  } catch (err) {
    setStatus(explainError(err), 'error')
    if (err?.message === 'STALE') await reloadAll()
  } finally {
    busy = false
    updateSaveBtn()
  }
}

async function deleteMoment(momentId) {
  if (busy) return
  busy = true
  try {
    const res = await ask('updateMoment', { date: selectedDate, momentId, deleted: true, revision })
    revision = res.revision
    await Promise.all([loadState(viewYear, viewMonth), loadDay(selectedDate)])
    setStatus('已删除闪念', 'ok')
  } catch (err) {
    setStatus(explainError(err), 'error')
  } finally {
    busy = false
    updateSaveBtn()
  }
}

async function createReminder({ title, date, time, recurrence }) {
  if (busy || !title.trim()) return
  busy = true
  try {
    const payload = { title: title.trim(), date, time: time || '', recurrence: recurrence || 'none', status: 'active', revision }
    if (payload.recurrence === 'lunar_yearly') {
      const info = Almanac.dayInfo(date)
      if (!info?.lunar) throw new Error('BAD_INPUT')
      payload.lunarMonth = info.lunar.month
      payload.lunarDay = info.lunar.day
      payload.lunarLeap = !!info.lunar.isLeap
    }
    const res = await ask('saveReminder', payload)
    revision = res.revision
    await Promise.all([loadState(viewYear, viewMonth), loadDay(selectedDate)])
    window.Longe.calendarChanged()
    setStatus('已添加提醒', 'ok')
  } catch (err) {
    setStatus(explainError(err), 'error')
    if (err?.message === 'STALE') await reloadAll()
  } finally {
    busy = false
    updateSaveBtn()
  }
}

async function toggleReminderDone(r) {
  if (busy) return
  busy = true
  try {
    const nextStatus = r.status === 'done' ? 'active' : 'done'
    const res = await ask('saveReminder', {
      id: r.id, title: r.title, date: r.date, time: r.time || '', notes: r.notes || '',
      recurrence: r.recurrence || 'none', lunarMonth: r.lunarMonth, lunarDay: r.lunarDay, lunarLeap: r.lunarLeap,
      status: nextStatus, revision
    })
    revision = res.revision
    await Promise.all([loadState(viewYear, viewMonth), loadDay(selectedDate)])
    window.Longe.calendarChanged()
  } catch (err) {
    setStatus(explainError(err), 'error')
  } finally {
    busy = false
    updateSaveBtn()
  }
}

async function removeReminder(id) {
  if (busy) return
  busy = true
  try {
    const res = await ask('deleteReminder', { id, revision })
    revision = res.revision
    await Promise.all([loadState(viewYear, viewMonth), loadDay(selectedDate)])
    window.Longe.calendarChanged()
    setStatus('已删除提醒', 'ok')
  } catch (err) {
    setStatus(explainError(err), 'error')
  } finally {
    busy = false
    updateSaveBtn()
  }
}

async function resolveInbox(id, action) {
  if (busy) return
  busy = true
  try {
    const res = await ask('resolveInboxReminder', { id, action, revision })
    revision = res.revision
    await Promise.all([loadState(viewYear, viewMonth), loadDay(selectedDate)])
    window.Longe.calendarChanged()
    setStatus(action === 'accept' ? '已收下提醒' : '已忽略待收提醒', 'ok')
  } catch (err) {
    setStatus(explainError(err), 'error')
    if (err?.message === 'STALE') await reloadAll()
  } finally {
    busy = false
    updateSaveBtn()
  }
}

async function pushSnippetToMemory(explicitText = '', momentId = null) {
  let content = explicitText.trim()
  if (!content) {
    const area = $('journalBody')
    const start = area.selectionStart || 0, end = area.selectionEnd || 0
    if (end > start) content = area.value.slice(start, end).trim()
    else content = [ $('dayTitleInput').value.trim(), area.value.trim() ].filter(Boolean).join('\n').trim()
  }
  if (!content && currentDay?.moments?.length) {
    content = currentDay.moments.map(m => `[${m.time}] ${m.text}`).join('\n')
  }
  if (!content) {
    setStatus('先写一点日志或选中一段文字，再记入记忆。', 'error')
    return
  }
  if (isDirty()) await saveDay().catch(() => {})
  try {
    const res = await window.Longe.calendarSaveToMemory({ date: selectedDate, content, momentId })
    if (res?.cancelled) return
    if (res?.ok) {
      await Promise.all([loadState(viewYear, viewMonth), loadDay(selectedDate)])
      setStatus('已存入 Longe 记忆', 'ok')
    } else if (res?.error) {
      setStatus(res.error, 'error')
    }
  } catch (err) {
    setStatus(explainError(err), 'error')
  }
}

async function distillRecentWithAgent() {
  if (isDirty()) await saveDay().catch(() => {})
  const p = Almanac.parseDateStr(selectedDate)
  const endDt = new Date(p.year, p.month - 1, p.day)
  const startDt = new Date(endDt.getTime() - 6 * 86400000)
  const fromDate = Almanac.formatDate(startDt.getFullYear(), startDt.getMonth() + 1, startDt.getDate())
  const toDate = selectedDate
  try {
    const range = await ask('rangeDays', { fromDate, toDate, includeSecret: false })
    if (!range.days?.length) {
      setStatus(`${fromDate} 至 ${toDate} 暂无可提炼的公开日志。`, 'error')
      return
    }
    const res = await window.Longe.calendarDistillWithAgent({
      fromDate: range.fromDate,
      toDate: range.toDate,
      days: range.days,
      skippedSecret: range.skippedSecret || 0
    })
    if (res?.ok) setStatus(`已将 ${res.count} 篇日志带入工作台草稿`, 'ok')
  } catch (err) {
    setStatus(explainError(err), 'error')
  }
}

function generateLocalDraftFromFootprint() {
  const lines = []
  const doneRems = currentDayReminders.filter(r => r.status === 'done')
  const openRems = currentDayReminders.filter(r => r.status !== 'done')
  if (doneRems.length) {
    lines.push('### 今日已办')
    for (const r of doneRems) lines.push(`- [x] ${r.time ? r.time + ' ' : ''}${r.title}`)
    lines.push('')
  }
  if (openRems.length) {
    lines.push('### 仍待跟进')
    for (const r of openRems) lines.push(`- [ ] ${r.time ? r.time + ' ' : ''}${r.title}`)
    lines.push('')
  }
  if (currentFootprint.sessions?.length) {
    lines.push('### 今日 Longe 工作主题')
    for (const s of currentFootprint.sessions) {
      lines.push(`- ${s.time} ${s.title}${s.project ? `（${s.project}）` : ''}`)
    }
    lines.push('')
  }
  if (!lines.length) {
    setStatus('今天暂无提醒或非无痕会话足迹可拼接。', 'error')
    return
  }
  const area = $('journalBody')
  const draft = lines.join('\n').trim()
  area.value = area.value.trim() ? area.value.trimEnd() + '\n\n' + draft : draft
  updateSaveBtn()
  setStatus('已本地生成草稿（尚未保存，可自行修改）', 'ok')
}

async function runSearch() {
  const q = $('searchInput').value.trim()
  const box = $('searchResults')
  box.replaceChildren()
  if (!q) return
  try {
    const res = await ask('search', { query: q })
    if (!res.hits?.length && !res.reminders?.length) {
      box.append(node('p', '没有找到匹配的日志或提醒。', 'emptyHint'))
      return
    }
    for (const h of (res.hits || [])) {
      const btn = node('button', null, 'searchHit')
      btn.type = 'button'
      btn.append(node('strong', `${h.date}${h.title ? ' · ' + h.title : ''}`), node('span', h.snippet || ''))
      btn.onclick = () => {
        $('searchBar').hidden = true
        switchTab('calendar')
        selectDate(h.date)
      }
      box.append(btn)
    }
    for (const r of (res.reminders || [])) {
      const btn = node('button', null, 'searchHit')
      btn.type = 'button'
      btn.append(node('strong', `[提醒] ${r.date}${r.time ? ' ' + r.time : ''} · ${r.title}`), node('span', r.notes || r.sourceLabel || ''))
      btn.onclick = () => {
        $('searchBar').hidden = true
        switchTab('calendar')
        selectDate(r.date)
      }
      box.append(btn)
    }
  } catch (err) {
    setStatus(explainError(err), 'error')
  }
}

async function exportIcsFile() {
  try {
    let text = '', from = 0
    while (true) {
      const res = await ask('exportIcs', { from })
      text += res.text || ''
      if (res.next == null) break
      from = res.next
    }
    const name = `longe-calendar-${viewYear}.ics`
    if (typeof window.Longe.calendarExportIcs === 'function') {
      await window.Longe.calendarExportIcs(text, name)
    }
    setStatus('已导出 .ics 日历文件', 'ok')
  } catch (err) {
    setStatus(explainError(err), 'error')
  }
}

async function reloadAll() {
  await loadState(viewYear, viewMonth)
  await loadDay(selectedDate)
}

// ---- Wire Events ----

$('tabCalendar').onclick = () => switchTab('calendar')
$('tabReminders').onclick = () => switchTab('reminders')
$('tabYear').onclick = () => switchTab('year')
$('todayBtn').onclick = () => { switchTab('calendar'); void selectDate(Almanac.todayStr()) }
$('toggleSearchBtn').onclick = () => {
  $('searchBar').hidden = !$('searchBar').hidden
  if (!$('searchBar').hidden) $('searchInput').focus()
}
$('searchCloseBtn').onclick = () => { $('searchBar').hidden = true }
$('searchRunBtn').onclick = () => void runSearch()
$('searchInput').onkeydown = e => {
  if (e.key === 'Enter') { e.preventDefault(); void runSearch() }
  else if (e.key === 'Escape') $('searchBar').hidden = true
}
$('exportIcsBtn').onclick = () => void exportIcsFile()

$('prevMonthBtn').onclick = () => {
  let y = viewYear, m = viewMonth - 1
  if (m < 1) { m = 12; y-- }
  void loadState(y, m)
}
$('nextMonthBtn').onclick = () => {
  let y = viewYear, m = viewMonth + 1
  if (m > 12) { m = 1; y++ }
  void loadState(y, m)
}
$('prevYearBtn').onclick = () => void loadState(Math.max(2000, viewYear - 1), viewMonth)
$('nextYearBtn').onclick = () => void loadState(Math.min(2050, viewYear + 1), viewMonth)
$('hmPrevYearBtn').onclick = () => void loadState(Math.max(2000, viewYear - 1), viewMonth)
$('hmNextYearBtn').onclick = () => void loadState(Math.min(2050, viewYear + 1), viewMonth)

$('dayTitleInput').oninput = updateSaveBtn
$('journalBody').oninput = updateSaveBtn
$('saveDayBtn').onclick = () => void saveDay()
$('pushMemoryBtn').onclick = () => void pushSnippetToMemory()
$('distillAgentBtn').onclick = () => void distillRecentWithAgent()
$('draftFromFootprintBtn').onclick = generateLocalDraftFromFootprint
$('refreshFootprintBtn').onclick = () => void loadFootprint(selectedDate)

$('sensitivityBtn').onclick = () => {
  draftSensitivity = draftSensitivity === 'secret' ? 'public' : 'secret'
  renderMoodAndTags()
  updateSaveBtn()
}

$('tagInput').onkeydown = e => {
  if (e.key === 'Enter') {
    e.preventDefault()
    const raw = $('tagInput').value.trim().replace(/^#+/, '').slice(0, 24)
    if (raw && !draftTags.includes(raw) && draftTags.length < 16) {
      draftTags.push(raw)
      renderMoodAndTags()
      updateSaveBtn()
    }
    $('tagInput').value = ''
  }
}

const submitMoment = () => {
  void addMoment($('momentInput').value)
}
$('momentAddBtn').onclick = submitMoment
$('momentInput').onkeydown = e => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault()
    submitMoment()
  }
}

const submitQuickRem = () => {
  const title = $('quickRemTitle').value
  if (!title.trim()) return
  void createReminder({
    title,
    date: selectedDate,
    time: $('quickRemTime').value,
    recurrence: $('quickRemRecur').value
  }).then(() => {
    $('quickRemTitle').value = ''
    $('quickRemTime').value = ''
    $('quickRemRecur').value = 'none'
  })
}
$('quickRemAddBtn').onclick = submitQuickRem
$('quickRemTitle').onkeydown = e => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault()
    submitQuickRem()
  }
}

const submitFullRem = () => {
  const title = $('fullRemTitle').value
  const date = $('fullRemDate').value || selectedDate
  if (!title.trim()) return
  void createReminder({
    title,
    date,
    time: $('fullRemTime').value,
    recurrence: $('fullRemRecur').value
  }).then(() => {
    $('fullRemTitle').value = ''
    $('fullRemTime').value = ''
    $('fullRemRecur').value = 'none'
  })
}
$('fullRemAddBtn').onclick = submitFullRem
$('fullRemTitle').onkeydown = e => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault()
    submitFullRem()
  }
}

document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    if (!$('saveDayBtn').disabled) void saveDay()
  }
})

window.addEventListener('resize', () => renderBanner())

window.addEventListener('longe:workspace', ({ detail }) => {
  if (detail?.preferences?.theme) {
    document.documentElement.dataset.theme = detail.preferences.theme
    renderBanner()
  }
  if (detail?.calendarUpdated && !busy && !isDirty() && !window.Longe.checking && !window.Longe.signal.aborted) {
    void reloadAll()
  }
})

async function syncExternalChanges() {
  if (busy || isDirty() || window.Longe.checking || window.Longe.signal.aborted) return
  try {
    const res = await ask('state', { year: viewYear, month: viewMonth })
    if (res.revision !== revision && !busy && !isDirty() && !window.Longe.signal.aborted) {
      await reloadAll()
    }
  } catch { /* Non-fatal background sync */ }
}
window.addEventListener('focus', () => void syncExternalChanges())
document.addEventListener('visibilitychange', () => { if (!document.hidden) void syncExternalChanges() })

window.Longe.signal.addEventListener('abort', () => {
  for (const el of document.querySelectorAll('button, input, textarea, select')) el.disabled = true
  setStatus('应用已停止或版本已变化', 'error')
})

renderBanner()
renderMonthGrid()
renderMoodAndTags()
window.Longe.ready()
if (!window.Longe.checking) {
  void reloadAll().catch(err => setStatus(explainError(err), 'error'))
}
