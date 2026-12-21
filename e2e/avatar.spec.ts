import { expect, test, type Page } from '@playwright/test'
import type { Avatar, Session } from '../src/types'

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

test('保存の応答が遅れても表示名と見た目は送信順に更新する', async ({ page }) => {
  await page.goto('/')
  await editor(page)
  await page.evaluate(() => {
    const request = window.fetch
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    Object.assign(window, { release })
    let count = 0
    window.fetch = async (url, init) => {
      if (url !== '/api/profile') return request(url, init)
      const first = ++count === 1
      document.body.dataset.writes = String(count)
      const response = await request(url, init)
      if (first) {
        document.body.dataset.saved = 'yes'
        await gate
      }
      return response
    }
  })
  const name = page.getByRole('textbox', { name: '表示名' })
  await name.fill('最初')
  await button(page, '保存').click()
  await expect(page.locator('body')).toHaveAttribute('data-saved', 'yes')
  const first = await profile(page)
  await name.fill('最後')
  await button(page, '次の髪型').click()
  await button(page, '保存').click()
  const writes = await page.evaluate(() => {
    const controls = window as unknown as { release: () => void }
    controls.release()
    return document.body.dataset.writes
  })
  expect(writes).toBe('1')
  await expect(page.locator('#poses')).toBeHidden()
  await expect(page.locator('.nameplate.self')).toHaveText('最後')
  const saved = await profile(page)
  expect(saved.name).toBe('最後')
  expect(saved.avatar.hair).not.toBe(first.avatar.hair)
})

