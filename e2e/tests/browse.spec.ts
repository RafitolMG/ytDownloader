import type { APIRequestContext, Page } from '@playwright/test'
import {
  byId,
  catalogRow,
  expect,
  expectAudible,
  expectNowPlaying,
  library,
  openFullCatalog,
  openTrackMenu,
  playerBar,
  test,
  trackMenu,
  trackRow,
  world,
} from './fixtures'

type Mix = { id: string; title: string; subtitle: string; tracks: { title: string }[]; external: { title: string }[] }

const main = (page: Page) => page.getByRole('main')

/** A titled block of a page (a home shelf, the "To discover" list…). The
 *  <section>s carry no accessible name, so find them by their heading. */
const section = (page: Page, heading: string) =>
  page.locator('section').filter({ has: page.getByRole('heading', { name: heading, exact: true }) })

const MIXES = 'Your daily mixes'
const SUGGESTIONS = 'Suggested for you'

// The lineup the home page asks for: stable within a day, so the API and the
// page agree on it.
async function dailyMixes(request: APIRequestContext, apiURL: string): Promise<Mix[]> {
  const res = await request.get(`${apiURL}/api/catalog/daily-mixes?count=6&size=40`)
  expect(res.ok()).toBeTruthy()
  return (await res.json()).mixes
}

async function firstSuggestion(request: APIRequestContext, apiURL: string): Promise<string> {
  const res = await request.get(`${apiURL}/api/catalog/suggestions?limit=18`)
  expect(res.ok()).toBeTruthy()
  return (await res.json()).external[0].title
}

const byTitle = [...library].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }))
const rowButtons = (page: Page) => main(page).getByRole('button', { name: /^Play: / })
const libraryTitles = new Set(library.map((t) => t.title))

test.describe('home', () => {
  test('greets the user and lays out every shelf @mobile', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Good (morning|afternoon|evening), dev$/)

    // Quick tiles: Liked Songs and my playlists.
    for (const name of ['Liked Songs', 'Late Night Drive', 'Gym Rotation', 'Sunday Chill']) {
      await expect(main(page).getByRole('button', { name, exact: true })).toBeVisible()
    }

    // Most recent play first.
    await expect(section(page, 'Recently played').getByRole('button', { name: /^Chrome Horizon/ })).toBeVisible()
    await expect(section(page, MIXES).getByRole('link').first()).toBeVisible()
    await expect(section(page, 'Your artists').getByRole('link').first()).toContainText('Neon Drive 84')
    await expect(section(page, 'Your top this month').getByRole('button', { name: /^Chrome Horizon/ })).toBeVisible()
    await expect(section(page, SUGGESTIONS).getByRole('button', { name: 'Download to library' }).first()).toBeVisible()
    await expect(section(page, 'Explore').getByRole('link', { name: 'Lo-Fi', exact: true })).toBeVisible()
    // The crew's latest downloads, with who added them.
    await expect(trackRow(page, 'Supernova Summer')).toContainText('marta added')
  })

  test('a quick tile opens its playlist', async ({ page }) => {
    await page.goto('/')
    await main(page).getByRole('button', { name: 'Late Night Drive', exact: true }).click()
    await expect(page).toHaveURL(/\/playlists\/pl-late_night$/)
    await expect(page.getByRole('heading', { name: 'Late Night Drive', level: 1 })).toBeVisible()
  })

  test('the top of the month links to the full stats', async ({ page }) => {
    await page.goto('/')
    await section(page, 'Your top this month').getByRole('link', { name: 'Your top this month' }).click()
    await expect(page).toHaveURL(/\/stats$/)
    await expect(page.getByRole('heading', { name: 'Stats', level: 1 })).toBeVisible()
  })
})

test.describe('artwork', () => {
  // Real thumbnails come square, 16:9, 4:3 or even portrait; a shelf card must
  // not take its artwork's own size.
  const SIZES = [[120, 120], [52, 52], [640, 360], [110, 230], [480, 360], [1280, 720]]

  test('shelf cards keep one size and square covers whatever the artwork @mobile', async ({ page }) => {
    let n = 0
    await page.route(
      (url) => /\.(jpe?g|png|webp)$|ytimg|googleusercontent/.test(url.href),
      (route) => {
        const [w, h] = SIZES[n++ % SIZES.length]
        return route.fulfill({
          contentType: 'image/svg+xml',
          body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#b537f2"/></svg>`,
        })
      },
    )
    await page.goto('/')
    await expect(section(page, SUGGESTIONS).locator('.cover img').first()).toBeVisible()
    await page.waitForLoadState('networkidle')

    const shelves = await page.locator('.shelf').evaluateAll((els) =>
      els.map((el) => [...el.children].map((c) => Math.round(c.getBoundingClientRect().width))),
    )
    expect(shelves.length).toBeGreaterThan(0)
    for (const widths of shelves) expect(new Set(widths).size, `item widths ${widths.join(',')}`).toBe(1)

    const covers = await page.locator('main .cover:not(.aspect-video)').evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => Math.abs(r.width - r.height)),
    )
    expect(covers.length).toBeGreaterThan(0)
    for (const diff of covers) expect(diff).toBeLessThan(1.5)
  })
})

