import { expect, test, type Page } from '@playwright/test'
import type { Session } from '../src/types'

const parts = [
  ['base', 'ベース'],
  ['body', '体型・肌'],
  ['hair', '髪型'],
  ['face', '顔'],
  ['top', '上着'],
  ['bottom', 'ボトムス'],
] as const

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function profile(page: Page) {
  const response = await page.request.get('/api/session')
  expect(response.ok()).toBeTruthy()
  const { user, demo }: Session = await response.json()
  if (!user || !demo) throw new Error('Avatar tests require a local demo server')
  return user
}

async function editor(page: Page) {
  await button(page, '設定').click()
  await button(page, '見た目を変更').click()
  await expect(page.locator('#poses canvas')).toHaveCount(4)
}

// Compare rendered pixels within this session. Artwork and canvas resolution may change.
async function previews(page: Page) {
  const images = await page.locator('#poses canvas').evaluateAll(async (nodes) =>
    Promise.all(
      nodes.map(async (node) => {
        const canvas = node as HTMLCanvasElement
        const { width, height } = canvas
        const context = canvas.getContext('2d')!
        const { data } = context.getImageData(0, 0, width, height)
        if (!data.some((value, i) => i % 4 === 3 && value > 0))
          throw new Error('Empty avatar preview')
        const hash = await crypto.subtle.digest('SHA-256', data)
        return Array.from(new Uint8Array(hash)).join('-')
      }),
    ),
  )
  expect(new Set(images).size).toBe(4)
  return images
}

test('ベースと5部位の変更を4方向にプレビューし、保存した見た目で再入室できる', async ({ page }) => {
  await page.goto('/')
  await editor(page)
  const before = await profile(page)
  let images = await previews(page)

  for (const [key, label] of parts) {
    const value = page.locator('#value-' + key)
    const previous = await value.innerText()
    await button(page, '次の' + label).click()
    await expect(value).not.toHaveText(previous)
    const updated = await previews(page)
    // Some parts (e.g. a smile) need only change the directions where they are visible.
    expect(updated, label + 'の変更がプレビューに反映される').not.toEqual(images)
    images = updated
  }
  const selection = await page.locator('#panel output').allTextContents()
  await button(page, '保存').click()
  await expect(page.locator('#poses')).toBeHidden()
  const saved = await profile(page)
  for (const [key] of parts) expect(saved.avatar[key]).not.toBe(before.avatar[key])

  await page.reload()
  await editor(page)
  expect(await profile(page)).toMatchObject({ id: before.id, avatar: saved.avatar })
  await expect(page.locator('#panel output')).toHaveText(selection)
  expect(await previews(page)).toEqual(images)
})

test('見た目の変更を保存せずに閉じると元のプレビューに戻る', async ({ page }) => {
  await page.goto('/')
  await editor(page)
  const original = await profile(page)
  const images = await previews(page)
  await button(page, '前の髪型').click()
  expect(await previews(page)).not.toEqual(images)
  await button(page, '閉じる').click()
  await editor(page)
  expect((await profile(page)).avatar).toEqual(original.avatar)
  expect(await previews(page)).toEqual(images)
})

test('8通りの見た目で4方向の歩行アニメーションが欠けず、足元の高さが一定になる', async ({
  page,
}) => {
  await page.goto('/?ready')
  await expect(button(page, 'オフィスに入る')).toBeVisible()

  const result = await page.evaluate(async (moduleURL) => {
    // Vite can give this import a separate module instance after a hot update.
    const { drawAvatar, loadAvatars } = await import(moduleURL)
    await loadAvatars()
    const baselines = new Set<number>()
    const errors: string[] = []
    for (let i = 0; i < 8; i++) {
      const avatar = {
        base: i < 4 ? 0 : 1,
        body: i,
        hair: 7 - i,
        face: i,
        top: (3 * i + 2) % 8,
        bottom: i,
      }
      for (let direction = 0; direction < 4; direction++) {
        const poses = new Set<string>()
        const label = `avatar ${i}, direction ${direction}`
        for (let frame = 0; frame < 4; frame++) {
          const canvas: HTMLCanvasElement = drawAvatar(avatar, direction, frame)
          const { width, height } = canvas
          const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height)
          const rows = new Uint8Array(height)
          let clipped = false
          for (let pixel = 0; pixel < width * height; pixel++) {
            if (!data[pixel * 4 + 3]) continue
            const x = pixel % width
            const y = Math.floor(pixel / width)
            rows[y] = 1
            if (x === 0 || x === width - 1 || y === 0 || y === height - 1) clipped = true
          }
          if (clipped) errors.push(`${label}, frame ${frame}: touches canvas edge`)
          // A missing head, torso or legs would leave a gap in the vertical silhouette.
          const head = rows.indexOf(1)
          const feet = rows.lastIndexOf(1)
          if (
            head < 0 ||
            head >= height / 4 ||
            feet < (3 * height) / 4 ||
            rows.subarray(head, feet).includes(0)
          ) {
            errors.push(`${label}, frame ${frame}: incomplete silhouette`)
          }
          baselines.add(feet)
          poses.add(canvas.toDataURL())
        }
        if (poses.size !== 4) errors.push(`${label}: repeated walk frame`)
      }
    }
    return { errors, baselines: Array.from(baselines) }
  }, '/src/avatar.ts')
  expect(result.errors).toEqual([])
  expect(result.baselines).toHaveLength(1)
})

test('どの髪型でも表情を変えたときに眼鏡や目が輪郭からはみ出さない', async ({ page }) => {
  await page.goto('/?ready')
  await expect(button(page, 'オフィスに入る')).toBeVisible()
  const issues = await page.evaluate(async (moduleURL) => {
    const { choices, drawAvatar, loadAvatars } = await import(moduleURL)
    await loadAvatars()
    const errors: string[] = []
    for (let hair = 0; hair < choices.hair.length; hair++) {
      const avatar = { base: hair % 2, body: hair, hair, top: 0, bottom: 0 }
      for (const direction of [0, 1, 2, 3]) {
        let silhouette: Uint8ClampedArray | undefined
        const variants = new Set<string>()
        for (let face = 0; face < choices.face.length; face++) {
          const canvas: HTMLCanvasElement = drawAvatar({ ...avatar, face }, direction, 0)
          const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
          silhouette ??= data
          for (let i = 3; i < data.length; i += 4) {
            if (silhouette[i] !== data[i]) {
              errors.push(`hair ${hair}, direction ${direction}, face ${face}: outline changed`)
              break
            }
          }
          variants.add(canvas.toDataURL())
        }
        const expected = direction === 2 ? 1 : choices.face.length
        if (variants.size !== expected)
          errors.push(`hair ${hair}, direction ${direction}: ${variants.size} expressions`)
      }
    }
    return errors
  }, '/src/avatar.ts')
  expect(issues).toEqual([])
})
