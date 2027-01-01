// Skills R-14, D-135. Pure local origin display, manual public GitHub repository binding,
// and automatic detail-view GitHub Star lookup directly from public https://github.com/<owner>/<repo>
// over Host-proxied window.Longe.request('github', ...) without using rate-limited api.github.com.
// Never sends any network request on app open or list scan; deduplicates concurrent fetches per repo.
const starNumber = new Intl.NumberFormat('en-US')
const cacheClock = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
const validRepoSlug = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/[A-Za-z0-9._-]{1,100}$/
const embeddedJsonScriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
const inFlightStarFetches = new Map()

const networkErrors = {
  NETWORK_RATE_LIMITED: '请求过于频繁，请稍后再试。',
  NETWORK_REDIRECT_REFUSED: '仓库地址已重定向，请检查或更新仓库地址。',
  NETWORK_RESPONSE_TOO_LARGE: '仓库主页内容过大，请稍后再试。',
  NETWORK_TIMEOUT: '连接 GitHub 超时，请稍后再试。',
  NETWORK_UNREACHABLE: '暂时连不上 GitHub，请检查网络后再试。',
  NETWORK_PROXY_FAILED: '暂时连不上 GitHub，请检查网络代理后再试。',
  NETWORK_CERT_INVALID: 'GitHub 证书校验未通过，请检查网络环境后再试。',
  NETWORK_CANCELLED: '本次查询已取消。',
  OFFLINE: '和 Longe 的连接断了，连上以后再试一次。'
}

function formatIsoDay(iso) {
  if (!iso) return ''
  const ts = Date.parse(iso)
  return Number.isFinite(ts) ? day(ts) : iso.slice(0, 10)
}

