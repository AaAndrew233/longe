// M15 #339 Part 2. Mock Dengxia manuscript format spec, validator, and preview renderer.
// Mirrors real Dengxia `OpenWorks.cs` + `TextFormat.cs` + `formats/书稿.md` contract 1:1
// so Longe's Host file-based relay, preview sanitizer, and Agent typesetting skill align
// with real Dengxia without hardcoding format rules inside Longe or the skill.

import { codePointLength, sha256Hex } from './corpus.mjs'

export const MAX_REQUEST_BYTES = 1024 * 1024
export const MAX_VOLUME_CHARS = 200_000
export const MAX_WORK_VOLUMES = 100
export const MAX_WORK_CHARS = 2_000_000
export const MAX_CHECK_ISSUES = 200

export const WORK_PALETTES = [
  { id: 'qingliu', name: '青琉', paper: '#f4f6f4', ink: '#274c47' },
  { id: 'zhusha', name: '朱砂', paper: '#f8f4f2', ink: '#8e352e' },
  { id: 'mosong', name: '墨松', paper: '#f3f5f3', ink: '#2d4034' },
  { id: 'zheshi', name: '赭石', paper: '#f7f4ef', ink: '#6b472b' },
  { id: 'ganqing', name: '绀青', paper: '#f2f4f8', ink: '#2a3b59' },
  { id: 'suxuan', name: '素宣', paper: '#f7f5f0', ink: '#3b3834' }
]

export const NOTICE_STATEMENTS = [
  '内容是自己写的或有权发布。',
  '不含针对具体个人的断语和诊疗建议。'
]

export const FORMAT_MARKDOWN = `# 读者书稿文本格式说明

这份说明供著者与排版助手编写、检查和提交读者书稿。服务器在试排与收口时按同一份解析器逐行校验：检查通过的书稿，上架后阅读页的排版结果与预览片段逐字一致。

## 卷文件结构

一份书稿由若干卷组成，每卷的代号为 2 至 3 位数字（如 \`01\`、\`02\`、\`100\`），按目录顺序排列。每卷必须以单行一级标题开头，格式为 \`# 书名 卷名\`（书名与说明一致，中间一个半角空格），随后空一行再写正文。

## 支持的写法

- **小节标题**：二级标题 \`## 篇名\` 与三级标题 \`### 小题\`，必须单独成段，且 \`#\` 后必须有一个半角空格。
- **被注原文（经文/赋文）**：以 \`> \`（大于号加半角空格）开头的一段。
- **独立注段**：以 \`原注：\` 开头的段，或整段放在全角括号里的按语；引灯下原文时须用指针与引文写法标明出处。
- **行内夹注**：使用全角括号 \`（…）\`，成对出现、不得嵌套。
- **命例**：严格占两行，第一行四柱（四个两字干支），第二行大运（至少一柱），各柱之间用全角空格 \`　\` 分隔。
- **表格**：标准 Markdown 表格，每行以 \`|\` 开头，必须带 \`|---|---|\` 分隔行，且所有行的栏数一致。

## 不支持的写法（检查会报错并拒绝入库）

- 四级及以上标题（\`####\` 及以上）、正文中再次出现一级标题（\`#\`）、\`#\` 后缺少空格。
- Markdown 列表（\`- \`、\`* \`、\`1. \`）、加粗（\`**…**\`、\`__…__\`）、代码块（\`\`\`）、脚注（\`[^1]\`）、水平分隔线（\`---\`）。
- HTML 标签（如 \`<b>\`、\`<br>\`）与图片（\`![](…)\`）。
- 括号不成对或括号内再套全角括号。
- 表格缺分隔行或各行栏数不一致。
- 像命例但不足四柱或改用半角空格分隔。
- 空卷，或超过字数/卷数上限。
`

export const FORMAT_VERSION = sha256Hex(FORMAT_MARKDOWN).slice(0, 12)

