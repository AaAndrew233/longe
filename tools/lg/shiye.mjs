import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { home, root } from './client.mjs'
import { pack } from './local.mjs'

// M6 #136, D-105, M15 #332, M15 #333. Synthetic Shiye Notes seed data and legacy-identity pure-page fixture package.
// Bundled Shiye (apps/shiye) now ships with Longe using Longe.Shiye.Worker & private directory storage.
// This seed command builds a legacy-identity pure-page Shiye package (tests/applications/legacy-shiye),
// multi-book data (two same-name "山谷书店" + "秋日手札"), a 1-char corrupted draft sample, AND synthetic
// sourceKey-tagged notebooks (#333 M15-9: two same-name books with distinct <providerIdentity>/<containerId>
// sourceKeys plus an uncategorized book) for verifying capture, grouping, renaming, and key-rotation rebinding.
export function shiyeSeedData() {
  return {
    schema: 1,
    books: [
      {
        id: 'bk_valley_alpha001',
        name: '山谷书店',
        createdAt: '2026-12-20T09:00:00Z',
        updatedAt: '2026-12-25T09:00:00Z',
        notes: [
          {
            id: 'nt_valley_a_0001',
            title: '冬季书单',
            body: '甲本记录：《山中来信》《纸上风物》《冬夜茶话》。本店周五晚举办读书会，入场限 12 人。',
            createdAt: '2026-12-20T09:10:00Z',
            updatedAt: '2026-12-25T09:00:00Z'
          },
          {
            id: 'nt_valley_a_0002',
            title: '展架备注',
            body: '靠窗第一层陈列自然博物与地方志，门口放置借阅卡与铅笔。',
            createdAt: '2026-12-22T11:00:00Z',
            updatedAt: '2026-12-24T15:30:00Z'
          }
        ]
      },
      {
        id: 'bk_valley_beta0002',
        name: '山谷书店',
        createdAt: '2026-12-21T10:00:00Z',
        updatedAt: '2026-12-25T10:00:00Z',
        notes: [
          {
            id: 'nt_valley_b_0001',
            title: '未授权乙本密记',
            body: '乙本秘密哨兵：SHIYEX-UNAUTH-BETA-99142。此本与甲本同名，绝不可在仅授权甲本时泄露。',
            createdAt: '2026-12-21T10:05:00Z',
            updatedAt: '2026-12-25T10:00:00Z'
          }
        ]
      },
      {
        id: 'bk_autumn_gamma003',
        name: '秋日手札',
        createdAt: '2026-12-18T08:00:00Z',
        updatedAt: '2026-12-19T08:00:00Z',
        notes: [
          {
            id: 'nt_autumn_c_0001',
            title: '桂花观察',
            body: '秋日哨兵：SHIYEX-UNAUTH-GAMMA-44801。院中桂树于霜降前一周开花。',
            createdAt: '2026-12-18T08:30:00Z',
            updatedAt: '2026-12-19T08:00:00Z'
          }
        ]
      }
    ]
  }
}

