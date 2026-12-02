import {
  catalogRow,
  expect,
  expectAudible,
  expectNowPlaying,
  library,
  openFullCatalog,
  openTrackMenu,
  playerBar,
  test,
  world,
} from './fixtures'

const libraryIds = new Set(library.map((t) => t.id))
const catalogRows = (page: import('@playwright/test').Page) =>
  page.getByRole('list').last().getByRole('button', { name: /^play / })

test.describe('browse home', () => {
  test('shows listening history, top tracks and the crew activity feed', async ({ page }) => {
    await page.goto('/catalog')
    await expect(page.getByText('↺ recently played')).toBeVisible()
    await expect(page.getByText('★ your top')).toBeVisible()
    await expect(page.getByText('⊹ recent activity')).toBeVisible()
    // Most-played track of the last 30 days in the seed.
    await expect(page.getByTitle('Chrome Horizon — Neon Drive 84').first()).toBeVisible()
  })

  test('daily mixes open into a playable tracklist', async ({ page }) => {
    await page.goto('/catalog')
    await expect(page.getByText('◈ daily mixes')).toBeVisible()
    const mixes = page.getByTitle(/ — preview$/)
    await expect(mixes.first()).toBeVisible()
    expect(await mixes.count()).toBeGreaterThanOrEqual(2)

    // Pick the first mix that has downloaded tracks.
    const card = mixes.filter({ hasText: /\d+ tracks/ }).first()
    const mixTitle = (await card.getAttribute('title'))!.split(' · ')[0]
    await card.click()
    await expect(page.getByRole('button', { name: '← back' })).toBeVisible()
    await expect(page.getByText(mixTitle).first()).toBeVisible()

    const firstRow = page.getByRole('button', { name: /^play / }).first()
    const firstTitle = (await firstRow.getAttribute('aria-label'))!.replace(/^play /, '')
    await page.getByRole('button', { name: '▶ play all' }).click()
    await expectNowPlaying(page, firstTitle)
    await expectAudible(page)

    await page.getByRole('button', { name: '← back' }).click()
    await expect(page.getByText('◈ daily mixes')).toBeVisible()
  })

  test('the ▶ badge plays a mix straight from its card', async ({ page }) => {
    await page.goto('/catalog')
    const card = page.getByTitle(/ — preview$/).filter({ hasText: /\d+ tracks/ }).first()
    await card.getByRole('button', { name: 'play this mix' }).click()
    await expect(playerBar(page).root).toBeVisible()
    await expectAudible(page)
  })

  test('re-rolling the daily mixes asks the server for a new set', async ({ page }) => {
    await page.goto('/catalog')
    await expect(page.getByTitle(/ — preview$/).first()).toBeVisible()
    const reroll = page.waitForRequest((r) => /\/api\/catalog\/daily-mixes\?.*refresh=1/.test(r.url()))
    await page.getByRole('button', { name: 're-roll your daily mixes' }).click()
    await reroll
    await expect(page.getByTitle(/ — preview$/).first()).toBeVisible()
  })

  test('the browse grid opens every category', async ({ page }) => {
    await page.goto('/catalog')
    await expect(page.getByText('▦ browse')).toBeVisible()
    for (const name of ['Lo-Fi', 'Reggaetón', 'Synthwave', 'Pop', 'Rock', 'Electrónica', 'Hip-Hop', 'Jazz', 'Indie', 'Latino', 'Chill', 'Workout']) {
      await expect(page.getByRole('button', { name: new RegExp(`${name}$`) })).toBeVisible()
    }

    await page.getByRole('button', { name: /Lo-Fi$/ }).click()
    await expect(page.getByRole('button', { name: '← back' })).toBeVisible()
    // Library tracks of the lo-fi artist, plus candidates not downloaded yet.
    await expect(catalogRow(page, 'Tea at 3am')).toBeVisible()
    await expect(page.getByText('Paper Moon Beat')).toBeVisible()
    await expect(page.getByRole('button', { name: /^⬇ download all \(\d+\)$/ })).toBeVisible()

    await catalogRow(page, 'Tea at 3am').click()
    await expectNowPlaying(page, 'Tea at 3am')
    await page.getByRole('button', { name: '← back' }).click()
    await expect(page.getByText('▦ browse')).toBeVisible()
  })

  test('a category with nothing downloaded still offers YouTube Music picks', async ({ page }) => {
    await page.goto('/catalog')
    await page.getByRole('button', { name: /Jazz$/ }).click()
    await expect(page.getByText('Blue Lantern Waltz')).toBeVisible()
    await page.getByRole('button', { name: /^⬇ download all \(\d+\)$/ }).click()
    await expect(page.getByRole('button', { name: /^✓ queued \d+$/ })).toBeVisible()
    await page.getByRole('button', { name: /^download queue/ }).click()
    await expect(page.getByRole('dialog', { name: 'download queue' }).getByText('Blue Lantern Waltz')).toBeVisible()
  })
})

