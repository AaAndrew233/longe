import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { begin, bench, manage, press as meet, row } from './apps-harness.mjs'

// S-10, R-14, A-35..A-38 (D-135). Real Chromium E2E over real Host, signed bundled ai.longe.skills,
// Host-proxied window.Longe.request('github' / 'skills_index', ...) mapped via LONGE_DEV_ORIGIN_MAP.
const lib = page => page.frameLocator('#surface .appPane:not([hidden]) iframe[title="技能库"]')
const press = (page, target) => meet(page, target, 12)
const line = (page, name) => lib(page).locator('#rows .row').filter({ has: page.locator('.pick b', { hasText: new RegExp('^' + name + '$') }) })
const pick = async (page, name) => {
  await press(page, line(page, name).locator('.pick'))
  await lib(page).locator('#sheet h2').filter({ hasText: new RegExp('^' + name + '$') }).waitFor()
}
const fact = (page, label) => lib(page).locator('#sheet dt', { hasText: new RegExp('^' + label + '$') }).locator('xpath=following-sibling::dd[1]')
const similarBox = page => lib(page).locator('#similarPane')

function startMockUpstream() {
  return new Promise(resolve => {
    const requests = []
    const state = {
      githubMode: 'ok',
      skillsIndexMode: 'ok',
      repos: {
        'acme/weekly-skill': { stargazerCount: 1234, isArchived: false, description: 'Weekly git commit summarizer.' },
        'acme/skill-pack': { stargazerCount: 8900, isArchived: false, description: 'Collection of productivity skills.' },
        'octocat/manual-skill': { stargazerCount: 55, isArchived: true, description: 'Archived manual skill repo.' },
        'anthropics/skills': { stargazerCount: 214145, isArchived: false, description: 'Official Anthropic agent skills collection.' },
        'obra/superpowers': { stargazerCount: 98500, isArchived: false, description: 'Curated workflow skills for daily engineering standups.' },
        'fallback-org/pdf-agent': { stargazerCount: 4321, isArchived: false, description: 'Fallback GitHub repo for PDF extraction skills.' }
      },
      rawFiles: {
        // > 14 KiB SKILL.md proves remote GitHub install uses R-1 128 KiB limit (not 12 KiB workbench draft limit).
        '/anthropics/skills/HEAD/skills/weekly-report/SKILL.md':
          '---\nname: weekly-report\ndescription: Summarize git commits and PRs into a crisp team weekly report.\nversion: 2.1.0\n---\n# Weekly Report\n\nGenerate concise weekly updates.\n\n'
          + 'Detailed checklist line for remote install size check.\n'.repeat(280),
        '/obra/superpowers/HEAD/nested/team/standup/SKILL.md':
          '---\nname: standup\ndescription: Prepare a 2-minute daily standup note from recent work.\n---\n# Standup\n\nSummarize yesterday, today, and blockers.\n'
      },
      treeLists: {
        'obra/superpowers': ['README.md', 'nested/team/standup/SKILL.md']
      },
      skillsSearch: {
        '周报助手': [
          // Self repo entry should be filtered out when viewing acme/weekly-skill
          { id: 'acme/weekly-skill/weekly', source: 'acme/weekly-skill', skillId: 'weekly', name: 'weekly-self', installs: 9999 },
          { id: 'anthropics/skills/weekly-report', source: 'anthropics/skills', skillId: 'weekly-report', name: 'weekly-report', installs: 260913 },
          // Duplicate source should deduplicate to highest installs
          { id: 'anthropics/skills/weekly-lite', source: 'anthropics/skills', skillId: 'weekly-lite', name: 'weekly-lite', installs: 1200 },
          { id: 'obra/superpowers/standup', source: 'obra/superpowers', skillId: 'standup', name: 'standup', installs: 42100 },
          // Non-GitHub domain source should display installs cleanly without firing invalid GitHub request
          { id: 'open.feishu.cn/lark-weekly', source: 'open.feishu.cn', skillId: 'lark-weekly', name: 'lark-weekly', installs: 12500 }
        ],
        'custom-browser': [
          { id: 'obra/superpowers/browser-qa', source: 'obra/superpowers', skillId: 'browser-qa', name: 'browser-qa', installs: 18500 }
        ]
      },
      githubSearch: [
        {
          id: '1001',
          archived: false,
          followers: 4321,
          hl_name: 'fallback-org/<em>pdf</em>-agent',
          hl_trunc_description: 'Fallback GitHub repo for <em>PDF</em> extraction skills.',
          repo: { repository: { owner_login: 'fallback-org', name: 'pdf-agent', updated_at: '2026-12-30T10:00:00Z' } }
        }
      ]
    }
    const server = http.createServer((req, res) => {
      requests.push({ method: req.method, url: req.url, headers: { ...req.headers } })
      const url = new URL(req.url || '/', 'http://127.0.0.1')

      // skills.sh /api/search
      if (url.pathname === '/api/search') {
        if (state.skillsIndexMode === 'error') {
          res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ error: 'unavailable' }))
          return
        }
        const q = (url.searchParams.get('q') || '').trim()
        const skills = state.skillsSearch[q] ?? []
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ query: q, skills, count: skills.length }))
        return
      }

      // github.com /search JSON fallback
      if (url.pathname === '/search') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({
          payload: { blackbirdSearchRoute: { results: state.githubSearch } }
        }))
        return
      }

      // raw.githubusercontent.com /<owner>/<repo>/HEAD/<path>
      if (Object.prototype.hasOwnProperty.call(state.rawFiles, url.pathname)) {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end(state.rawFiles[url.pathname])
        return
      }

      // github.com /<owner>/<repo>/tree-list/HEAD
      const treeMatch = /^\/([^/]+\/[^/]+)\/tree-list\/HEAD$/.exec(url.pathname)
      if (treeMatch && state.treeLists[treeMatch[1]]) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ paths: state.treeLists[treeMatch[1]] }))
        return
      }

      // github.com /<owner>/<repo> HTML
      const match = /^\/([^/]+\/[^/]+)$/.exec(url.pathname)
      if (match) {
        if (state.githubMode === 'rate_limit') {
          res.writeHead(429, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end('<html><body>Too Many Requests</body></html>')
          return
        }
        const entry = state.repos[match[1]]
        if (req.method === 'GET' && entry) {
          const payload = {
            payload: {
              sidebarAbout: {
                description: entry.description ?? '',
                stargazerCount: entry.stargazerCount,
                stargazersPath: `/${match[1]}/stargazers`,
                repo: { isArchived: entry.isArchived }
              }
            }
          }
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(`<!doctype html><html><body><article>README decoy "stargazerCount":999999</article><script type="application/json" data-target="react-app.embeddedData">${JSON.stringify(payload)}</script></body></html>`)
          return
        }
      }
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end('<html><body>Not Found</body></html>')
    })
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        origin: `http://127.0.0.1:${port}`,
        requests,
        state,
        close: () => new Promise(r => server.close(r))
      })
    })
  })
}

