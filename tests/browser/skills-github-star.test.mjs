import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { begin, bench, manage, press as meet, row } from './apps-harness.mjs'

// S-10, R-14, A-35..A-37 (D-135). Real Chromium E2E over real Host, signed bundled ai.longe.skills,
// Host-proxied window.Longe.request('github', ...) mapped via LONGE_DEV_ORIGIN_MAP to a local mock GitHub server.
const lib = page => page.frameLocator('#surface .appPane:not([hidden]) iframe[title="技能库"]')
const press = (page, target) => meet(page, target, 12)
const line = (page, name) => lib(page).locator('#rows .row').filter({ has: page.locator('.pick b', { hasText: new RegExp('^' + name + '$') }) })
const pick = async (page, name) => {
  await press(page, line(page, name).locator('.pick'))
  await lib(page).locator('#sheet h2').filter({ hasText: new RegExp('^' + name + '$') }).waitFor()
}
const fact = (page, label) => lib(page).locator('#sheet dt', { hasText: new RegExp('^' + label + '$') }).locator('xpath=following-sibling::dd[1]')

function startMockGitHub() {
  return new Promise(resolve => {
    const requests = []
    const state = {
      apiMode: 'ok',
      webMode: 'ok',
      repos: {
        'acme/weekly-skill': { full_name: 'acme/weekly-skill', stargazers_count: 1234, pushed_at: '2026-12-20T10:00:00Z', archived: false },
        'acme/skill-pack': { full_name: 'acme/skill-pack', stargazers_count: 8900, pushed_at: '2026-12-28T08:00:00Z', archived: false },
        'octocat/manual-skill': { full_name: 'octocat/manual-skill', stargazers_count: 55, pushed_at: '2026-11-15T12:00:00Z', archived: true }
      }
    }
    const server = http.createServer((req, res) => {
      requests.push({ method: req.method, url: req.url, headers: { ...req.headers } })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const apiMatch = /^\/repos\/([^/]+\/[^/]+)$/.exec(url.pathname)
      if (apiMatch) {
        if (state.apiMode === 'rate_limit') {
          res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '60' })
          res.end(JSON.stringify({ message: 'API rate limit exceeded' }))
          return
        }
        if (req.method === 'GET' && state.repos[apiMatch[1]]) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify(state.repos[apiMatch[1]]))
          return
        }
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ message: 'Not Found' }))
        return
      }
      const webMatch = /^\/([^/]+\/[^/]+)$/.exec(url.pathname)
      if (webMatch) {
        if (state.webMode === 'rate_limit') {
          res.writeHead(429, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end('<html><body>Too Many Requests</body></html>')
          return
        }
        const entry = state.repos[webMatch[1]]
        if (req.method === 'GET' && entry) {
          const payload = {
            payload: {
              sidebarAbout: {
                stargazerCount: entry.stargazers_count,
                stargazersPath: `/${webMatch[1]}/stargazers`,
                repo: { isArchived: entry.archived }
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

test('S-10, R-14, A-35..A-37 / local source detection, on-demand GitHub Star lookup, 24h cache, rate-limit fallback, manual binding, private isolation', { timeout: 240000 }, async t => {
  const mock = await startMockGitHub()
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
      LONGE_DEV_ORIGIN_MAP: `https://api.github.com=${mock.origin};https://github.com=${mock.origin}`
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

  // A-35: Scanning & opening all 4 skill details MUST send 0 outbound GitHub requests!
  await line(page, '周报助手').waitFor()
  await pick(page, '周报助手')
  await fact(page, 'GitHub 仓库').filter({ hasText: 'acme/weekly-skill' }).waitFor()
  await pick(page, 'PDF 工具')
  await fact(page, 'GitHub 仓库').filter({ hasText: 'acme/skill-pack' }).waitFor()
  assert.ok((await fact(page, 'GitHub 仓库').innerText()).includes('合集仓库'))
  await pick(page, '内网部署')
  await fact(page, 'GitHub 仓库').filter({ hasText: '非公开或非 GitHub 仓库' }).waitFor()
  assert.equal(await fact(page, 'GitHub 仓库').getByRole('button', { name: '查看 Star' }).count(), 0)
  await pick(page, '手写模板')
  await fact(page, 'GitHub 仓库').filter({ hasText: '未记录仓库来源' }).waitFor()
  assert.equal(mock.requests.length, 0, 'Opening app, scanning, and inspecting all skills must send zero outbound requests')

  // A-35: Click 「查看 Star」 on single-skill repo -> 1 exact GET request with identity-free User-Agent
  await pick(page, '周报助手')
  await press(page, fact(page, 'GitHub 仓库').getByRole('button', { name: '查看 Star', exact: true }))
  await fact(page, 'GitHub 仓库').filter({ hasText: '★ 1,234' }).waitFor()
  assert.equal(mock.requests.length, 1)
  assert.equal(mock.requests[0].method, 'GET')
  assert.equal(mock.requests[0].url, '/repos/acme/weekly-skill')
  assert.equal(mock.requests[0].headers['user-agent'], 'http-client/1.0')
  assert.equal(mock.requests[0].headers.cookie, undefined)
  assert.ok(!Object.keys(mock.requests[0].headers).some(k => k.startsWith('x-longe')))

  // A-35: Click 「查看 Star」 on monorepo skill -> labeled 「所属仓库 ★」
  await pick(page, 'PDF 工具')
  await press(page, fact(page, 'GitHub 仓库').getByRole('button', { name: '查看 Star', exact: true }))
  await fact(page, 'GitHub 仓库').filter({ hasText: '所属仓库 ★ 8,900' }).waitFor()
  assert.equal(mock.requests.length, 2)

  // A-35: Switching back to 周报助手 hits local 24h cache with 0 extra requests
  await pick(page, '周报助手')
  await fact(page, 'GitHub 仓库').filter({ hasText: '★ 1,234' }).waitFor()
  assert.equal(mock.requests.length, 2)

  // A-35: Explicit 「刷新」 sends a fresh request and updates cached stars
  mock.state.repos['acme/weekly-skill'].stargazers_count = 1299
  await press(page, fact(page, 'GitHub 仓库').getByRole('button', { name: '刷新', exact: true }))
  await fact(page, 'GitHub 仓库').filter({ hasText: '★ 1,299' }).waitFor()
  assert.equal(mock.requests.length, 3)

  // A-36: When api.github.com returns 403 rate limit, automatically fall back to github.com HTML and ignore README decoy!
  mock.state.apiMode = 'rate_limit'
  mock.state.webMode = 'ok'
  mock.state.repos['acme/weekly-skill'].stargazers_count = 1350
  await press(page, fact(page, 'GitHub 仓库').getByRole('button', { name: '刷新', exact: true }))
  await fact(page, 'GitHub 仓库').filter({ hasText: '★ 1,350' }).waitFor()
  assert.equal(mock.requests.length, 5)
  assert.equal(mock.requests[3].url, '/repos/acme/weekly-skill')
  assert.equal(mock.requests[4].url, '/acme/weekly-skill')

  // A-36: When BOTH api.github.com (403) and github.com (429) are rate-limited, preserve cached Star and keep local import working
  mock.state.apiMode = 'rate_limit'
  mock.state.webMode = 'rate_limit'
  await press(page, fact(page, 'GitHub 仓库').getByRole('button', { name: '刷新', exact: true }))
  await fact(page, 'GitHub 仓库').filter({ hasText: 'GitHub 已限流' }).waitFor()
  assert.ok((await fact(page, 'GitHub 仓库').innerText()).includes('★ 1,350'))
  assert.ok((await fact(page, 'GitHub 仓库').innerText()).includes('已保留上次缓存'))
  // Local import still works normally under rate limit!
  await press(page, lib(page).locator('#bar').getByRole('button', { name: '导入', exact: true }))
  await lib(page).locator('#note').filter({ hasText: '已收进技能库' }).waitFor()
  await lib(page).locator('#count').filter({ hasText: /^1$/ }).waitFor()

  // A-37: Manual binding rejects invalid URL, accepts valid https://github.com/<owner>/<repo>, fetches Star, and unbind clears cache
  mock.state.apiMode = 'ok'
  mock.state.webMode = 'ok'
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

  await press(page, fact(page, 'GitHub 仓库').getByRole('button', { name: '查看 Star', exact: true }))
  await fact(page, 'GitHub 仓库').filter({ hasText: '★ 55' }).waitFor()
  assert.ok((await fact(page, 'GitHub 仓库').innerText()).includes('已归档'))

  await press(page, fact(page, 'GitHub 仓库').getByRole('button', { name: '解除关联', exact: true }))
  await fact(page, 'GitHub 仓库').filter({ hasText: '未记录仓库来源' }).waitFor()

  assert.deepEqual(own.outside, [])
  assert.deepEqual(own.errors, [])
})
