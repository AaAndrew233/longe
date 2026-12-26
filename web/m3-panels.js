// S-28 / R-61 (#46) & S-22 / R-14 / R-62 (#47). Trusted Host dialogs launched from the built-in
// Help & Tutorial reader. Zero model calls until explicitly routed; zero file reads before workspace selection.
import { backdropClose, icon, node, toggle } from './controls.js'
import { TRANSFER_EXAMPLE } from './lesson-core.js'

const errorMessages = {
  DENIED: '当前缺少这项权限或授权已撤回，操作已拒绝且未修改任何文件。',
  NO_ROUTE: '请先填写明确的外发模型目的地，未填写前不会发送。',
  BAD_PATH: '请选择本人拥有的普通目录与文件，不能包含链接或上级路径（D-24）。',
  BAD_INPUT: '请核对输入的工作区、语义包、文件路径与候选文档。',
  NOT_TEXT: '只支持有效的 UTF-8 文本文件。',
  MIXED_LINES: '候选文档包含混合换行（LF 与 CRLF），已按 D-22 拒绝。',
  UNCHANGED: '候选内容与原件完全相同，没有需要写入的改动。',
  BATCH_REJECTED: '按 D-22 每次只能批准一份文档，已拒绝批量批准请求。',
  PRACTICE_CONTAMINATION: '候选内容混入了练习字面量或合成编号，已拒绝写入项目。',
  CROSS_WORKSPACE: '候选内容包含其他工作区的专有文本，已拒绝跨工作区写入。',
  CHANGED: '原件在预览后已被外部修改（如 v7 → v8），旧批准零写入，请按最新版本重算差异。',
  STALE: '预览绑定已过期或状态已变化，请重新核对后再决定。',
  BAD_SIGNATURE: '技能包签名校验失败，已拒绝切换并保留原版。',
  BAD_SOURCE: '教程来源不在允许范围内，已拒绝切换并保留原版。',
  DIGEST_MISMATCH: '包内文件摘要不符，已拒绝切换并保留原版。',
  FORMAT_INCOMPATIBLE: '包格式或所需工具不兼容，已拒绝切换并保留原版。',
  ASSET_BROKEN: '教程存在缺章、缺图或坏链，已拒绝切换并保留上一可用版本。',
  GRID_MISMATCH: '教程内置会议室八格判定结果被改变，已拒绝切换并保留原版。',
  SWITCH_INTERRUPTED: '切换过程发生中断，已安全回退至上一可用版本。',
  PERMISSION_CONFIRM_REQUIRED: '候选包新增了权限或外发行为，需单独勾选确认后再切换。'
}

const msgFor = err => errorMessages[err?.code || err] || err?.message || '操作未能完成，请重试。'

function field(label, placeholder = '', type = 'text', value = '') {
  const wrap = node('label', label, 'm3Field')
  const el = type === 'textarea' ? document.createElement('textarea') : document.createElement('input')
  if (type !== 'textarea') el.type = type
  else el.rows = 4
  el.placeholder = placeholder
  el.value = value
  el.autocomplete = 'off'
  el.spellcheck = false
  wrap.append(el)
  return { wrap, el }
}

function btn(text, cls, onclick) {
  const b = node('button', text, cls)
  b.type = 'button'
  b.onclick = onclick
  return b
}

function chip(label, tone = '') {
  return node('span', label, 'm3Chip' + (tone ? ' ' + tone : ''))
}

function makeDialog(id, titleText, returnFocus) {
  const existing = document.getElementById(id)
  if (existing) existing.remove()
  const dlg = node('dialog', null, 'm3Dialog')
  dlg.id = id
  dlg.setAttribute('aria-labelledby', id + 'Title')
  const bar = node('div', null, 'm3Bar')
  const heading = node('h2', titleText)
  heading.id = id + 'Title'
  heading.tabIndex = -1
  const closeBtn = btn('关闭', 'secondary m3Close', () => close())
  bar.append(heading, closeBtn)
  const body = node('div', null, 'm3Body')
  const problem = node('p', '', 'm3Problem')
  problem.setAttribute('role', 'alert')
  problem.hidden = true
  const footer = node('div', null, 'm3Footer')
  dlg.append(bar, problem, body, footer)
  document.body.append(dlg)

  let closed = false
  function close() {
    if (closed) return
    closed = true
    if (dlg.open) dlg.close()
    dlg.remove()
    if (returnFocus?.isConnected && returnFocus.getClientRects().length) {
      returnFocus.focus({ preventScroll: true })
    }
  }
  dlg.addEventListener('cancel', e => { e.preventDefault(); close() })
  backdropClose(dlg, close)
  dlg.showModal()
  heading.focus({ preventScroll: true })
  return {
    dlg, body, footer, problem, heading, close,
    showError(err) {
      problem.textContent = typeof err === 'string' ? err : msgFor(err)
      problem.hidden = !problem.textContent
    }
  }
}