test.describe('daily mixes', () => {
  test('a mix opens into a playable tracklist @mobile', async ({ page, request, apiURL }) => {
    const mix = (await dailyMixes(request, apiURL)).find((m) => m.tracks.length > 0)!
    await page.goto('/')
    await section(page, MIXES).getByRole('link', { name: mix.title }).click()
    await expect(page).toHaveURL(`/mixes/${encodeURIComponent(mix.id)}`)
    await expect(page.getByRole('heading', { name: mix.title, level: 1 })).toBeVisible()
    await expect(catalogRow(page, mix.tracks[0].title)).toBeVisible()

    await main(page).getByRole('button', { name: 'Play', exact: true }).click()
    await expectNowPlaying(page, mix.tracks[0].title)
    await expectAudible(page)

    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { name: MIXES })).toBeVisible()
  })

  test('the play badge plays a mix straight from its card @mobile', async ({ page, request, apiURL }) => {
    const mix = (await dailyMixes(request, apiURL)).find((m) => m.tracks.length > 0)!
    await page.goto('/')
    await section(page, MIXES).getByRole('button', { name: `Play: ${mix.title}`, exact: true }).click()
    await expect(playerBar(page).root).toBeVisible()
    await expectNowPlaying(page, mix.tracks[0].title)
    await expectAudible(page)
    await expect(page).toHaveURL(/\/$/)
  })

  test('re-rolling asks the server for a new set', async ({ page }) => {
    await page.goto('/')
    await expect(section(page, MIXES).getByRole('link').first()).toBeVisible()
    const reroll = page.waitForRequest((r) => /\/api\/catalog\/daily-mixes\?.*refresh=1/.test(r.url()))
    await section(page, MIXES).getByRole('button', { name: 'Another batch' }).click()
    await reroll
    await expect(section(page, MIXES).getByRole('link').first()).toBeVisible()
  })

  test('a mix that no longer exists says so and leads home', async ({ page }) => {
    await page.goto('/mixes/mix-19890101-0')
    await expect(page.getByText('This mix is gone')).toBeVisible()
    await main(page).getByRole('link', { name: 'Back home' }).click()
    await expect(page).toHaveURL(/\/$/)
  })
})

test.describe('categories', () => {
  test('Explore lists every genre and a tile opens its page @mobile', async ({ page }) => {
    await page.goto('/')
    const explore = section(page, 'Explore')
    for (const name of ['Lo-Fi', 'Reggaetón', 'Synthwave', 'Pop', 'Rock', 'Electrónica', 'Hip-Hop', 'Jazz', 'Indie', 'Latino', 'Chill', 'Workout']) {
      await expect(explore.getByRole('link', { name, exact: true })).toBeVisible()
    }

    await explore.getByRole('link', { name: 'Lo-Fi', exact: true }).click()
    await expect(page).toHaveURL(/\/categories\/lofi$/)
    await expect(page.getByRole('heading', { name: 'Lo-Fi', level: 1 })).toBeVisible()
    // Downloaded tracks of the genre, then candidates still on YouTube Music.
    await expect(catalogRow(page, 'Tea at 3am')).toBeVisible()
    await expect(section(page, 'On YouTube Music').getByRole('button', { name: 'Listen without downloading: Paper Moon Beat' })).toBeVisible()
    await expect(main(page).getByRole('button', { name: /^Download all \(\d+\)$/ })).toBeVisible()

    await catalogRow(page, 'Tea at 3am').click()
    await expectNowPlaying(page, 'Tea at 3am')
    await expectAudible(page)

    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Explore' })).toBeVisible()
  })

  test('a genre with nothing downloaded still offers YouTube Music picks', async ({ page }) => {
    const jazz = world.tracks.filter((t) => t.genre === 'jazz')
    await page.goto('/categories/jazz')
    await expect(page.getByRole('heading', { name: 'Jazz', level: 1 })).toBeVisible()
    await expect(rowButtons(page)).toHaveCount(0)
    await expect(main(page).getByRole('button', { name: 'Listen without downloading: Blue Lantern Waltz' })).toBeVisible()
    // With nothing downloaded the header button previews instead of playing.
    await expect(main(page).getByRole('button', { name: 'Listen without downloading', exact: true })).toBeVisible()

    await main(page).getByRole('button', { name: `Download all (${jazz.length})` }).click()
    await expect(page.getByRole('status').filter({ hasText: `${jazz.length} queued` })).toBeVisible()
    await expect(main(page).getByRole('button', { name: /^(Downloading \d+\/\d+|All downloaded)$/ })).toBeVisible()

    await page.getByRole('link', { name: 'Downloads', exact: true }).click()
    await expect(page.getByTestId('job-row').filter({ hasText: 'Blue Lantern Waltz' })).toBeVisible()
  })
})