export function getFormatSpec() {
  return {
    version: FORMAT_VERSION,
    markdown: FORMAT_MARKDOWN,
    palettes: WORK_PALETTES,
    subjects: ['笔记', '考据', '札记'],
    limits: {
      maxVolumeChars: MAX_VOLUME_CHARS,
      maxWorkVolumes: MAX_WORK_VOLUMES,
      maxWorkChars: MAX_WORK_CHARS,
      maxWorksPerAuthor: 50,
      maxVersionsPerWork: 20,
      maxDailyVersions: 20,
      maxRequestBytes: MAX_REQUEST_BYTES
    },
    notice: {
      version: 1,
      statements: NOTICE_STATEMENTS
    }
  }
}

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

const STEMS = '甲乙丙丁戊己庚辛壬癸'
const BRANCHES = '子丑寅卯辰巳午未申酉戌亥'
const isGanZhi = s => s.length === 2 && STEMS.includes(s[0]) && BRANCHES.includes(s[1])
const CASE_RE = /^(..　){3}..\n(..　)+..$/
const TABLE_RULE_RE = /^[\s|:-]+$/
const WORK_HEADER_RE = /^# (\S+) (.+)$/
const NOTE_LABEL_RE = /^(?:(?:原注|按语|任氏[曰日]|(?:[呂吕丁楊杨虞]|丁楊)曰)[：；:;，]|虞：)/
const STANDALONE_PAREN_RE = /^（[^（）]+）(?:\s*（[^（）]+）)*$/
const HR_RE = /^(?:[-*_]\s*){3,}$/
const LIST_LINE_RE = /^(?:[-*+] |\d+\. )/m
const BOLD_RE = /\*\*[^*\n]+\*\*|__[^_\n]+__/
const FOOTNOTE_RE = /\[\^[^\]]+\]/
const MD_IMAGE_RE = /!\[[^\]]*\]\([^)]*\)/
const HTML_TAG_RE = /<\/?[A-Za-z][A-Za-z0-9]*(?:\s[^>]*)?\/?>/

function chunksWithLines(raw) {
  const text = String(raw ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const result = []
  let idx = 0
  let line = 1
  while (idx < text.length) {
    const nextSep = text.indexOf('\n\n', idx)
    const end = nextSep < 0 ? text.length : nextSep
    let start = idx
    let startLine = line
    while (start < end && text[start] === '\n') {
      start++
      startLine++
    }
    let trimEnd = end
    while (trimEnd > start && text[trimEnd - 1] === '\n') trimEnd--
    if (trimEnd > start) {
      result.push({ text: text.slice(start, trimEnd), line: startLine })
    }
    for (let i = idx; i < end; i++) {
      if (text[i] === '\n') line++
    }
    if (nextSep < 0) break
    idx = nextSep + 2
    line += 2
  }
  return result
}

function looksLikeBadCase(chunkText) {
  const lines = chunkText.split('\n')
  if (lines.length !== 2) return false
  const p1 = lines[0].split(/[ 　\t]+/).filter(Boolean)
  const p2 = lines[1].split(/[ 　\t]+/).filter(Boolean)
  if (p1.length < 2 || p1.length > 5 || p2.length < 1) return false
  return p1.every(isGanZhi) && p2.every(isGanZhi)
}

function checkTable(chunk, add) {
  const lines = chunk.text.split('\n')
  let cols = null
  let hasRule = false
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim()
    if (!l.startsWith('|')) {
      add(chunk.line + i, 'bad_table', '表格每一行必须以「|」开头。', '补齐这一行的「|」，或用空行把后面的正文分开。')
      continue
    }
    const cells = l.replace(/^\|/, '').replace(/\|$/, '').split('|')
    if (TABLE_RULE_RE.test(l)) {
      hasRule = true
      if (cols !== null && cells.length !== cols) {
        add(chunk.line + i, 'bad_table', `表格分隔行有 ${cells.length} 栏，与表头的 ${cols} 栏不一致。`, '让分隔行栏数与表头一致。')
      }
      continue
    }
    if (cols === null) cols = cells.length
    else if (cells.length !== cols) {
      add(chunk.line + i, 'bad_table', `表格这一行有 ${cells.length} 栏，与第一行的 ${cols} 栏不一致。`, '补齐或删去多余的「|」，让各行栏数相同。')
    }
  }
  if (!hasRule) {
    add(chunk.line + 1, 'bad_table', '表格缺少「|---|---|」分隔行。', '在表头下面补上一行「|---|---|」。')
  }
}

