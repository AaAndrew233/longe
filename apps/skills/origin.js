// Skills R-14, D-135. Pure local origin display, manual public GitHub repository binding,
// automatic detail-view GitHub Star lookup directly from public https://github.com/<owner>/<repo>,
// and automatic similar-skill discovery via skills.sh with github.com/search fallback & 24h Star cache.
// Never sends any network request on app open or list scan, and never auto-sends private repo skill names.
const starNumber = new Intl.NumberFormat('en-US')
const cacheClock = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
const validRepoSlug = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/[A-Za-z0-9._-]{1,100}$/
const embeddedJsonScriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
const inFlightStarFetches = new Map()
const inFlightSimilarFetches = new Map()
const similarQueryCache = new Map()
const maxSimilarItems = 5
const fatalTransportErrors = new Set(['OFFLINE', 'NETWORK_CANCELLED', 'UNAUTHORIZED'])

const networkErrors = {
  NETWORK_RATE_LIMITED: '请求过于频繁，请稍后再试。',
  NETWORK_REDIRECT_REFUSED: '仓库地址已重定向，请检查或更新仓库地址。',
  NETWORK_RESPONSE_TOO_LARGE: '仓库主页内容过大，请稍后再试。',
  NETWORK_TIMEOUT: '连接超时，请稍后再试。',
  NETWORK_UNREACHABLE: '暂时连不上网络，请检查网络后再试。',
  NETWORK_PROXY_FAILED: '暂时连不上网络，请检查代理后再试。',
  NETWORK_CERT_INVALID: '证书校验未通过，请检查网络环境后再试。',
  NETWORK_CANCELLED: '本次查询已取消。',
  OFFLINE: '和 Longe 的连接断了，连上以后再试一次。'
}

function formatIsoDay(iso) {
  if (!iso) return ''
  const ts = Date.parse(iso)
  return Number.isFinite(ts) ? day(ts) : iso.slice(0, 10)
}

function formatCompactCount(n) {
  if (!Number.isFinite(n) || n < 0) return ''
  if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, '') + 'M'
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
  return String(n)
}