test.describe('suggestions', () => {
  test('are YouTube Music tracks that are not in the library yet', async ({ page }) => {
    await page.goto('/')
    const shelf = section(page, SUGGESTIONS)
    await expect(shelf.getByText('Close to what you have · not downloaded')).toBeVisible()
    await expect(shelf.getByRole('button', { name: 'Download to library' }).first()).toBeVisible()

    const notDownloaded = world.tracks.filter((t) => !libraryTitles.has(t.title)).map((t) => t.title)
    let shown = 0
    for (const title of notDownloaded) shown += await shelf.getByText(title, { exact: true }).count()
    expect(shown).toBeGreaterThan(0)
    for (const title of libraryTitles) await expect(shelf.getByText(title, { exact: true })).toHaveCount(0)
  })

  test('re-rolling asks for a different set', async ({ page }) => {
    await page.goto('/')
    const shelf = section(page, SUGGESTIONS)
    await expect(shelf.getByRole('button', { name: 'Download to library' }).first()).toBeVisible()
    const again = page.waitForResponse((r) => /\/api\/catalog\/suggestions\?.*refresh=1/.test(r.url()) && r.ok())
    await shelf.getByRole('button', { name: 'Another batch' }).click()
    await again
    await expect(shelf.getByRole('button', { name: 'Download to library' }).first()).toBeVisible()
  })

  test('the download button adds a suggestion to the catalog', async ({ page, request, apiURL }) => {
    const title = await firstSuggestion(request, apiURL)
    expect(libraryTitles).not.toContain(title)
    await page.goto('/')
    const shelf = section(page, SUGGESTIONS)
    await shelf.getByRole('button', { name: 'Download to library' }).first().click()
    await expect(shelf.getByRole('button', { name: 'In your library' })).toHaveCount(1, { timeout: 20_000 })

    await openFullCatalog(page)
    await page.getByRole('textbox', { name: 'Filter' }).fill(title)
    await expect(catalogRow(page, title)).toBeVisible()
  })

  test('tapping a suggestion previews it without downloading', async ({ page, request, apiURL }) => {
    const title = await firstSuggestion(request, apiURL)
    await page.goto('/')
    const stream = page.waitForResponse((r) => r.url().includes('/api/preview/') && r.status() < 300)
    await section(page, SUGGESTIONS).getByRole('button', { name: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).click()
    await stream
    await expectNowPlaying(page, title)
    await expectAudible(page)
  })
})

test.describe('full catalog', () => {
  test('lists every downloaded track and sorts it', async ({ page }) => {
    await openFullCatalog(page)
    await expect(page.getByRole('tab', { name: 'Newest' })).toHaveAttribute('aria-selected', 'true')
    await expect(rowButtons(page).first()).toHaveAccessibleName(`Play: ${library.at(-1)!.title}`)

    await page.getByRole('tab', { name: 'Title A-Z' }).click()
    await expect(rowButtons(page).first()).toHaveAccessibleName(`Play: ${byTitle[0].title}`)
    // The list is virtualised: the last track only mounts once scrolled to.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await expect(catalogRow(page, byTitle.at(-1)!.title)).toBeVisible()
    await page.evaluate(() => window.scrollTo(0, 0))

    await page.getByRole('tab', { name: 'Artist A-Z' }).click()
    await expect(main(page).getByRole('listitem').first()).toContainText('Aurora Lane')

    await page.getByRole('tab', { name: 'Most saved' }).click()
    // Fuego Lento is in four libraries in the seed, more than any other track.
    await expect(rowButtons(page).first()).toHaveAccessibleName('Play: Fuego Lento')
  })

  test('playing a row queues the whole catalog', async ({ page }) => {
    await openFullCatalog(page)
    await page.getByRole('tab', { name: 'Title A-Z' }).click()
    await expect(rowButtons(page).first()).toHaveAccessibleName(`Play: ${byTitle[0].title}`)
    await rowButtons(page).first().click()
    await expectNowPlaying(page, byTitle[0].title)
    await playerBar(page).queueButton.click()
    await expect(page.getByTestId('play-queue').getByRole('listitem')).toHaveCount(library.length)
  })

  test('"Song radio" opens a radio seeded from a track @mobile', async ({ page }) => {
    await openFullCatalog(page)
    await page.getByRole('tab', { name: 'Title A-Z' }).click()
    const seed = byTitle[0]
    await expect(rowButtons(page).first()).toHaveAccessibleName(`Play: ${seed.title}`)
    await openTrackMenu(trackRow(page, seed.title))
    await trackMenu(page).getByRole('menuitem', { name: 'Song radio' }).click()

    await expect(page).toHaveURL(`/radio/${seed.id}`)
    await expect(page.getByRole('heading', { name: seed.title, level: 1 })).toBeVisible()
    await expect(main(page).getByText(`Based on ${byId(seed.id).artist}`)).toBeVisible()
    await expect(rowButtons(page).first()).toBeVisible()
    const first = (await rowButtons(page).first().getAttribute('aria-label'))!.replace(/^Play: /, '')

    await main(page).getByRole('button', { name: 'Play', exact: true }).click()
    await expectNowPlaying(page, first)
    await expectAudible(page)
  })
})