function checkNoHtmlOrImage(chunk, add) {
  const lines = chunk.text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (MD_IMAGE_RE.test(l)) {
      add(chunk.line + i, 'image_not_allowed', '书稿不支持插入图片。', '删掉图片标记，改用文字说明。')
    }
    if (HTML_TAG_RE.test(l)) {
      add(chunk.line + i, 'html_not_allowed', '书稿正文不支持 HTML 标签。', '去掉 HTML 标签，使用纯文本或书稿支持的标记。')
    }
  }
}

function checkParens(chunk, add) {
  const lines = chunk.text.split('\n')
  let depth = 0
  let openLine = chunk.line
  let reportedNest = false
  let reportedExtraClose = false
  for (let i = 0; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === '（') {
        if (depth === 0) openLine = chunk.line + i
        depth++
        if (depth > 1 && !reportedNest) {
          reportedNest = true
          add(chunk.line + i, 'nested_paren', '全角括号里的夹注不能再套一层全角括号。', '去掉内层括号，或把内层文字直接并入夹注。')
        }
      } else if (ch === '）') {
        if (depth === 0) {
          if (!reportedExtraClose) {
            reportedExtraClose = true
            add(chunk.line + i, 'unmatched_paren', '出现了多余的右括号「）」，缺少配对的「（」。', '补上配对的左括号「（」，或删去多余的「）」。')
          }
        } else {
          depth--
        }
      }
    }
  }
  if (depth > 0) {
    add(openLine, 'unmatched_paren', '左括号「（」没有配对的右括号「）」。', '补上配对的右括号「）」。')
  }
}

/**
 * Faithful mock implementation of Dengxia `TextFormat.CheckWorkVolume` + preview renderer.
 * Renders preview blocks with the exact same HTML structure as `corpus.mjs` `buildVolume`
 * so a paragraph checked in a manuscript renders character-for-character identically to reading fragments.
 */