function stripHtmlText(raw) {
  if (typeof raw !== 'string') return ''
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function buildSimilarQuery(meta) {
  const name = typeof meta?.name === 'string' ? meta.name.trim() : ''
  const cleanedName = name.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (cleanedName.length >= 2) return cleanedName.slice(0, 64)
  const desc = typeof meta?.description === 'string' ? meta.description.trim() : ''
  const cleanedDesc = desc.replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim()
  return cleanedDesc.slice(0, 48)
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

function redrawUnlessEditingSimilar() {
  if (document.activeElement?.classList?.contains('similarInput')) return
  drawDetail()
}

function loadOrigin(mine, target, meta) {
  mine.originTarget = target
  if (meta) mine.skillMeta = meta
  ask('origin', target).then(origin => {
    if (view !== mine) return
    mine.origin = origin
    mine.starError = null
    if (origin?.kind === 'private') {
      mine.similarInput ??= ''
    } else if (origin?.kind !== 'bundled') {
      mine.similarInput ??= buildSimilarQuery(mine.skillMeta)
    }
    redrawUnlessEditingSimilar()
    if (origin?.kind === 'github' && !origin.cache?.fresh) {
      fetchGitHubStars(mine)
    }
    // Auto-discover similar skills for public / unrecorded skills only; never auto-send private skill names.
    if (origin && origin.kind !== 'private' && origin.kind !== 'bundled') {
      const q = (mine.similarInput || '').trim()
      if (q) searchSimilarSkills(mine, q)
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

function getOrStartRepoStarFetch(repo) {
  const key = repo.toLowerCase()
  let pending = inFlightStarFetches.get(key)
  if (!pending) {
    pending = fetchRepoStarsOnce(repo).catch(error => ({
      code: error?.message,
      error: networkErrors[error?.message] ?? '暂时查不到 Star，请稍后再试。'
    })).finally(() => {
      if (inFlightStarFetches.get(key) === pending) inFlightStarFetches.delete(key)
    })
    inFlightStarFetches.set(key, pending)
  }
  return pending
}

async function fetchGitHubStars(mine) {
  const origin = mine?.origin
  if (!origin || origin.kind !== 'github' || mine.starLoading) return
  const repo = origin.repo
  if (typeof repo !== 'string' || !validRepoSlug.test(repo)) return

  mine.starLoading = true
  mine.starError = null
  if (view === mine) redrawUnlessEditingSimilar()

  const keepNote = () => origin.cache ? '已保留上次缓存。' : ''
  try {
    const result = await getOrStartRepoStarFetch(repo)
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
    if (view === mine && !Longe.signal.aborted) redrawUnlessEditingSimilar()
  }
}

// ---- Similar skills discovery (skills.sh primary + github.com/search fallback + 24h Star cache) ----

function normalizeSkillsShItems(data, currentRepoLower) {
  const raw = Array.isArray(data?.skills) ? data.skills : []
  const bySource = new Map()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const source = typeof entry.source === 'string' ? entry.source.trim() : ''
    const name = typeof entry.name === 'string' && entry.name.trim()
      ? entry.name.trim()
      : (typeof entry.skillId === 'string' ? entry.skillId.trim() : '')
    if (!source || !name) continue
    const sourceLower = source.toLowerCase()
    if (currentRepoLower && sourceLower === currentRepoLower) continue
    const isGitHub = validRepoSlug.test(source)
    const installs = Number.isSafeInteger(entry.installs) && entry.installs >= 0 ? entry.installs : null
    const existing = bySource.get(sourceLower)
    if (existing && (existing.installs ?? -1) >= (installs ?? -1)) continue
    bySource.set(sourceLower, {
      key: sourceLower + '/' + name.toLowerCase(),
      name,
      repo: isGitHub ? source : null,
      sourceLabel: source,
      installs,
      stars: null,
      starLoading: isGitHub,
      archived: false,
      updatedAt: null,
      description: null,
      via: 'skills.sh'
    })
  }
  return Array.from(bySource.values())
    .sort((a, b) => (b.installs ?? -1) - (a.installs ?? -1))
    .slice(0, maxSimilarItems)
}

function normalizeGitHubSearchItems(data, currentRepoLower) {
  const raw = data?.payload?.blackbirdSearchRoute?.results
  if (!Array.isArray(raw)) return []
  const out = []
  const seen = new Set()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const owner = entry.repo?.repository?.owner_login
    const name = entry.repo?.repository?.name
    const fallbackSlug = stripHtmlText(entry.hl_name || '')
    const repo = (typeof owner === 'string' && typeof name === 'string' && owner && name)
      ? owner + '/' + name
      : fallbackSlug
    if (!validRepoSlug.test(repo)) continue
    const lower = repo.toLowerCase()
    if (seen.has(lower) || (currentRepoLower && lower === currentRepoLower)) continue
    seen.add(lower)
    const stars = Number.isSafeInteger(entry.followers) && entry.followers >= 0 ? entry.followers : null
    const updatedAt = typeof entry.repo?.repository?.updated_at === 'string' ? entry.repo.repository.updated_at : null
    const archived = entry.archived === true
    const description = stripHtmlText(entry.hl_trunc_description || '')
    out.push({
      key: lower,
      name: repo.split('/')[1] || repo,
      repo,
      sourceLabel: repo,
      installs: null,
      stars,
      starLoading: false,
      archived,
      updatedAt,
      description: description || null,
      via: 'github'
    })
    if (out.length >= maxSimilarItems) break
  }
  return out
}

async function querySimilarRemote(query, currentRepoLower) {
  let primaryError = null
  try {
    const res = await Longe.request('skills_index', {
      path: '/api/search',
      query: { q: query, limit: '16' },
      method: 'GET'
    })
    if (Longe.signal.aborted) return { aborted: true }
    if (res.status === 200) {
      let data = null
      try { data = JSON.parse(res.body) } catch {}
      const items = normalizeSkillsShItems(data, currentRepoLower)
      if (items.length > 0) return { items, via: 'skills.sh' }
    } else {
      primaryError = 'HTTP ' + res.status
    }
  } catch (error) {
    if (Longe.signal.aborted || fatalTransportErrors.has(error?.message)) {
      return { aborted: error?.message === 'NETWORK_CANCELLED', error: networkErrors[error?.message] ?? '暂时查不到同类推荐，请稍后再试。' }
    }
    primaryError = networkErrors[error?.message] ?? '无法连接推荐索引'
  }

  // Fallback to github.com/search JSON (same read-only https://github.com origin, no api.github.com limit).
  try {
    const ghRes = await Longe.request('github', {
      path: '/search',
      query: { q: query + ' skill', type: 'repositories', s: 'stars', o: 'desc' },
      method: 'GET'
    })
    if (Longe.signal.aborted) return { aborted: true }
    if (ghRes.status === 200) {
      let data = null
      try { data = JSON.parse(ghRes.body) } catch {}
      const items = normalizeGitHubSearchItems(data, currentRepoLower)
      // Persist returned GitHub repo Stars into the shared 24h local cache in background.
      for (const item of items) {
        if (item.repo && Number.isSafeInteger(item.stars)) {
          ask('saveRepoMeta', {
            repo: item.repo,
            stars: item.stars,
            updatedAt: item.updatedAt,
            archived: item.archived
          }).catch(() => {})
        }
      }
      return { items, via: 'github' }
    }
    return { error: primaryError ? '暂时查不到同类推荐，请稍后再试。' : '推荐检索返回异常（HTTP ' + ghRes.status + '），请稍后再试。' }
  } catch (error) {
    const msg = networkErrors[error?.message]
    return { aborted: error?.message === 'NETWORK_CANCELLED', error: msg ?? '暂时查不到同类推荐，请稍后再试。' }
  }
}

async function enrichSimilarStars(mine, searchSeq, items) {
  const githubItems = items.filter(item => item.repo && !Number.isSafeInteger(item.stars))
  if (githubItems.length === 0) return
  const uniqueRepos = Array.from(new Set(githubItems.map(item => item.repo)))

  let cachedMap = {}
  try {
    const reply = await ask('repoCache', { repos: uniqueRepos })
    cachedMap = reply?.caches ?? {}
  } catch { return }
  if (Longe.signal.aborted || view !== mine || mine.similarSeq !== searchSeq) return

  const missingRepos = []
  for (const item of githubItems) {
    const cached = cachedMap[item.repo.toLowerCase()]
    if (cached?.fresh) {
      item.stars = cached.stars
      item.archived = cached.archived === true
      item.starLoading = false
    } else {
      if (cached) {
        item.stars = cached.stars
        item.archived = cached.archived === true
      }
      if (!missingRepos.includes(item.repo)) missingRepos.push(item.repo)
    }
  }
  updateSimilarDisplay(mine)

  // Fetch uncached GitHub repo Stars with bounded concurrency (2) reusing shared inFlightStarFetches & 24h cache.
  let cursor = 0
  let stopEarly = false
  const workerCount = Math.min(2, missingRepos.length)
  const runWorker = async () => {
    while (!stopEarly && cursor < missingRepos.length) {
      if (Longe.signal.aborted || view !== mine || mine.similarSeq !== searchSeq) return
      const repo = missingRepos[cursor++]
      const result = await getOrStartRepoStarFetch(repo)
      if (Longe.signal.aborted || view !== mine || mine.similarSeq !== searchSeq) return
      if (result?.aborted || fatalTransportErrors.has(result?.code)) {
        stopEarly = true
        for (const item of githubItems) item.starLoading = false
        updateSimilarDisplay(mine)
        return
      }
      const lower = repo.toLowerCase()
      for (const item of githubItems) {
        if (item.repo.toLowerCase() !== lower) continue
        if (result?.cache) {
          item.stars = result.cache.stars
          item.archived = result.cache.archived === true
        }
        item.starLoading = false
      }
      updateSimilarDisplay(mine)
    }
  }
  await Promise.all(Array.from({ length: workerCount }, runWorker))
}

function updateSimilarDisplay(mine) {
  if (view !== mine || Longe.signal.aborted) return
  if (document.activeElement?.classList?.contains('similarInput')) {
    const items = mine.similar?.items ?? []
    for (const item of items) {
      const slot = document.querySelector('[data-similar-star="' + CSS.escape(item.key) + '"]')
      if (!slot) continue
      if (Number.isSafeInteger(item.stars)) {
        slot.textContent = '★ ' + starNumber.format(item.stars)
      } else if (item.starLoading) {
        slot.textContent = '★ …'
      } else {
        slot.textContent = ''
      }
    }
    return
  }
  drawDetail()
}

async function searchSimilarSkills(mine, rawQuery, options = {}) {
  const query = (rawQuery ?? '').trim().slice(0, 80)
  if (!query) return
  mine.similarInput = query
  const currentRepoLower = mine.origin?.kind === 'github' && typeof mine.origin.repo === 'string'
    ? mine.origin.repo.toLowerCase()
    : ''
  const cacheKey = query.toLowerCase() + '|' + currentRepoLower
  const searchSeq = (mine.similarSeq ?? 0) + 1
  mine.similarSeq = searchSeq

  if (!options.force && similarQueryCache.has(cacheKey)) {
    const cached = similarQueryCache.get(cacheKey)
    const cloned = cached.items.map(item => ({ ...item, starLoading: !!item.repo && !Number.isSafeInteger(item.stars) }))
    mine.similar = { query, via: cached.via, items: cloned, loading: false, error: null }
    if (view === mine) redrawUnlessEditingSimilar()
    enrichSimilarStars(mine, searchSeq, cloned)
    return
  }

  mine.similar = { query, via: null, items: [], loading: true, error: null }
  if (view === mine) redrawUnlessEditingSimilar()

  let pending = !options.force ? inFlightSimilarFetches.get(cacheKey) : null
  if (!pending) {
    pending = querySimilarRemote(query, currentRepoLower).finally(() => {
      if (inFlightSimilarFetches.get(cacheKey) === pending) inFlightSimilarFetches.delete(cacheKey)
    })
    inFlightSimilarFetches.set(cacheKey, pending)
  }
  const result = await pending
  if (Longe.signal.aborted || result?.aborted) return
  if (view !== mine || mine.similarSeq !== searchSeq) return

  if (result.error) {
    mine.similar = { query, via: null, items: [], loading: false, error: result.error }
    redrawUnlessEditingSimilar()
    return
  }

  const items = result.items.map(item => ({ ...item }))
  similarQueryCache.set(cacheKey, { via: result.via, items: items.map(item => ({ ...item })) })
  if (similarQueryCache.size > 64) {
    const oldest = similarQueryCache.keys().next().value
    if (oldest !== undefined) similarQueryCache.delete(oldest)
  }

  mine.similar = { query, via: result.via, items, loading: false, error: null }
  redrawUnlessEditingSimilar()
  await enrichSimilarStars(mine, searchSeq, items)
  // Keep stars in session cache once enriched.
  if (view === mine && mine.similarSeq === searchSeq && similarQueryCache.has(cacheKey)) {
    similarQueryCache.set(cacheKey, { via: result.via, items: items.map(item => ({ ...item })) })
  }
}

function similarSection(mine) {
  const origin = mine?.origin
  if (!origin || origin.kind === 'bundled') return null

  const currentCache = origin.kind === 'github' ? origin.cache : null
  const currentStarBadge = currentCache
    ? el('span', { class: 'repoTag similarCurrent' },
        (origin.collection ? '当前所属仓库 ★ ' : '当前 ★ ') + starNumber.format(currentCache.stars))
    : null

  const input = el('input', {
    class: 'similarInput',
    type: 'text',
    maxlength: '80',
    placeholder: origin.kind === 'private' ? '输入通用关键词搜索同类' : '调整同类搜索关键词',
    'aria-label': '同类技能关键词',
    spellcheck: 'false',
    autocomplete: 'off'
  })
  input.value = mine.similarInput ?? ''
  input.oninput = () => { mine.similarInput = input.value }
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault()
      const q = input.value.trim()
      if (q) searchSimilarSkills(mine, q, { force: true })
    }
  }

  const searchBtn = button(
    mine.similar?.loading ? '搜索中…' : '搜索',
    () => {
      const q = input.value.trim()
      if (q) searchSimilarSkills(mine, q, { force: true })
    },
    'side repoBtn',
    'searchSimilar'
  )
  searchBtn.disabled = !!mine.similar?.loading

  let body = null
  const state = mine.similar
  if (!state && origin.kind === 'private') {
    body = el('p', { class: 'similarHint' }, '非公开仓库默认不自动外发技能名。如需对比同类公开技能，可手动输入通用关键词搜索。')
  } else if (!state || state.loading) {
    body = el('p', { class: 'similarHint' }, '正在查找同类公开技能…')
  } else if (state.error) {
    body = el('p', { class: 'repoError', role: 'status' }, state.error)
  } else if (state.items.length === 0) {
    body = el('p', { class: 'similarHint' }, '未找到匹配的同类公开技能，可换个英文或更简洁的关键词试试。')
  } else {
    body = el('ul', { class: 'similarList', 'aria-label': '同类推荐技能' },
      ...state.items.map(item => {
        const starText = Number.isSafeInteger(item.stars)
          ? '★ ' + starNumber.format(item.stars)
          : (item.starLoading ? '★ …' : '')
        const starEl = item.repo
          ? el('span', { class: 'repoStars', 'data-similar-star': item.key }, starText)
          : null
        const installsEl = Number.isSafeInteger(item.installs)
          ? el('span', { class: 'repoTag' }, formatCompactCount(item.installs) + ' 安装')
          : null
        return el('li', { class: 'similarRow' },
          el('div', { class: 'similarInfo' },
            el('div', { class: 'similarTitle' },
              el('b', null, item.name),
              item.archived && el('span', { class: 'repoTag' }, '已归档')),
            el('code', null, item.sourceLabel),
            item.description && el('small', null, item.description)),
          el('div', { class: 'similarMetrics' }, starEl, installsEl))
      }))
  }

  const viaLabel = state?.via === 'skills.sh'
    ? '来自 skills.sh · Star 来自 GitHub'
    : (state?.via === 'github' ? '来自 GitHub 公开仓库搜索' : null)

  return el('section', { class: 'similar', 'aria-label': '同类推荐' },
    el('div', { class: 'similarHead' },
      el('h3', null, '同类推荐'),
      currentStarBadge,
      viaLabel && el('span', { class: 'repoMeta similarVia' }, viaLabel)),
    el('div', { class: 'similarForm' }, input, searchBtn),
    body)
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
          const q = (mine.similarInput || '').trim()
          if (q) searchSimilarSkills(mine, q)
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