for (const queued of [false, true]) {
  test(`退出後に届いた保存結果を準備画面と再入室後の名札・編集画面に反映する（${queued ? '連続保存' : '単独保存'}）`, async ({
    page,
  }) => {
    await page.goto('/')
    await editor(page)
    let committed!: () => void
    let release!: () => void
    const saved = new Promise<void>((resolve) => {
      committed = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route(
      '**/api/profile',
      async (route) => {
        const response = await route.fetch()
        committed()
        await gate
        await route.fulfill({ response })
      },
      { times: 1 },
    )
    const name = page.getByRole('textbox', { name: '表示名' })
    let hair: string
    try {
      if (queued) {
        await name.fill('最初の保存')
        await button(page, '保存').click()
        await saved
      }
      await name.fill('新しい名札')
      await button(page, '次の髪型').click()
      hair = await page.locator('#value-hair').innerText()
      await button(page, '保存').click()
      await saved
      await page.keyboard.press('Escape')
      await button(page, '退出').click()
      await button(page, '退出する').click()
      await expect(page.getByText('入室の準備')).toBeVisible()
    } finally {
      release()
    }
    await expect(page.locator('#ui .person .grow')).toHaveText('新しい名札')
    expect((await profile(page)).name).toBe('新しい名札')
    await button(page, 'オフィスに入る').click()
    await expect(page.locator('.nameplate.self')).toHaveText('新しい名札')
    await editor(page)
    await expect(page.locator('#value-hair')).toHaveText(hair)
  })
}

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

test('原画8人の選択で各部位と4方向が同期し、表示名と選択が再読み込み後にも残る', async ({
  page,
}) => {
  await page.goto('/?ready')
  await button(page, '見た目を変更').click()
  const before = await profile(page)
  const name = page.getByRole('textbox', { name: '表示名' })
  await expect(name).toHaveValue(before.name)
  // Keep an unsaved edit through every preset switch.
  const editedName = 'アトリエのハル'
  await name.fill(editedName)

  const presets = await page.evaluate(
    async ({ url, keys }) => {
      const { originals, choices } = await import(url)
      const sheet = new Image()
      sheet.src = '/src/assets/originals.png'
      await sheet.decode()
      const width = 304
      const height = 380
      if (sheet.naturalWidth !== width * 3 || sheet.naturalHeight !== height * 8)
        throw new Error('Expected three views of each of the eight original characters')

      // Use the artwork directly, independent of the game's sprite compositor.
      const cell = new OffscreenCanvas(width, height).getContext('2d', {
        willReadFrequently: true,
      })!
      cell.globalCompositeOperation = 'copy'
      return Promise.all(
        originals.map(async (avatar: Avatar, row: number) => {
          const images = await Promise.all(
            [0, 1, 2, 3].map(async (direction) => {
              const mirror = direction === 3
              const column = mirror ? 1 : direction
              cell.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? width : 0, 0)
              cell.drawImage(
                sheet,
                column * width,
                row * height,
                width,
                height,
                0,
                0,
                width,
                height,
              )
              const { data } = cell.getImageData(0, 0, width, height)
              return new Uint8Array(await crypto.subtle.digest('SHA-256', data)).join('-')
            }),
          )
          return { avatar, labels: keys.map((key) => choices[key][avatar[key]]), images }
        }),
      )
    },
    { url: '/src/avatar.ts', keys: parts.map(([key]) => key) },
  )
  expect(presets).toHaveLength(8)

  const preset = (index: number) => button(page, '原画のキャラクター' + (index + 1))
  const checkSelection = async (index: number) => {
    await expect(preset(index)).toHaveAttribute('aria-pressed', 'true')
    await expect(
      page.getByRole('button', { name: /^原画のキャラクター/, pressed: true }),
    ).toHaveCount(1)
    await expect(name).toHaveValue(editedName)
    await expect(page.locator('#panel output')).toHaveText(presets[index].labels)
    expect(await previews(page)).toEqual(presets[index].images)
  }
  for (let index = 0; index < presets.length; index++) {
    await preset(index).click()
    await checkSelection(index)
  }

  const selected = presets.length - 1
  await button(page, '保存').click()
  await expect(page.locator('#poses')).toBeHidden()
  await page.reload()
  await button(page, '見た目を変更').click()
  expect(await profile(page)).toMatchObject({
    id: before.id,
    name: editedName,
    avatar: presets[selected].avatar,
  })
  await checkSelection(selected)
})

test('原画8人と着せ替え8通りで4方向の歩行・着席を描き、顔が変わらず手足が欠けない', async ({
  page,
}) => {
  await page.goto('/?ready')
  await expect(button(page, 'オフィスに入る')).toBeVisible()

  const result = await page.evaluate(async (moduleURL) => {
    // Vite can give this import a separate module instance after a hot update.
    const { originals, drawAvatar, loadAvatars } = await import(moduleURL)
    await loadAvatars()
    const baselines = new Set<number>()
    const errors: string[] = []
    const mixed = Array.from({ length: 8 }, (_, i) => ({
      base: i < 4 ? 0 : 1,
      body: i,
      hair: 7 - i,
      face: i,
      top: (3 * i + 2) % 8,
      bottom: i,
    }))
    const outfits: Avatar[] = [...originals, ...mixed]
    for (const [i, avatar] of outfits.entries()) {
      for (let direction = 0; direction < 4; direction++) {
        const poses = new Set<string>()
        const label = `avatar ${i}, direction ${direction}`
        let stillHead: string | undefined
        for (const frame of [0, 1, 2, 3, 'sit', 'desk'] as const) {
          const canvas: HTMLCanvasElement = drawAvatar(avatar, direction, frame)
          const { width, height } = canvas
          const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height)
          const rows = new Uint8Array(height)
          let clipped = false
          for (let y = 0; y < height; y++) {
            const firstAlpha = y * width * 4 + 3
            const lastAlpha = firstAlpha + (width - 1) * 4
            if (data[firstAlpha] || data[lastAlpha]) clipped = true
            for (let i = firstAlpha; i <= lastAlpha; i += 4) {
              if (data[i]) {
                rows[y] = 1
                break
              }
            }
          }
          if (rows[0] || rows[height - 1]) clipped = true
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
          // Align the hairline to cancel the small vertical walking motion.
          // The top 120 rows include both eyes and are always above the sleeves.
          const pixels = data.subarray(head * width * 4, (head + 120) * width * 4)
          const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels)).join('-')
          stillHead ??= hash
          if (hash !== stillHead) errors.push(`${label}, frame ${frame}: face changed`)
          if (typeof frame === 'number') baselines.add(feet)
          else if (direction === 1 || direction === 3) {
            // A seated profile must put the boot forward of the hip.
            const offset = direction === 1 ? 1 : -1
            const shin = (344 * width + width / 2 + offset * 80) * 4 + 3
            if (!data[shin]) errors.push(`${label}: no bent knee`)
            const toe = direction === 1 ? 255 : width - 1 - 255
            if (data[(370 * width + toe) * 4 + 3] < 128)
              errors.push(`${label}, frame ${frame}: missing profile boot`)
          } else {
            // At native resolution both toes reach these rows in every outfit.
            // The foreshortened front view ends higher than the back view.
            const toeRow = direction === 0 ? 354 : 370
            for (const x of [width / 2 - 32, width / 2 + 32]) {
              if (data[(toeRow * width + x) * 4 + 3] < 128)
                errors.push(`${label}, frame ${frame}: missing boot at ${x},${toeRow}`)
            }
          }
          poses.add(new Uint8Array(await crypto.subtle.digest('SHA-256', data)).join('-'))
        }
        if (poses.size !== 6) errors.push(`${label}: repeated pose`)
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
          variants.add(new Uint8Array(await crypto.subtle.digest('SHA-256', data)).join('-'))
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