export function shiyeSourceKeySeedData() {
  const dengxiaFp = 'a'.repeat(64)
  const altFp = 'b'.repeat(64)
  return {
    schema: 2,
    books: [
      {
        id: 'bk_source_suwen_01',
        name: '黄帝内经·素问',
        sourceKey: `ai.dengxia.reader@${dengxiaFp}/suwen`,
        isUncategorized: false,
        createdAt: '2026-12-26T09:00:00Z',
        updatedAt: '2026-12-26T09:00:00Z',
        notes: [
          {
            id: 'nt_source_suwen_01',
            title: '四气调神大论问答',
            body: '【问】\n春三月如何养生？\n\n【答】\n夜卧早起，广步于庭，以使志生。\n\n出处：\n- longe://dengxia/suwen/suwen-02:1-4',
            createdAt: '2026-12-26T09:05:00Z',
            updatedAt: '2026-12-26T09:05:00Z'
          }
        ]
      },
      {
        id: 'bk_source_suwen_02',
        name: '黄帝内经·素问',
        sourceKey: `ai.dengxia.reader@${altFp}/suwen-edition-b`,
        isUncategorized: false,
        createdAt: '2026-12-26T10:00:00Z',
        updatedAt: '2026-12-26T10:00:00Z',
        notes: [
          {
            id: 'nt_source_suwen_02',
            title: '另一版本同名书笔记',
            body: '【问】\n同名异键书目应落在独立笔记本。\n\n【答】\n此本与另一部同名书的来源书目键不同，互不混写。',
            createdAt: '2026-12-26T10:05:00Z',
            updatedAt: '2026-12-26T10:05:00Z'
          }
        ]
      },
      {
        id: 'bk_source_uncat_03',
        name: '未归类',
        sourceKey: null,
        isUncategorized: true,
        createdAt: '2026-12-26T11:00:00Z',
        updatedAt: '2026-12-26T11:00:00Z',
        notes: [
          {
            id: 'nt_source_uncat_01',
            title: '无书目出处问答',
            body: '【问】\n不带书目出处的问答会落在哪里？\n\n【答】\n落在「未归类」笔记本中。',
            createdAt: '2026-12-26T11:05:00Z',
            updatedAt: '2026-12-26T11:05:00Z'
          }
        ]
      }
    ]
  }
}

export function shiyeSeed() {
  const folder = mkdtempSync(join(tmpdir(), 'longe-shiye-'))
  try {
    const legacyDir = join(root, 'tests', 'applications', 'legacy-shiye')
    const stage = join(folder, 'stage')
    mkdirSync(stage, { recursive: true, mode: 0o700 })
    copyFileSync(join(legacyDir, 'longe-plugin.json'), join(stage, 'longe-plugin.json'))
    copyFileSync(join(legacyDir, 'shiye.html'), join(stage, 'shiye.html'))
    const pkgFile = join(folder, 'legacy-shiye-1.0.0.longe')
    const packed = pack(stage, pkgFile)
    rmSync(stage, { recursive: true, force: true })
    const data = shiyeSeedData()
    const rawJson = JSON.stringify(data, null, 2) + '\n'
    const seedFile = join(folder, 'shiye-seed-books.json')
    writeFileSync(seedFile, rawJson)
    const sourceKeyData = shiyeSourceKeySeedData()
    const sourceKeySeedFile = join(folder, 'shiye-source-key-books.json')
    writeFileSync(sourceKeySeedFile, JSON.stringify(sourceKeyData, null, 2) + '\n')
    // One-character corrupted sample for R-9 migration corruption interception tests.
    const corruptedSeedFile = join(folder, 'shiye-corrupted-draft.json')
    writeFileSync(corruptedSeedFile, rawJson.replace('"books":', '"bookx":'))
    const publisher = createHash('sha256').update(readFileSync(join(home, 'author.spki'))).digest('hex')
    return {
      folder,
      publisher,
      bundled: true,
      workerProcess: true,
      package: packed.file,
      legacyPackage: packed.file,
      seedFile,
      sourceKeySeedFile,
      corruptedSeedFile,
      interface: 'longe.resource.read@1',
      captureInterface: 'longe.note.capture@1',
      writeInterface: 'longe.resource.write@1',
      books: data.books.map(b => ({ id: b.id, name: b.name, noteCount: b.notes.length })),
      sourceKeyBooks: sourceKeyData.books.map(b => ({ id: b.id, name: b.name, sourceKey: b.sourceKey, noteCount: b.notes.length })),
      sentinels: {
        authorizedBookId: 'bk_valley_alpha001',
        sameNameUnauthorizedBookId: 'bk_valley_beta0002',
        sameNameSentinel: 'SHIYEX-UNAUTH-BETA-99142',
        otherSentinel: 'SHIYEX-UNAUTH-GAMMA-44801'
      },
      installed: 0
    }
  } catch (error) {
    rmSync(folder, { recursive: true, force: true })
    throw error
  }
}
