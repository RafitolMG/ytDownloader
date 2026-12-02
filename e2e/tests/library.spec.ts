import {
  catalogRow,
  expect,
  expectAudible,
  expectNowPlaying,
  liked,
  openFullCatalog,
  test,
  toast,
  track,
} from './fixtures'

const likedRows = (page: import('@playwright/test').Page) => page.getByRole('button', { name: /^play / })
const byTitle = [...liked].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }))
const byArtist = [...liked].sort((a, b) => a.artist.localeCompare(b.artist, undefined, { sensitivity: 'base' }))

test.describe('liked songs', () => {
  test('lists every saved track with a count', async ({ page }) => {
    await page.goto('/playlists/liked')
    await expect(page.getByText(`${liked.length} tracks · your favourites`)).toBeVisible()
    await page.getByRole('button', { name: 'title a→z' }).click()
    for (const t of byTitle.slice(0, 5)) await expect(catalogRow(page, t.title)).toBeVisible()
    // The list is virtualised: the tail renders once scrolled to.
    const last = catalogRow(page, byTitle.at(-1)!.title)
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await expect(last).toBeVisible()
  })

  test('sorts by title and artist, and remembers the choice', async ({ page }) => {
    await page.goto('/playlists/liked')
    await page.getByRole('button', { name: 'title a→z' }).click()
    await expect(likedRows(page).first()).toHaveAccessibleName(`play ${byTitle[0].title}`)
    await expect(likedRows(page).nth(1)).toHaveAccessibleName(`play ${byTitle[1].title}`)

    await page.getByRole('button', { name: 'artist a→z' }).click()
    await expect(likedRows(page).first()).toContainText(byArtist[0].artist)

    await page.reload()
    await expect(likedRows(page).first()).toContainText(byArtist[0].artist)
    expect(await page.evaluate(() => localStorage.getItem('ytdl.liked.sort'))).toBe('artist')
  })

  test('filters by title or artist', async ({ page }) => {
    await page.goto('/playlists/liked')
    const search = page.getByRole('textbox', { name: 'search your liked songs' })
    await search.fill('mila')
    const mila = liked.filter((t) => t.artist === 'Mila Sato')
    await expect(likedRows(page)).toHaveCount(mila.length)
    await search.fill('saltwater')
    await expect(likedRows(page)).toHaveCount(1)
    await expect(catalogRow(page, 'Saltwater Hymn')).toBeVisible()
    await page.getByRole('button', { name: 'clear search' }).click()
    await expect(likedRows(page).first()).toBeVisible()
    await expect(search).toHaveValue('')
  })

  test('play all starts the list from the top', async ({ page }) => {
    await page.goto('/playlists/liked')
    await page.getByRole('button', { name: 'title a→z' }).click()
    await page.getByRole('button', { name: '▶ play all' }).click()
    await expectNowPlaying(page, byTitle[0].title)
    await expectAudible(page)
  })

  test('clicking a row plays that track', async ({ page }) => {
    await page.goto('/playlists/liked')
    await catalogRow(page, 'Night Runner').click()
    await expectNowPlaying(page, 'Night Runner')
    await expectAudible(page)
  })

  test('unlike with undo', async ({ page }) => {
    await page.goto('/playlists/liked')
    const row = catalogRow(page, 'Saltwater Hymn')
    await row.getByRole('button', { name: 'remove from liked songs' }).click()
    await expect(toast(page, 'removed "Saltwater Hymn" from liked')).toBeVisible()
    await expect(row).toHaveCount(0)
    await expect(page.getByText(`${liked.length - 1} tracks · your favourites`)).toBeVisible()

    await toast(page, 'removed "Saltwater Hymn"').getByRole('button', { name: /undo/ }).click()
    await expect(row).toBeVisible()
    await expect(page.getByText(`${liked.length} tracks · your favourites`)).toBeVisible()
  })
})

test.describe('catalog library toggle', () => {
  test('♡ saves a catalog track to liked songs without re-downloading', async ({ page }) => {
    const t = track('Weathervane')
    await openFullCatalog(page)
    const row = catalogRow(page, t.title)
    await row.getByTitle('save to your library — no re-download').click()
    await expect(row.getByTitle('remove from your library')).toBeVisible()

    await page.goto('/playlists/liked')
    await expect(page.getByText(`${liked.length + 1} tracks · your favourites`)).toBeVisible()
    await expect(catalogRow(page, t.title)).toBeVisible()
  })

  test('♥ removes a liked track from the library', async ({ page }) => {
    await openFullCatalog(page)
    const row = catalogRow(page, 'Paper Lanterns')
    await row.getByTitle('remove from your library').click()
    await expect(row.getByTitle('save to your library — no re-download')).toBeVisible()

    await page.goto('/playlists/liked')
    await expect(page.getByText(`${liked.length - 1} tracks · your favourites`)).toBeVisible()
    await expect(catalogRow(page, 'Paper Lanterns')).toHaveCount(0)
  })
})