export function mountM3Panels({ api }) {
  // --- #46 (S-28): 带到我的项目 ---
  async function openTransfer(returnFocus) {
    const ui = makeDialog('m3TransferDialog', '带到我的项目', returnFocus)
    let session = null
    let draftConfig = {
      workspaceRoot: '',
      semanticPackage: 'semantics',
      files: 'semantics/rules.md\nsemantics/decisions.md',
      discover: true,
      readLocal: true,
      sendToModel: false,
      modelDestination: '',
      writeFiles: true,
      runVerification: true,
      foreignMarkers: '',
      target1: 'semantics/rules.md',
      content1: '# 规则\n\n区分首次未装与主动卸载，主动卸载后不自动装回。\n',
      target2: '',
      content2: ''
    }

    function renderHandoff() {
      ui.showError('')
      ui.heading.textContent = '带到我的项目'
      const card = node('div', null, 'm3Card')
      card.append(
        node('p', '尚未选择项目，未读取任何文件。', 'm3Notice'),
        node('h3', '迁移的是「找反例的方法」'),
        node('p', `会议室练习里：「${TRANSFER_EXAMPLE.lessonClaim}」会在最小间隔规则下失败（${TRANSFER_EXAMPLE.lessonCounterexample}）。`),
        node('p', `换到你的项目里（例如「${TRANSFER_EXAMPLE.projectQuestion}」）：${TRANSFER_EXAMPLE.projectRuleContrast}。`),
        node('p', TRANSFER_EXAMPLE.whatMoves, 'm3Hint')
      )
      ui.body.replaceChildren(card)
      ui.footer.replaceChildren(
        btn('取消', 'secondary', () => ui.close()),
        btn('选择工作区与文件', 'primary', renderConfigure)
      )
    }

    function renderConfigure() {
      ui.showError('')
      ui.heading.textContent = '选择工作区、语义包与权限'
      const ws = field('工作区目录（绝对路径）', '/path/to/project', 'text', draftConfig.workspaceRoot)
      const pkg = field('语义包目录（相对路径）', 'semantics', 'text', draftConfig.semanticPackage)
      const files = field('要读取的具体文件（每行一个相对路径）', 'semantics/rules.md', 'textarea', draftConfig.files)
      const foreign = field('隔离检查：禁入的其他工作区专有文本（可选，每行一条）', '例如另一项目的专有规则句子', 'textarea', draftConfig.foreignMarkers)
      const discover = toggle('自动发现 AGENTS.md 等说明文件（按 D-24 跳过链接并标明）', draftConfig.discover)
      const pRead = toggle('权限：读本机材料', draftConfig.readLocal)
      const pSend = toggle('权限：发给指定模型', draftConfig.sendToModel)
      const dest = field('指定模型目的地（开启外发时必填）', '例如 local-loopback', 'text', draftConfig.modelDestination)
      const pWrite = toggle('权限：写文件（仍需逐份批准）', draftConfig.writeFiles)
      const pVerify = toggle('权限：运行验证', draftConfig.runVerification)
      const t1 = field('候选文档 1 目标（相对路径）', 'semantics/rules.md', 'text', draftConfig.target1)
      const c1 = field('候选文档 1 内容（UTF-8）', '', 'textarea', draftConfig.content1)
      const t2 = field('候选文档 2 目标（可选，用于验证部分完成）', 'semantics/notes.md', 'text', draftConfig.target2)
      const c2 = field('候选文档 2 内容（可选）', '', 'textarea', draftConfig.content2)

      const permBox = node('div', null, 'm3Grid')
      permBox.append(pRead.box, pWrite.box, pVerify.box, pSend.box)
      const details = node('details', null, 'm3Details')
      details.append(node('summary', '第二份候选与跨工作区隔离标记（可选）'), t2.wrap, c2.wrap, foreign.wrap)
      ui.body.replaceChildren(
        ws.wrap, pkg.wrap, files.wrap, discover.box,
        node('h3', '分项权限（分别核对，互不替代）'), permBox, dest.wrap,
        node('h3', '候选文档（按 D-22 每次只批准一份）'), t1.wrap, c1.wrap, details
      )

      const saveDraft = () => {
        draftConfig = {
          workspaceRoot: ws.el.value.trim(),
          semanticPackage: pkg.el.value.trim(),
          files: files.el.value,
          discover: discover.item.checked,
          readLocal: pRead.item.checked,
          sendToModel: pSend.item.checked,
          modelDestination: dest.el.value.trim(),
          writeFiles: pWrite.item.checked,
          runVerification: pVerify.item.checked,
          foreignMarkers: foreign.el.value,
          target1: t1.el.value.trim(),
          content1: c1.el.value,
          target2: t2.el.value.trim(),
          content2: c2.el.value
        }
      }

      ui.footer.replaceChildren(
        btn('返回上一步', 'secondary', () => { saveDraft(); renderHandoff() }),
        btn('取消', 'secondary', () => ui.close()),
        btn('预览差异', 'primary', async () => {
          saveDraft()
          ui.showError('')
          const candidates = [{ target: draftConfig.target1, content: draftConfig.content1 }]
          if (draftConfig.target2 && draftConfig.content2) {
            candidates.push({ target: draftConfig.target2, content: draftConfig.content2 })
          }
          try {
            session = await api('m3/transfer/preview', {
              workspaceRoot: draftConfig.workspaceRoot,
              semanticPackage: draftConfig.semanticPackage,
              files: draftConfig.files.split('\n').map(x => x.trim()).filter(Boolean),
              candidates,
              permissions: {
                readLocal: draftConfig.readLocal,
                sendToModel: draftConfig.sendToModel,
                modelDestination: draftConfig.modelDestination || null,
                writeFiles: draftConfig.writeFiles,
                runVerification: draftConfig.runVerification
              },
              discoverInstructions: draftConfig.discover,
              foreignWorkspaceMarkers: draftConfig.foreignMarkers.split('\n').map(x => x.trim()).filter(Boolean)
            })
            renderReview()
          } catch (err) {
            ui.showError(err)
          }
        })
      )
    }

    function renderReview() {
      ui.showError('')
      ui.heading.textContent = '逐份审阅差异与决定写入'
      const summary = node('div', null, 'm3SummaryRow')
      summary.append(
        chip(session.progressLabel, session.progress === 'partial' ? 'warn' : session.progress === 'complete' ? 'ok' : ''),
        chip(`读 ${session.readCount} / 写 ${session.writeCount} / 外发 ${session.externalSendCount} / 验证 ${session.verifyCount}`),
        session.meaningDefined ? chip('已定含义（未写）') : null,
        session.planAccepted ? chip('已接受计划（未写）') : null,
        session.revoked ? chip('已撤权', 'bad') : null
      )
      const meta = node('div', null, 'm3Card')
      meta.append(
        node('p', `工作区：${session.workspaceRoot} · 语义包：${session.semanticPackage}`),
        node('p', `已读材料：${session.selectedFiles.join('、') || '无'}`),
        session.skippedLinks.length
          ? node('p', `未读取（D-24 跳过链接）：${session.skippedLinks.join('、')}`, 'm3Warn')
          : node('p', '未发现需跳过的说明链接。', 'm3Hint'),
        node('p', `复用项目既有裁定：${session.reusedDecisionIds.join('、') || '未检测到'}`),
        session.existingEquivalentRules.length
          ? node('p', `已有同义规则（只引用）：${session.existingEquivalentRules.join('；')}`)
          : null
      )

      const stepRow = node('div', null, 'm3ActionRow')
      stepRow.append(
        btn('定下含义（不写入）', 'secondary', async () => {
          try { session = await api('m3/transfer/meaning', { transferId: session.transferId }); renderReview() }
          catch (err) { ui.showError(err) }
        }),
        btn('接受计划（不写入）', 'secondary', async () => {
          try { session = await api('m3/transfer/plan', { transferId: session.transferId }); renderReview() }
          catch (err) { ui.showError(err) }
        }),
        btn('运行验证', 'secondary', async () => {
          try { session = await api('m3/transfer/verify', { transferId: session.transferId }); renderReview() }
          catch (err) { ui.showError(err) }
        }),
        btn('撤权', 'remove', async () => {
          try { session = await api('m3/transfer/revoke', { transferId: session.transferId }); renderReview() }
          catch (err) { ui.showError(err) }
        })
      )

      const cards = session.candidates.map(c => {
        const card = node('section', null, 'm3Card m3Candidate')
        card.dataset.candidateTarget = c.target
        const head = node('div', null, 'm3CandHead')
        head.append(
          node('strong', c.target),
          chip(c.format),
          chip(
            c.state === 'published' ? '已发布' :
            c.state === 'rejected' ? '已拒绝' :
            c.state === 'stale' ? '原件已漂移' : '待决定',
            c.state === 'published' ? 'ok' : c.state === 'stale' ? 'bad' : ''
          )
        )
        const diffBox = node('div', null, 'm3Diff')
        for (const row of c.diffRows) {
          const line = node('div', null, 'm3DiffLine ' + (row.mark === '-' ? 'gone' : row.mark === '+' ? 'came' : ''))
          line.append(node('b', row.mark === '-' ? '删' : row.mark === '+' ? '加' : ' '), node('span', row.text))
          diffBox.append(line)
        }
        const full = node('details', null, 'm3Details')
        full.append(
          node('summary', '查看完整原文与候选内容'),
          node('small', `原件摘要 ${c.beforeDigest.slice(0, 12)} · 候选摘要 ${c.afterDigest.slice(0, 12)}`),
          node('pre', c.originalText || '（新文件，无原文）'),
          node('pre', c.candidateText)
        )
        const actions = node('div', null, 'm3ActionRow')
        if (c.state === 'published') {
          actions.append(node('small', `已发布回执：${c.receiptId}`, 'm3Ok'))
        } else if (c.state === 'stale' || c.needsRecompute) {
          actions.append(
            node('small', c.errorMessage || '原件已改变，零写入。', 'm3Warn'),
            btn('按当前版本重算', 'secondary', async () => {
              try {
                session = await api('m3/transfer/recompute', {
                  transferId: session.transferId, candidateId: c.candidateId, content: c.candidateText
                })
                renderReview()
              } catch (err) { ui.showError(err) }
            })
          )
        } else if (c.state === 'rejected') {
          actions.append(node('small', c.errorMessage || '已拒绝，文件逐字节不变。', 'm3Hint'))
        } else {
          actions.append(
            btn('拒绝写入', 'secondary', async () => {
              try {
                session = await api('m3/transfer/reject', { transferId: session.transferId, candidateId: c.candidateId })
                renderReview()
              } catch (err) { ui.showError(err) }
            }),
            btn('批准写入此文件', 'primary', async () => {
              try {
                session = await api('m3/transfer/approve', {
                  transferId: session.transferId,
                  candidateIds: [c.candidateId],
                  expectedBinding: c.binding,
                  expectedWorkspaceScope: session.workspaceScope,
                  expectedTarget: c.target,
                  expectedBaseVersion: c.baseVersion,
                  expectedBeforeDigest: c.beforeDigest,
                  expectedAfterDigest: c.afterDigest,
                  writePermission: !!session.permissions.writeFiles
                })
                renderReview()
              } catch (err) { ui.showError(err) }
            })
          )
        }
        card.append(head, diffBox, full, actions)
        return card
      })

      ui.body.replaceChildren(summary, meta, stepRow, ...cards)
      ui.footer.replaceChildren(
        btn('重新选择', 'secondary', renderConfigure),
        btn('取消并返回练习', 'secondary', async () => {
          try { if (session && !session.cancelled) await api('m3/transfer/cancel', { transferId: session.transferId }) }
          catch {}
          ui.close()
        })
      )
    }

    renderHandoff()
  }

  // --- #47 (S-22): 技能与教程分别更新与依据核对 ---
  async function openUpdates(returnFocus) {
    const ui = makeDialog('m3UpdatesDialog', '技能与教程更新', returnFocus)
    let state = null
    let pendingCandidate = null // { kind, scenario, candidate, diff }
    let confirmPerm = false
    let interruptSwitch = false

    async function load() {
      state = await api('m3/packages')
      render()
    }

    function render() {
      ui.showError('')
      if (!state) { ui.body.replaceChildren(node('p', '正在读取…')); return }
      const notice = node('p', state.xpRedistributionBlocked, 'm3Notice')
      const cards = node('div', null, 'm3TwoCol')

      const skillCard = node('section', null, 'm3Card')
      skillCard.append(
        node('h3', '技能包'),
        node('p', `当前版本：${state.activeSkill.version} · 来源：${state.activeSkill.source}`),
        node('p', `格式：${state.activeSkill.semanticFormat} · 摘要：${state.activeSkill.manifestDigest.slice(0, 12)}`, 'm3Hint'),
        node('p', `工具权限 read_file：${state.effectiveToolPermissions.read_file ? '可用' : '已撤回（回退也不恢复）'}`,
          state.effectiveToolPermissions.read_file ? 'm3Hint' : 'm3Warn')
      )
      const skillBtns = node('div', null, 'm3ActionRow')
      skillBtns.append(
        btn(state.toolAuthorizations.read_file ? '撤回 read_file 授权' : '恢复 read_file 授权', 'secondary', async () => {
          try {
            state = await api('m3/packages/tool', { toolName: 'read_file', granted: !state.toolAuthorizations.read_file })
            render()
          } catch (err) { ui.showError(err) }
        })
      )
      if (state.archivedSkillVersions.length) {
        for (const v of state.archivedSkillVersions) {
          skillBtns.append(btn(`回退技能至 ${v}`, 'secondary', async () => {
            try { state = await api('m3/packages/skill/rollback', { version: v }); render() }
            catch (err) { ui.showError(err) }
          }))
        }
      }
      skillCard.append(skillBtns)

      const tutCard = node('section', null, 'm3Card')
      tutCard.append(
        node('h3', '内置教程包（无需重发桌面版）'),
        node('p', `当前版本：${state.activeTutorial.version} · 来源：${state.activeTutorial.source}`),
        node('p', `兼容格式：${state.activeTutorial.compatibleSkillFormat} · 摘要：${state.activeTutorial.manifestDigest.slice(0, 12)}`, 'm3Hint'),
        node('p', `章节进度：terms=${Math.round((state.readingProgress.terms || 0) * 100)}%、lesson=${Math.round((state.readingProgress.lesson || 0) * 100)}%`)
      )
      const tutBtns = node('div', null, 'm3ActionRow')
      tutBtns.append(
        btn('记录 terms 进度 60%', 'secondary', async () => {
          try { state = await api('m3/packages/progress', { chapterId: 'terms', progress: 0.6 }); render() }
          catch (err) { ui.showError(err) }
        }),
        btn('记录 lesson 进度 100%', 'secondary', async () => {
          try { state = await api('m3/packages/progress', { chapterId: 'lesson', progress: 1.0 }); render() }
          catch (err) { ui.showError(err) }
        })
      )
      tutCard.append(tutBtns)
      cards.append(skillCard, tutCard)

      // Independent candidate preview & fault injection controls.
      const updCard = node('section', null, 'm3Card')
      updCard.append(node('h3', '预览候选更新或故障演练'))
      const row = node('div', null, 'm3ActionRow')
      const previewSample = async (kind, scenario, label) => {
        try {
          const candidate = await api('m3/packages/sample', { kind, scenario })
          const diff = await api(`m3/packages/${kind}/preview`, candidate)
          pendingCandidate = { kind, scenario, label, candidate, diff }
          confirmPerm = false
          interruptSwitch = false
          render()
        } catch (err) { ui.showError(err) }
      }
      row.append(
        btn('技能 0.2.1（合法）', 'secondary', () => previewSample('skill', 'valid', '技能 0.2.1')),
        btn('技能 0.3.0（新增权限/外发）', 'secondary', () => previewSample('skill', 'new_perm', '技能 0.3.0')),
        btn('技能（签名错误）', 'secondary', () => previewSample('skill', 'bad_signature', '签名错误')),
        btn('技能（摘要不符）', 'secondary', () => previewSample('skill', 'bad_digest', '摘要不符')),
        btn('技能（格式不兼容）', 'secondary', () => previewSample('skill', 'bad_format', '格式不兼容')),
        btn('教程 1.1.0（热更）', 'secondary', () => previewSample('tutorial', 'valid', '教程 1.1.0')),
        btn('教程（缺图坏链）', 'secondary', () => previewSample('tutorial', 'bad_asset', '缺图坏链')),
        btn('教程（八格被改）', 'secondary', () => previewSample('tutorial', 'bad_grid', '八格被改')),
        btn('教程（非法来源）', 'secondary', () => previewSample('tutorial', 'bad_source', '非法来源'))
      )
      updCard.append(row)

      if (pendingCandidate) {
        const { kind, label, candidate, diff } = pendingCandidate
        const box = node('div', null, 'm3DiffPreview')
        box.append(
          node('strong', `差异预览：${label}（${diff.fromVersion} → ${diff.toVersion}）`),
          node('p', `新增：${diff.addedItems.join('、') || '无'} · 修改：${diff.changedItems.join('、') || '无'} · 移除：${diff.removedItems.join('、') || '无'}`),
          diff.errorMessage ? node('p', `预检拒绝（${diff.errorCode}）：${diff.errorMessage}`, 'm3Warn') : null,
          diff.requiresPermissionConfirm
            ? node('p', `新增权限：${diff.addedPermissions.join('、') || '无'} · 新增外发：${diff.addedEgress.join('、') || '无'}`, 'm3Warn')
            : null
        )
        const permToggle = toggle('单独确认新增权限与外发行为', confirmPerm)
        permToggle.item.onchange = () => { confirmPerm = permToggle.item.checked }
        const faultToggle = toggle('注入切换中断故障（应回退上一可用版）', interruptSwitch)
        faultToggle.item.onchange = () => { interruptSwitch = faultToggle.item.checked }
        const acts = node('div', null, 'm3ActionRow')
        acts.append(
          btn('拒绝更新（保留原版）', 'secondary', async () => {
            try {
              const res = await api(`m3/packages/${kind}/apply`, {
                candidate, userAccepted: false, confirmPermissionEscalation: false, interruptSwitch: false
              })
              pendingCandidate = null
              state = await api('m3/packages')
              render()
              ui.showError(res.message)
            } catch (err) { ui.showError(err) }
          }),
          btn('确认切换', 'primary', async () => {
            try {
              const res = await api(`m3/packages/${kind}/apply`, {
                candidate, userAccepted: true, confirmPermissionEscalation: confirmPerm, interruptSwitch
              })
              pendingCandidate = null
              state = await api('m3/packages')
              render()
              if (res.errorCode) ui.showError(`${res.errorCode}：${res.message}`)
            } catch (err) { ui.showError(err) }
          })
        )
        if (diff.requiresPermissionConfirm) box.append(permToggle.box)
        box.append(faultToggle.box, acts)
        updCard.append(box)
      }

      // Tasks basis verification section.
      const taskCard = node('section', null, 'm3Card')
      taskCard.append(node('h3', '旧任务与新任务依据核对'))
      const tActs = node('div', null, 'm3ActionRow')
      tActs.append(
        btn('记录任务甲（当前版本）', 'secondary', async () => {
          try {
            await api('m3/packages/task', { taskId: 'task-a', label: '任务甲', semanticBaseline: 'semantics/v1', chapters: ['terms', 'lesson'] })
            state = await api('m3/packages'); render()
          } catch (err) { ui.showError(err) }
        }),
        btn('记录任务乙（当前版本）', 'secondary', async () => {
          try {
            await api('m3/packages/task', { taskId: 'task-b', label: '任务乙', semanticBaseline: 'semantics/v1', chapters: ['terms', 'lesson'] })
            state = await api('m3/packages'); render()
          } catch (err) { ui.showError(err) }
        })
      )
      taskCard.append(tActs)
      for (const task of state.tasks) {
        const line = node('div', null, 'm3TaskRow')
        line.append(
          node('strong', `${task.label} · 技能 ${task.skillVersion} (${task.skillDigest.slice(0, 8)}) · 教程 ${task.tutorialVersion}`),
          node('p', task.message, task.skillStatus === 'missingGap' || task.tutorialStatus === 'missingGap' ? 'm3Warn' : 'm3Hint')
        )
        taskCard.append(line)
      }

      const histCard = node('details', null, 'm3Details')
      histCard.append(node('summary', `更新与故障回退记录（${state.history.length}）`))
      for (const h of [...state.history].reverse().slice(0, 12)) {
        histCard.append(node('p', `${h.kind} ${h.previousVersion} → ${h.candidateVersion}（结果：${h.outcome}，实效：${h.activeAfterVersion}，原因：${h.reasonCode}，写入 ${h.sideEffectWrites}）`, 'm3Hint'))
      }

      ui.body.replaceChildren(notice, cards, updCard, taskCard, histCard)
      ui.footer.replaceChildren(btn('关闭', 'secondary', () => ui.close()))
    }

    render()
    load().catch(err => ui.showError(err))
  }

  window.addEventListener('longe:open-m3-transfer', e => openTransfer(e.detail?.returnFocus || null))
  window.addEventListener('longe:open-m3-updates', e => openUpdates(e.detail?.returnFocus || null))
  return { openTransfer, openUpdates }
}
