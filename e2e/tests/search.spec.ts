import type { Page } from '@playwright/test'
import {
  catalogRow,
  expect,
  expectAudible,
  expectNowPlaying,
  openTrackMenu,
  playerBar,
  test,
  track,
  video,
  watchUrl,
} from './fixtures'

const captureInput = (page: Page) => page.getByPlaceholder('search or paste URL...')
const catalogSearch = (page: Page) => page.getByRole('textbox', { name: 'search the catalog and youtube music' })
const externalRow = (page: Page, title: string) =>
  page.getByRole('listitem').filter({ hasText: title }).filter({ has: page.getByRole('button', { name: 'download to catalog' }) })

test.describe('capture page typeahead', () => {
  test('typing shows live top results; Enter shows the full grid', async ({ page }) => {
    await page.goto('/')
    await captureInput(page).fill('bike chain')
    await expect(page.getByText('// top results · enter to see all')).toBeVisible()
    const bike = video(/Bike Chain/)
    await expect(page.getByRole('button', { name: new RegExp(bike.title) })).toBeVisible()

    await captureInput(page).press('Enter')
    await expect(page.getByText('RESULTS')).toBeVisible()
    await expect(page.getByRole('button', { name: new RegExp(bike.title) })).toBeVisible()
  })

  test('arrow keys pick a live result and analyze it', async ({ page }) => {
    await page.goto('/')
    await captureInput(page).fill('fuego lento')
    await expect(page.getByText('// top results · enter to see all')).toBeVisible()
    await captureInput(page).press('ArrowDown')
    await captureInput(page).press('Enter')
    await expect(page.getByText('// signal acquired')).toBeVisible()
    await expect(captureInput(page)).toHaveValue(watchUrl(track('Fuego Lento').id))
    await expect(page.getByRole('button', { name: /♥ add to library/ })).toBeVisible()
  })

  test('Escape closes the dropdown', async ({ page }) => {
    await page.goto('/')
    await captureInput(page).fill('lisbon')
    const header = page.getByText('// top results · enter to see all')
    await expect(header).toBeVisible()
    await captureInput(page).press('Escape')
    await expect(header).toBeHidden()
  })

  test('a query with no matches says so', async ({ page }) => {
    await page.goto('/')
    await captureInput(page).fill('zzqx nothing matches this')
    await captureInput(page).press('Enter')
    await expect(page.getByText('no signals matched. try another keyword.')).toBeVisible()
  })

  test('empty focus shows recent downloads', async ({ page }) => {
    await page.goto('/')
    await captureInput(page).click()
    await expect(page.getByText('// recent downloads')).toBeVisible()
    await expect(page.getByRole('button', { name: /Satellite Heart/ })).toBeVisible()
  })
})

test.describe('catalog search', () => {
  test('finds downloaded tracks and YouTube Music tracks not downloaded yet @mobile', async ({ page }) => {
    await page.goto('/catalog')
    await catalogSearch(page).fill('glass harbor')
    for (const t of ['Paper Lanterns', 'Saltwater Hymn', 'Weathervane']) await expect(catalogRow(page, t)).toBeVisible()
    await expect(page.getByText('↓ found on youtube music · not yet downloaded')).toBeVisible()
    await expect(externalRow(page, 'Driftwood')).toBeVisible()
    await expect(catalogRow(page, 'Driftwood')).toHaveCount(0)
    // The browse home is replaced while searching.
    await expect(page.getByText('◈ daily mixes')).toHaveCount(0)

    await page.getByRole('button', { name: 'clear search' }).click()
    await expect(catalogSearch(page)).toHaveValue('')
    await expect(page.getByText('◈ daily mixes')).toBeVisible()
  })

  test('plays a library result', async ({ page }) => {
    await page.goto('/catalog')
    await catalogSearch(page).fill('lighthouse')
    await catalogRow(page, 'Lighthouse Keeper').click()
    await expectNowPlaying(page, 'Lighthouse Keeper')
    await expectAudible(page)
    expect(await page.locator('audio').getAttribute('src')).toContain(`/api/track/${track('Lighthouse Keeper').id}/stream`)
  })

  test('previews a YouTube Music result without downloading it', async ({ page }) => {
    const t = track('Harbor Lights')
    await page.goto('/catalog')
    await catalogSearch(page).fill('harbor lights')
    const row = externalRow(page, t.title)
    const preview = page.waitForResponse((r) => r.url().includes(`/api/preview/${t.id}`) && r.status() < 300)
    await row.getByRole('button', { name: 'preview' }).click()
    await preview
    await expectAudible(page)
    await expectNowPlaying(page, t.title)
    await expect(row.getByRole('button', { name: 'stop preview' })).toBeVisible()
    await expect(playerBar(page).root.getByRole('button', { name: 'play queue' })).toBeVisible()
  })

  test('downloads a YouTube Music result into the catalog', async ({ page }) => {
    const t = track('Harbor Lights')
    await page.goto('/catalog')
    await catalogSearch(page).fill('harbor lights')
    await externalRow(page, t.title).getByRole('button', { name: 'download to catalog' }).click()
    // Once downloaded it re-renders as a regular, playable catalog row.
    await expect(catalogRow(page, t.title)).toBeVisible({ timeout: 20_000 })
    await expect(externalRow(page, t.title)).toHaveCount(0)
    await catalogRow(page, t.title).click()
    await expectNowPlaying(page, t.title)
    await expectAudible(page)
  })

  test('search results offer the same track menu', async ({ page }) => {
    await page.goto('/catalog')
    await catalogSearch(page).fill('weathervane')
    await openTrackMenu(catalogRow(page, 'Weathervane'))
    await expect(page.getByText('░ add to playlist ░')).toBeVisible()
    await page.getByRole('button', { name: /play next/ }).click()
    await expectNowPlaying(page, 'Weathervane')
  })

  test('nothing matching says so', async ({ page }) => {
    await page.goto('/catalog')
    await catalogSearch(page).fill('qqqzzzxxx')
    await expect(page.getByText('⊹ nothing found ⊹')).toBeVisible()
    await expect(page.getByText('nothing in the catalog or on youtube music matches "qqqzzzxxx"')).toBeVisible()
  })
})