// Pure-text parser for public GitHub repository HTML (never uses innerHTML or DOM execution).
function parseGitHubWebRepo(html, repo) {
  if (typeof html !== 'string' || !html) return null
  const expectedStargazersPath = '/' + repo.toLowerCase() + '/stargazers'
  let fallbackCandidate = null

  embeddedJsonScriptRe.lastIndex = 0
  let match
  while ((match = embeddedJsonScriptRe.exec(html)) !== null) {
    const attrs = match[1] || ''
    if (!/\btype\s*=\s*["']application\/json["']/i.test(attrs)) continue
    const body = match[2]
    if (!body || !body.includes('stargazerCount')) continue
    let doc = null
    try { doc = JSON.parse(body) } catch { continue }
    const sidebar = doc?.payload?.sidebarAbout
      ?? doc?.payload?.codeViewRepoRoute?.overview?.sidebarAboutData
    if (!sidebar || !Number.isSafeInteger(sidebar.stargazerCount) || sidebar.stargazerCount < 0) continue
    if (typeof sidebar.stargazersPath === 'string' && sidebar.stargazersPath.toLowerCase() !== expectedStargazersPath) {
      continue
    }
    const archived = sidebar.repo?.isArchived === true
      || doc?.payload?.codeViewLayoutRoute?.repo?.isArchived === true
    const parsed = { stars: sidebar.stargazerCount, updatedAt: null, archived }
    if (/\bdata-target\s*=\s*["']react-app\.embeddedData["']/i.test(attrs)) {
      return parsed
    }
    fallbackCandidate ??= parsed
  }
  if (fallbackCandidate) return fallbackCandidate

  // Secondary fallback for classic GitHub HTML star counter attribute.
  const counterTag = html.match(/<[^>]*\bid=["']repo-stars-counter-star["'][^>]*>/i)?.[0]
  if (counterTag) {
    const title = counterTag.match(/\btitle=["']([0-9,]+)["']/i)?.[1]
    if (title) {
      const stars = Number.parseInt(title.replace(/,/g, ''), 10)
      if (Number.isSafeInteger(stars) && stars >= 0) {
        const archived = html.includes('This repository has been archived by the owner')
        return { stars, updatedAt: null, archived }
      }
    }
  }
  return null
}

function loadOrigin(mine, target) {
  mine.originTarget = target
  ask('origin', target).then(origin => {
    if (view !== mine) return
    mine.origin = origin
    mine.starError = null
    drawDetail()
    if (origin?.kind === 'github' && !origin.cache?.fresh) {
      fetchGitHubStars(mine)
    }
  }).catch(() => {
    // Source metadata is auxiliary; never block reading or managing the skill.
  })
}

function originFacts(mine) {
  const origin = mine?.origin
  if (!origin || origin.kind === 'bundled') return []

  if (origin.kind === 'private') {
    return fact('GitHub 仓库', el('div', { class: 'repoOrigin' },
      el('div', { class: 'repoRow' }, el('span', { class: 'repoMuted' }, '非公开或非 GitHub 仓库'))))
  }

  if (origin.kind === 'none') {
    const bindBtn = button('关联 GitHub 仓库', () => openBindRepoDialog(mine), 'side repoBtn', 'bindRepo')
    return fact('GitHub 仓库', el('div', { class: 'repoOrigin' },
      el('div', { class: 'repoRow' }, el('span', { class: 'repoMuted' }, '未记录仓库来源'), bindBtn)))
  }

  if (origin.kind === 'github') {
    const cache = origin.cache
    const starText = cache
      ? (origin.collection ? '所属仓库 ★ ' : '★ ') + starNumber.format(cache.stars)
      : null
    const showAction = !!mine.starLoading || !!cache || !!mine.starError
    const fetchLabel = mine.starLoading ? '获取中…' : (cache ? '刷新' : '重试')
    const fetchBtn = showAction
      ? button(fetchLabel, () => fetchGitHubStars(mine), 'side repoBtn', 'fetchStars')
      : null
    if (fetchBtn) fetchBtn.disabled = !!mine.starLoading

    const unbindBtn = origin.manual
      ? button('解除关联', () => unbindGitHubRepo(mine), 'quiet repoBtn', 'unbindRepo')
      : null
    if (unbindBtn) unbindBtn.disabled = !!mine.starLoading

    const metaParts = []
    if (cache?.updatedAt) metaParts.push('最近更新 ' + formatIsoDay(cache.updatedAt))
    if (cache?.cachedAt) metaParts.push('缓存于 ' + cacheClock.format(cache.cachedAt) + (cache.fresh ? '' : '（已过期）'))

    return fact('GitHub 仓库', el('div', { class: 'repoOrigin' },
      el('div', { class: 'repoRow' },
        el('code', null, origin.repo),
        origin.collection && el('span', { class: 'repoTag' }, '合集仓库'),
        origin.manual && el('span', { class: 'repoTag' }, '手动关联'),
        starText && el('span', { class: 'repoStars' }, starText),
        cache?.archived && el('span', { class: 'repoTag' }, '已归档'),
        fetchBtn,
        unbindBtn),
      metaParts.length > 0 && el('div', { class: 'repoMeta' }, metaParts.join(' · ')),
      mine.starError && el('p', { class: 'repoError', role: 'status' }, mine.starError)))
  }

  return []
}

async function fetchRepoStarsOnce(repo) {
  const res = await Longe.request('github', { path: '/' + repo, method: 'GET' })
  if (Longe.signal.aborted) return { aborted: true }
  if (res.status === 200) {
    const parsed = parseGitHubWebRepo(res.body, repo)
    if (!parsed) return { error: '无法解析 GitHub 仓库页面中的 Star 信息，请稍后再试。' }
    const saved = await ask('saveRepoMeta', {
      repo,
      stars: parsed.stars,
      updatedAt: parsed.updatedAt,
      archived: parsed.archived
    })
    return { cache: saved.cache }
  }
  if (res.status === 404) return { error: '未找到该公开仓库，可能为私有仓库或地址有误。' }
  if (res.status === 403 || res.status === 429) return { error: 'GitHub 暂时限流，请稍后再试。' }
  return { error: 'GitHub 返回了异常状态（HTTP ' + res.status + '），请稍后再试。' }
}

async function fetchGitHubStars(mine) {
  const origin = mine?.origin
  if (!origin || origin.kind !== 'github' || mine.starLoading) return
  const repo = origin.repo
  if (typeof repo !== 'string' || !validRepoSlug.test(repo)) return

  mine.starLoading = true
  mine.starError = null
  if (view === mine) drawDetail()

  const keepNote = () => origin.cache ? '已保留上次缓存。' : ''
  const key = repo.toLowerCase()
  let pending = inFlightStarFetches.get(key)
  if (!pending) {
    pending = fetchRepoStarsOnce(repo).catch(error => ({
      error: networkErrors[error?.message] ?? '暂时查不到 Star，请稍后再试。'
    })).finally(() => {
      if (inFlightStarFetches.get(key) === pending) inFlightStarFetches.delete(key)
    })
    inFlightStarFetches.set(key, pending)
  }

  try {
    const result = await pending
    if (Longe.signal.aborted || result?.aborted) return
    if (view !== mine || mine.origin?.repo !== repo) return
    if (result?.cache) {
      mine.origin = { ...mine.origin, cache: result.cache }
      mine.starError = null
    } else if (result?.error) {
      mine.starError = result.error + keepNote()
    }
  } finally {
    mine.starLoading = false
    if (view === mine && !Longe.signal.aborted) drawDetail()
  }
}

function openBindRepoDialog(mine) {
  if (changing || !mine?.originTarget) return
  const { fields, apply, message } = dialog(
    '关联 GitHub 仓库',
    '输入规范的公开仓库地址（例如 https://github.com/owner/repo）。保存后会自动查询该仓库的 Star 并缓存 24 小时。',
    '保存',
    async () => {
      const updated = await ask('bindRepo', { ...mine.originTarget, url: input.value.trim() })
      return () => {
        if (view === mine) {
          mine.origin = updated
          mine.starError = null
          drawDetail()
          if (updated?.kind === 'github' && !updated.cache?.fresh) {
            fetchGitHubStars(mine)
          }
        }
        say('已关联 GitHub 仓库 ' + updated.repo + '。')
      }
    }
  )
  const input = el('input', {
    type: 'url',
    maxlength: '256',
    placeholder: 'https://github.com/owner/repo',
    spellcheck: 'false',
    autocomplete: 'off',
    'aria-label': 'GitHub 仓库地址'
  })
  const update = () => {
    apply.disabled = !input.value.trim()
    message.replaceChildren()
  }
  apply.disabled = true
  input.oninput = update
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing && !apply.disabled) {
      event.preventDefault()
      apply.click()
    }
  }
  fields.append(el('label', null, '公开仓库地址', input))
  input.focus()
}

async function unbindGitHubRepo(mine) {
  if (changing || !mine?.originTarget || mine.starLoading) return
  changing = true
  try {
    const updated = await ask('bindRepo', { ...mine.originTarget, url: '' })
    if (view === mine) {
      mine.origin = updated
      mine.starError = null
      drawDetail()
    }
    say('已解除 GitHub 仓库关联并清空本地缓存。')
  } catch (error) {
    say(why(error), { stay: true })
  } finally {
    changing = false
  }
}