export function checkWorkVolume({ volume = '01', title = '', markdown = '', script = 'zh-Hans', page = 1 }) {
  const volSlug = String(volume || '01').trim() || '01'
  const normalized = String(markdown ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const issues = []
  const add = (line, code, message, fix) => {
    if (issues.length < MAX_CHECK_ISSUES) {
      issues.push({ volume: volSlug, line, code, message, fix })
    }
  }

  const totalChars = codePointLength(normalized)
  if (totalChars > MAX_VOLUME_CHARS) {
    add(1, 'volume_too_long', `单卷正文超过 ${MAX_VOLUME_CHARS} 字上限。`, '拆分成多卷。')
  }

  const chunks = chunksWithLines(normalized)
  if (chunks.length === 0) {
    add(1, 'empty_volume', '这一卷内容为空。', '开头写一行「# 书名 卷名」，空一行后再写正文。')
    return { ok: false, issues, preview: null, markdownDigest: sha256Hex(normalized) }
  }

  const first = chunks[0]
  const firstLines = first.text.split('\n')
  const titleMatch = WORK_HEADER_RE.exec(firstLines[0])
  let volTitle = '全书'
  if (firstLines.length > 1 || !titleMatch) {
    add(first.line, 'bad_title', '开头第一行必须是「# 书名 卷名」，且与正文之间空一行。', '改成单独一行「# 书名 卷一」，后面空一行再写正文。')
  } else {
    volTitle = titleMatch[2].trim()
    if (title && title.trim()) {
      const expectedTrim = title.trim()
      const foundBook = titleMatch[1]
      if (!expectedTrim.includes(' ') && foundBook !== expectedTrim) {
        add(first.line, 'title_mismatch', `卷首书名「${foundBook}」与书稿说明里的「${expectedTrim}」不一致。`, `把开头改为「# ${expectedTrim} ${titleMatch[2]}」。`)
      } else if (expectedTrim.includes(' ') && !firstLines[0].startsWith(`# ${expectedTrim} `)) {
        add(first.line, 'title_mismatch', `卷首书名与书稿说明里的「${expectedTrim}」不一致。`, `把开头改为「# ${expectedTrim} 卷名」。`)
      }
    }
  }

  if (chunks.length <= 1) {
    add(first.line, 'empty_volume', '卷首标题之后没有任何正文段落。', '在标题后空一行，补上正文内容。')
  }

  for (let ci = 1; ci < chunks.length && issues.length < MAX_CHECK_ISSUES; ci++) {
    const c = chunks[ci]
    const chunkLines = c.text.split('\n')

    if (c.text.startsWith('```') || c.text.startsWith('~~~')) {
      add(c.line, 'unsupported_syntax', '书稿正文不支持代码块。', '改为普通段落或表格。')
      continue
    }

    if (c.text.startsWith('#')) {
      if (chunkLines.length > 1) {
        add(c.line, 'heading_multiline', '小节标题必须单独成段，与正文之间空一行。', '在标题后加一个空行。')
      }
      let hashes = 0
      while (hashes < c.text.length && c.text[hashes] === '#') hashes++
      if (hashes === 1) {
        add(c.line, 'extra_h1', '正文中不能再出现一级标题（#）。', '改为二级（##）或三级（###）标题。')
      } else if (hashes > 3) {
        add(c.line, 'heading_too_deep', `不支持 ${hashes} 级标题，书稿最多到三级（###）。`, '改为 ## 或 ### 标题。')
      }
      if (c.text.length <= hashes || c.text[hashes] !== ' ') {
        add(c.line, 'heading_space', '标题的 # 号后面必须有一个半角空格。', '在 # 号与标题文字之间加一个半角空格。')
      } else if (!c.text.slice(hashes + 1).trim()) {
        add(c.line, 'heading_empty', '标题不能为空。', '补上小节题目，或删掉这一行。')
      }
      continue
    }

    if (HR_RE.test(c.text)) {
      add(c.line, 'unsupported_syntax', '书稿不支持水平分隔线。', '删掉分隔线，用小节标题或空行分段。')
      continue
    }

    if (c.text.startsWith('|')) {
      checkTable(c, add)
      checkNoHtmlOrImage(c, add)
      checkParens(c, add)
      continue
    }

    if (CASE_RE.test(c.text)) continue
    if (looksLikeBadCase(c.text)) {
      add(c.line, 'bad_case', '这段看起来像命例，但格式不对（四柱须四个两字干支、用全角空格「　」分隔，第二行为大运）。', '四柱一行四柱、大运一行，各柱之间改用全角空格「　」。')
      continue
    }

    if (LIST_LINE_RE.test(c.text)) {
      add(c.line, 'unsupported_syntax', '书稿正文不支持 Markdown 列表。', '改写成普通段落或 Markdown 表格。')
    }
    if (BOLD_RE.test(c.text)) {
      add(c.line, 'unsupported_syntax', '书稿正文不支持 Markdown 加粗（** 或 __）。', '去掉加粗标记，经文请用「> 」开头。')
    }
    if (FOOTNOTE_RE.test(c.text)) {
      add(c.line, 'unsupported_syntax', '书稿正文不支持 Markdown 脚注（[^1]）。', '改用全角括号夹注「（…）」。')
    }
    checkNoHtmlOrImage(c, add)
    checkParens(c, add)
  }

  // Render preview HTML matching corpus.mjs buildVolume block-for-block (so the same paragraph text matches verbatim).
  const htmlParts = [`<h2 id="${escapeHtml(volSlug)}-head">${escapeHtml(volTitle)}</h2>`]
  const segments = []
  let offset = 0
  let headingCount = 0

  for (let ci = 1; ci < chunks.length; ci++) {
    const raw = chunks[ci].text
    if (raw.startsWith('#')) {
      let hashes = 0
      while (hashes < raw.length && raw[hashes] === '#') hashes++
      const tag = hashes <= 2 ? 'h2' : 'h3'
      const hText = raw.slice(hashes).trim()
      htmlParts.push(`<${tag} id="p${++headingCount}">${escapeHtml(hText)}</${tag}>`)
      continue
    }
    if (raw === '……') {
      htmlParts.push('<p class="elision">……</p>')
      continue
    }
    if (raw.startsWith('> ')) {
      const verseText = raw.slice(2)
      const len = codePointLength(verseText)
      htmlParts.push(`<p class="verse" data-at="${offset}"><span>${escapeHtml(verseText)}</span></p>`)
      segments.push({ at: offset, length: len })
      offset += len + 1
      continue
    }
    if (CASE_RE.test(raw)) {
      const [pLine, lLine] = raw.split('\n')
      const pillars = pLine.split('　').map(p => `<span class="pillar">${escapeHtml(p)}</span>`).join('')
      const luck = lLine.split('　').map(p => `<span class="when">${escapeHtml(p)}</span>`).join('')
      htmlParts.push(`<figure class="case" data-case-at="${offset}"><div class="pillars">${pillars}</div><div class="luck">${luck}</div></figure>`)
      const len = codePointLength(raw)
      segments.push({ at: offset, length: len })
      offset += len + 1
      continue
    }
    if (raw.startsWith('|')) {
      const dataRows = raw.split('\n').filter(l => !TABLE_RULE_RE.test(l.trim()))
      const rowsHtml = dataRows.map(l => {
        const cells = l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(x => x.trim())
        return '<tr>' + cells.map(cell => {
          const cellAt = offset
          offset += codePointLength(cell) + 1
          return `<td data-at="${cellAt}">${escapeHtml(cell)}</td>`
        }).join('') + '</tr>'
      }).join('')
      htmlParts.push(`<table class="pair"><tbody>${rowsHtml}</tbody></table>`)
      continue
    }
    const noteMatch = NOTE_LABEL_RE.exec(raw)
    if (noteMatch) {
      const label = noteMatch[0]
      const rest = raw.slice(label.length)
      const len = codePointLength(raw)
      htmlParts.push(`<p class="note" data-at="${offset}" data-author="yuanzhu" data-tone="zhu"><b>${escapeHtml(label)}</b>${escapeHtml(rest)}</p>`)
      segments.push({ at: offset, length: len })
      offset += len + 1
      continue
    }
    if (STANDALONE_PAREN_RE.test(raw)) {
      const len = codePointLength(raw)
      htmlParts.push(`<p class="note aside-note" data-at="${offset}" data-author="aside">${escapeHtml(raw)}</p>`)
      segments.push({ at: offset, length: len })
      offset += len + 1
      continue
    }
    const len = codePointLength(raw)
    htmlParts.push(`<p data-at="${offset}">${escapeHtml(raw)}</p>`)
    segments.push({ at: offset, length: len })
    offset += len + 1
  }

  return {
    ok: issues.length === 0,
    formatVersion: FORMAT_VERSION,
    markdownDigest: sha256Hex(normalized),
    issues,
    preview: {
      volume: volSlug,
      title: volTitle,
      script: script === 'zh-Hant' ? 'zh-Hant' : 'zh-Hans',
      page: Math.max(1, Number(page) || 1),
      pages: 1,
      html: htmlParts.join('\n'),
      segments
    }
  }
}