test('S-10, R-14, A-35..A-38 / auto Star via github.com, auto similar skills via skills.sh + github.com/search fallback, 24h cache, private isolation', { timeout: 240000 }, async t => {
  const mock = await startMockUpstream()
  t.after(async () => { try { await mock.close() } catch {} })

  const home = mkdtempSync(join(tmpdir(), 'longe-skills-star-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const put = (rel, content) => {
    const file = join(home, rel)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
  }

  // 1. Public single-skill GitHub repo (.git/config)
  put('.claude/skills/weekly-skill/SKILL.md', '---\nname: 周报助手\ndescription: 整理每周工作提交。\n---\n# 周报助手\n\n按提交整理周报。\n')
  put('.claude/skills/weekly-skill/.git/config', '[remote "origin"]\n\turl = https://github.com/acme/weekly-skill.git\n')

  // 2. Public monorepo / collection skill (.skill-lock.json with skillPath)
  put('.agents/skills/pdf-skill/SKILL.md', '---\nname: PDF 工具\ndescription: 读取并整理 PDF 文档。\n---\n# PDF\n\n提取正文。\n')
  put('.agents/skills/.skill-lock.json', JSON.stringify({
    version: 1,
    skills: {
      'pdf-skill': { source: 'acme/skill-pack', sourceType: 'github', skillPath: 'skills/pdf/SKILL.md' }
    }
  }))

  // 3. Private / non-GitHub repo
  put('.codex/skills/internal-skill/SKILL.md', '---\nname: 内网部署\ndescription: 仅限内部环境。\n---\n# 内网部署\n\n按内部流程执行。\n')
  put('.codex/skills/internal-skill/.git/config', '[remote "origin"]\n\turl = https://gitlab.internal.corp/team/internal.git\n')

  // 4. Unrecorded source skill
  put('.codex/skills/plain-skill/SKILL.md', '---\nname: 手写模板\ndescription: 本机手写的通用模板。\n---\n# 手写模板\n\n无仓库来源。\n')

  const own = await begin(t, {
    extra: {
      HOME: home,
      LONGE_DEV_ORIGIN_MAP: `https://github.com=${mock.origin};https://raw.githubusercontent.com=${mock.origin};https://skills.sh=${mock.origin}`
    },
    samples: false
  })
  const page = own.page

  // Allow the dev loopback mock origin in Settings -> 应用管理 -> 开发者模式 -> 本机假服务回环来源
  await page.locator('#openSettings').click()
  await page.locator('#settingsPage button[data-tab="apps"]').click()
  const lbInput = page.locator('[data-setting-id="developer-loopback"] input.spLoopbackInput')
  await lbInput.waitFor()
  await lbInput.fill(mock.origin)
  await page.locator('[data-setting-id="developer-loopback"] button', { hasText: '允许' }).click()
  await page.locator('[data-setting-id="developer-loopback"] .relations', { hasText: mock.origin }).waitFor()
  await page.keyboard.press('Escape')

  // Launch Workbench so bundled skills app auto-installs, then open Skills Library
  await page.locator('#firstBundled').click()
  await bench(page).locator('#input').waitFor({ timeout: 60000 })
  await manage(page)
  await row(page, '技能库').getByRole('button', { name: '打开', exact: true }).click({ timeout: 30000 })
  await lib(page).locator('#count').filter({ hasText: /^\d+$/ }).waitFor()

  // A-35 & A-37: Scanning list & opening private skill MUST send 0 outbound requests (no private skill name leak!)
  await line(page, '周报助手').waitFor()
  await line(page, 'PDF 工具').waitFor()
  await pick(page, '内网部署')
  await fact(page, 'GitHub 仓库').filter({ hasText: '非公开或非 GitHub 仓库' }).waitFor()
  await similarBox(page).filter({ hasText: '非公开仓库默认不自动外发技能名' }).waitFor()
  assert.equal(mock.requests.length, 0, 'List scan and private skill detail must send zero outbound requests')

  // A-35 & A-38: Opening 周报助手 auto-fetches its own Star AND auto-discovers similar skills in the right companion pane!
  await pick(page, '周报助手')
  await fact(page, 'GitHub 仓库').filter({ hasText: '★ 1,234' }).waitFor()
  await similarBox(page).filter({ hasText: 'weekly-report' }).waitFor()
  await similarBox(page).filter({ hasText: '★ 214,145' }).waitFor()
  await similarBox(page).filter({ hasText: '★ 98,500' }).waitFor()
  await similarBox(page).filter({ hasText: 'Summarize git commits and PRs into a crisp team weekly report.' }).waitFor()
  await similarBox(page).filter({ hasText: 'Curated workflow skills for daily engineering standups.' }).waitFor()
  // Verify side-by-side layout on wide desktop viewport (#similarPane sits to the right of #sheet)
  const sheetRect = await lib(page).locator('#sheet').boundingBox()
  const paneRect = await similarBox(page).boundingBox()
  assert.ok(sheetRect && paneRect, 'Both #sheet and #similarPane should have layout boxes')
  assert.ok(paneRect.x >= sheetRect.x + sheetRect.width - 2, `Expected #similarPane beside #sheet (sheet right=${sheetRect.x + sheetRect.width}, pane x=${paneRect.x})`)
  const similarText = await similarBox(page).innerText()
  assert.ok(similarText.includes('260.9k 安装'), 'Should show compact install count from skills.sh')
  assert.ok(similarText.includes('lark-weekly'), 'Should include non-GitHub skill entry safely')
  assert.ok(!similarText.includes('weekly-self'), 'Should exclude current skill own repository')
  assert.ok(!similarText.includes('weekly-lite'), 'Should deduplicate multiple skills from same repo')
  const firstGh = mock.requests.find(r => r.url === '/acme/weekly-skill')
  assert.ok(firstGh)
  assert.equal(firstGh.headers['user-agent'], 'http-client/1.0')
  assert.equal(firstGh.headers.cookie, undefined)
  assert.ok(!mock.requests.some(r => r.url.includes('open.feishu.cn')), 'Must never request non-GitHub domain on github destination')

  // A-38: Clicking 「安装」 on standup (non-standard nested path) uses tree-list/HEAD fallback to preview, and 「返回」 cancels without writing
  const standupRow = similarBox(page).locator('.similarRow').filter({ hasText: 'standup' })
  await press(page, standupRow.getByRole('button', { name: '安装', exact: true }))
  await lib(page).locator('#sheet h2').filter({ hasText: /^standup$/ }).waitFor()
  await fact(page, 'GitHub 仓库').filter({ hasText: 'obra/superpowers / nested/team/standup/SKILL.md' }).waitFor()
  assert.ok(mock.requests.some(r => r.url === '/obra/superpowers/tree-list/HEAD'))
  await press(page, lib(page).locator('#bar').getByRole('button', { name: '返回', exact: true }))
  await lib(page).locator('#sheet h2').filter({ hasText: /^周报助手$/ }).waitFor()
  await lib(page).locator('#count').filter({ hasText: /^0$/ }).waitFor()

  // A-38: Clicking 「安装」 on weekly-report (> 14 KiB) previews SKILL.md, confirms install, switches to 技能库, and auto-binds anthropics/skills
  const weeklyRow = similarBox(page).locator('.similarRow').filter({ hasText: 'weekly-report' })
  await press(page, weeklyRow.getByRole('button', { name: '安装', exact: true }))
  await lib(page).locator('#sheet h2').filter({ hasText: /^weekly-report$/ }).waitFor()
  await fact(page, 'GitHub 仓库').filter({ hasText: 'anthropics/skills / skills/weekly-report/SKILL.md' }).waitFor()
  await press(page, lib(page).locator('#bar').getByRole('button', { name: '确认安装', exact: true }))
  await lib(page).locator('#count').filter({ hasText: /^1$/ }).waitFor()
  await lib(page).locator('#sheet h2').filter({ hasText: /^weekly-report$/ }).waitFor()
  await fact(page, 'GitHub 仓库').filter({ hasText: 'anthropics/skills' }).waitFor()
  await fact(page, 'GitHub 仓库').filter({ hasText: '★ 214,145' }).waitFor()

  // Switch back to 发现 tab for remaining checks
  await press(page, lib(page).locator('#tabDiscover'))
  await line(page, '周报助手').waitFor()
  await pick(page, '周报助手')
  await similarBox(page).locator('.similarRow').filter({ hasText: 'weekly-report' }).getByRole('button', { name: '查看已装', exact: true }).waitFor()

  // A-38: Opening PDF 工具 when skills.sh returns 0 matches automatically falls back to github.com/search!
  await pick(page, 'PDF 工具')
  await fact(page, 'GitHub 仓库').filter({ hasText: '所属仓库 ★ 8,900' }).waitFor()
  await similarBox(page).filter({ hasText: 'fallback-org/pdf-agent' }).waitFor()
  await similarBox(page).filter({ hasText: '★ 4,321' }).waitFor()
  assert.ok((await similarBox(page).innerText()).includes('Fallback GitHub repo for PDF extraction skills.'))
  assert.ok(mock.requests.some(r => r.url.startsWith('/search?')))

  // A-38: Custom keyword search re-queries skills.sh AND hits 24h local repoCache for obra/superpowers (0 extra GET /obra/superpowers!)
  const obraBefore = mock.requests.filter(r => r.url === '/obra/superpowers').length
  assert.equal(obraBefore, 1)
  const kwInput = similarBox(page).getByLabel('同类技能关键词')
  await kwInput.fill('custom-browser')
  await press(page, similarBox(page).getByRole('button', { name: '搜索', exact: true }))
  await similarBox(page).filter({ hasText: 'browser-qa' }).waitFor()
  await similarBox(page).filter({ hasText: '★ 98,500' }).waitFor()
  const obraAfter = mock.requests.filter(r => r.url === '/obra/superpowers').length
  assert.equal(obraAfter, 1, 'Similar candidate Star should reuse 24h local repoCache without duplicate GitHub request')

  // A-35: Switching back to 周报助手 hits local 24h cache + session query cache (0 extra requests for acme/weekly-skill)
  const weeklyBefore = mock.requests.filter(r => r.url === '/acme/weekly-skill').length
  await pick(page, '周报助手')
  await fact(page, 'GitHub 仓库').filter({ hasText: '★ 1,234' }).waitFor()
  assert.equal(mock.requests.filter(r => r.url === '/acme/weekly-skill').length, weeklyBefore)

  // A-35: Explicit 「刷新」 sends a fresh request and updates cached stars
  mock.state.repos['acme/weekly-skill'].stargazerCount = 1299
  await press(page, fact(page, 'GitHub 仓库').getByRole('button', { name: '刷新', exact: true }))
  await fact(page, 'GitHub 仓库').filter({ hasText: '★ 1,299' }).waitFor()
  assert.equal(mock.requests.filter(r => r.url === '/acme/weekly-skill').length, weeklyBefore + 1)

  // A-36: Rate limit 429 on refresh preserves cached Star and does not block local import
  mock.state.githubMode = 'rate_limit'
  await press(page, fact(page, 'GitHub 仓库').getByRole('button', { name: '刷新', exact: true }))
  await fact(page, 'GitHub 仓库').filter({ hasText: 'GitHub 暂时限流' }).waitFor()
  assert.ok((await fact(page, 'GitHub 仓库').innerText()).includes('★ 1,299'))
  assert.ok((await fact(page, 'GitHub 仓库').innerText()).includes('已保留上次缓存'))
  await press(page, lib(page).locator('#bar').getByRole('button', { name: '导入', exact: true }))
  await lib(page).locator('#note').filter({ hasText: '已收进技能库' }).waitFor()
  await lib(page).locator('#count').filter({ hasText: /^2$/ }).waitFor()

  // A-37: Manual binding rejects invalid URL, accepts valid https://github.com/<owner>/<repo>, AUTO-fetches Star, and unbind clears cache
  mock.state.githubMode = 'ok'
  await pick(page, '手写模板')
  await press(page, fact(page, 'GitHub 仓库').getByRole('button', { name: '关联 GitHub 仓库', exact: true }))
  const dlg = lib(page).locator('dialog[open]')
  await dlg.waitFor()
  const input = dlg.getByLabel('GitHub 仓库地址')
  await input.fill('https://gitlab.com/octocat/manual-skill')
  await dlg.getByRole('button', { name: '保存', exact: true }).click()
  await dlg.locator('.error').filter({ hasText: '规范的公开 GitHub 仓库地址' }).waitFor()

  await input.fill('https://github.com/octocat/manual-skill')
  await dlg.getByRole('button', { name: '保存', exact: true }).click()
  await dlg.waitFor({ state: 'hidden' })
  await fact(page, 'GitHub 仓库').filter({ hasText: 'octocat/manual-skill' }).waitFor()
  assert.ok((await fact(page, 'GitHub 仓库').innerText()).includes('手动关联'))
  await fact(page, 'GitHub 仓库').filter({ hasText: '★ 55' }).waitFor()
  assert.ok((await fact(page, 'GitHub 仓库').innerText()).includes('已归档'))

  await press(page, fact(page, 'GitHub 仓库').getByRole('button', { name: '解除关联', exact: true }))
  await fact(page, 'GitHub 仓库').filter({ hasText: '未记录仓库来源' }).waitFor()

  assert.deepEqual(own.outside, [])
  assert.deepEqual(own.errors, [])
})