test.describe('suggestions', () => {
  test('are YouTube Music tracks that are not in the library yet', async ({ page }) => {
    await page.goto('/catalog')
    await expect(page.getByText('✦ suggestions for you')).toBeVisible()
    const add = page.getByRole('button', { name: '⬇ add' })
    await expect(add.first()).toBeVisible()
    const titles = await page.getByTitle('preview without downloading').count()
    expect(titles).toBeGreaterThan(0)
    const known = new Set(world.tracks.filter((t) => libraryIds.has(t.id)).map((t) => t.title))
    const shown = await page.locator('[title]').evaluateAll((els) => els.map((e) => e.getAttribute('title')))
    const suggestionTitles = world.tracks.filter((t) => !libraryIds.has(t.id)).map((t) => t.title)
    expect(shown.some((t) => t && suggestionTitles.includes(t))).toBe(true)
    expect(shown.filter((t) => t && known.has(t) && suggestionTitles.includes(t))).toHaveLength(0)
  })

  test('↻ asks for a different set', async ({ page }) => {
    await page.goto('/catalog')
    await expect(page.getByRole('button', { name: '⬇ add' }).first()).toBeVisible()
    const again = page.waitForResponse((r) => /\/api\/catalog\/suggestions\?.*refresh=1/.test(r.url()) && r.ok())
    await page.getByRole('button', { name: 'show a different set of suggestions' }).click()
    await again
    await expect(page.getByRole('button', { name: '⬇ add' }).first()).toBeVisible()
  })

  test('⬇ add downloads a suggestion into the catalog', async ({ page }) => {
    await page.goto('/catalog')
    const add = page.getByTitle('download mp3 · 320 and add to the catalog').first()
    await expect(add).toHaveText('⬇ add')
    const title = (await add.locator('xpath=..').locator('div[title]').first().getAttribute('title'))!
    expect(library.map((t) => t.title)).not.toContain(title)
    await add.click()
    await expect(add).toHaveText('✓ added', { timeout: 20_000 })

    await page.getByRole('textbox', { name: 'search the catalog and youtube music' }).fill(title)
    await expect(catalogRow(page, title)).toBeVisible()
  })

  test('preview streams a suggestion without downloading it', async ({ page }) => {
    await page.goto('/catalog')
    const preview = page.getByTitle('preview without downloading').first()
    await expect(preview).toBeAttached()
    const stream = page.waitForResponse((r) => r.url().includes('/api/preview/') && r.status() < 300)
    await preview.click({ force: true })
    await stream
    await expectAudible(page)
  })
})

test.describe('full catalog', () => {
  test('lists every downloaded track and sorts it', async ({ page }) => {
    await openFullCatalog(page)
    await expect(page.getByText(`${library.length} tracks`)).toBeVisible()
    await expect(catalogRows(page)).toHaveCount(library.length)

    await page.getByRole('button', { name: 'title a→z' }).click()
    const sorted = [...library].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }))
    await expect(catalogRows(page).first()).toHaveAccessibleName(`play ${sorted[0].title}`)

    await page.getByRole('button', { name: 'artist a→z' }).click()
    await expect(catalogRows(page).first()).toContainText('Aurora Lane')

    await page.getByRole('button', { name: '♥ most saved' }).click()
    // Fuego Lento is in four libraries in the seed — more than any other track.
    await expect(catalogRows(page).first()).toHaveAccessibleName('play Fuego Lento')

    await page.getByRole('button', { name: 'newest' }).click()
    await expect(catalogRows(page).first()).toHaveAccessibleName(`play ${library.at(-1)!.title}`)
  })

  test('▶ play all queues the whole catalog', async ({ page }) => {
    await openFullCatalog(page)
    await page.getByRole('button', { name: 'title a→z' }).click()
    const first = [...library].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }))[0]
    await expect(catalogRows(page).first()).toHaveAccessibleName(`play ${first.title}`)
    await page.getByRole('button', { name: '▶ play all' }).click()
    await expectNowPlaying(page, first.title)
    await expect(playerBar(page).root.getByText(`1/${library.length}`)).toBeVisible()
  })

  test('"more like this" opens a radio seeded from a track', async ({ page }) => {
    await openFullCatalog(page)
    await page.getByRole('button', { name: 'title a→z' }).click()
    const row = catalogRows(page).first()
    const seedTitle = (await row.getAttribute('aria-label'))!.replace(/^play /, '')
    await openTrackMenu(row)
    await page.getByRole('button', { name: /more like this/ }).click()
    await expect(page.getByText('≈ radio')).toBeVisible()
    await expect(page.getByText(seedTitle).first()).toBeVisible()
    await expect(page.getByRole('button', { name: /^play / }).first()).toBeVisible()
    await page.getByRole('button', { name: '▶ play all' }).click()
    await expectAudible(page)
  })
})
