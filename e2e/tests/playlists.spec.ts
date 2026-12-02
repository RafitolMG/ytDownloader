import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import {
  byId,
  catalogRow,
  expect,
  expectAudible,
  expectNowPlaying,
  openFullCatalog,
  openTrackMenu,
  seedPlaylist,
  test,
  toast,
} from './fixtures'

const lateNight = seedPlaylist('late_night')
const lateNightTitles = lateNight.track_ids.map((id) => byId(id).title)
const rows = (page: Page) => page.getByRole('button', { name: /^play / })
const expectOrder = (page: Page, titles: string[]) =>
  expect.poll(() => rows(page).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual(
    titles.map((t) => `play ${t}`),
  )
const orderSaved = (page: Page) =>
  page.waitForResponse((r) => r.url().endsWith('/api/playlists/pl-late_night/order') && r.ok())

async function openPlaylist(page: Page, name: string) {
  await page.goto('/playlists')
  await page.getByRole('link', { name: new RegExp(name) }).click()
  await expect(page.getByRole('heading', { name })).toBeVisible()
}

test('lists my playlists with liked songs first, and public ones from the crew @mobile', async ({ page }) => {
  await page.goto('/playlists')
  const mine = ['Late Night Drive', 'Gym Rotation', 'Sunday Chill']
  for (const name of mine) await expect(page.getByRole('link', { name: new RegExp(name) })).toBeVisible()
  await expect(page.getByRole('link', { name: /Liked Songs/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Late Night Drive/ })).toContainText(`${lateNight.track_ids.length} tracks`)
  await expect(page.getByRole('link', { name: /Marta's Picks/ })).toHaveCount(0)

  await page.getByRole('button', { name: '◉ public' }).click()
  await expect(page.getByRole('link', { name: /Marta's Picks/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Gym Rotation/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Liked Songs/ })).toHaveCount(0)
})

// BUG: the "◉ public" tab (frontend/src/pages/PlaylistsPage.tsx:74) renders
// every playlist the API returns for the unscoped query — which includes the
// caller's own *private* ones — so private playlists show up under "public"
// (and its "nobody has published a public playlist yet" empty state can never
// appear for anyone who has a private playlist).
test('the public tab lists only public playlists', async ({ page }) => {
  test.fail()
  await page.goto('/playlists')
  await page.getByRole('button', { name: '◉ public' }).click()
  await expect(page.getByRole('link', { name: /Marta's Picks/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Late Night Drive/ })).toHaveCount(0, { timeout: 3_000 })
})

test('create a playlist from the playlists page', async ({ page }) => {
  await page.goto('/playlists')
  await page.getByRole('button', { name: '+ new' }).click()
  const dialog = page.getByRole('dialog', { name: 'new playlist' })
  await expect(dialog.getByRole('button', { name: 'create' })).toBeDisabled()
  await dialog.getByRole('textbox', { name: 'name' }).fill('Rainy Commute')
  await dialog.getByRole('textbox', { name: /description/ }).fill('for the 8:15 bus')
  await dialog.getByRole('button', { name: '◉ public' }).click()
  await dialog.getByRole('button', { name: 'create' }).click()
  await expect(toast(page, 'playlist created')).toBeVisible()
  await expect(dialog).toBeHidden()

  const card = page.getByRole('link', { name: /Rainy Commute/ })
  await expect(card).toContainText('◉ public')
  await expect(card).toContainText('0 tracks')
  await card.click()
  await expect(page.getByText('◉ public playlist')).toBeVisible()
  await expect(page.getByText('for the 8:15 bus')).toBeVisible()
  await expect(page.getByText('⊹ no tracks yet ⊹')).toBeVisible()
})

test('cancel discards the new-playlist dialog', async ({ page }) => {
  await page.goto('/playlists')
  await page.getByRole('button', { name: '+ new' }).click()
  const dialog = page.getByRole('dialog', { name: 'new playlist' })
  await dialog.getByRole('textbox', { name: 'name' }).fill('Never Saved')
  await dialog.getByRole('button', { name: 'cancel' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('link', { name: /Never Saved/ })).toHaveCount(0)
})

test('add a catalog track to an existing playlist', async ({ page }) => {
  await openFullCatalog(page)
  await openTrackMenu(catalogRow(page, 'Midnight Frequency'))
  await page.getByRole('button', { name: /^Sunday Chill/ }).click()
  await expect(toast(page, 'added to playlist')).toBeVisible()

  await openPlaylist(page, 'Sunday Chill')
  await expect(page.getByText(`${seedPlaylist('sunday').track_ids.length + 1} tracks`)).toBeVisible()
  await expect(rows(page).last()).toHaveAccessibleName('play Midnight Frequency')
})

test('create a playlist straight from a track menu', async ({ page }) => {
  await openFullCatalog(page)
  await openTrackMenu(catalogRow(page, 'Basement Show'))
  await page.getByRole('textbox', { name: 'new playlist name' }).fill('Garage Nights')
  await page.getByRole('button', { name: '+ new' }).click()
  await expect(toast(page, 'playlist created — track added')).toBeVisible()

  await openPlaylist(page, 'Garage Nights')
  await expect(page.getByText('◌ private playlist')).toBeVisible()
  await expect(rows(page)).toHaveCount(1)
  await expect(catalogRow(page, 'Basement Show')).toBeVisible()
})

test('play all, and clicking a row plays from there', async ({ page }) => {
  await openPlaylist(page, 'Late Night Drive')
  await expect(page.getByText('neon, rain and empty highways')).toBeVisible()
  await catalogRow(page, lateNightTitles[2]).click()
  await expectNowPlaying(page, lateNightTitles[2])
  await expectAudible(page)
  await page.getByRole('button', { name: '▶ play all' }).click()
  await expectNowPlaying(page, lateNightTitles[0])
})

test('rename, describe and publish a playlist', async ({ page }) => {
  await openPlaylist(page, 'Sunday Chill')
  await expect(page.getByText('◌ private playlist')).toBeVisible()
  await expect(page.getByRole('button', { name: '◈ share' })).toHaveCount(0)

  await page.getByRole('button', { name: '✎ edit' }).click()
  const dialog = page.getByRole('dialog', { name: 'edit playlist' })
  await expect(dialog.getByRole('textbox', { name: 'name' })).toHaveValue('Sunday Chill')
  await dialog.getByRole('textbox', { name: 'name' }).fill('Sunday Reset')
  await dialog.getByRole('textbox', { name: 'description' }).fill('coffee, plants, no notifications')
  await dialog.getByRole('button', { name: '◉ public' }).click()
  // Submitted from the keyboard: the save button itself is covered (see below).
  await dialog.getByRole('textbox', { name: 'name' }).press('Enter')
  await expect(toast(page, 'playlist updated')).toBeVisible()

  await expect(page.getByRole('heading', { name: 'Sunday Reset' })).toBeVisible()
  await expect(page.getByText('coffee, plants, no notifications')).toBeVisible()
  await expect(page.getByText('◉ public playlist')).toBeVisible()
  await expect(page.getByRole('button', { name: '◈ share' })).toBeVisible()

  await page.goto('/playlists')
  await page.getByRole('button', { name: '◉ public' }).click()
  await expect(page.getByRole('link', { name: /Sunday Reset/ })).toBeVisible()
})

// BUG: EditPlaylistButton renders its `fixed inset-0 z-50` overlay inside the
// page <header class="card-vapor"> (frontend/src/pages/PlaylistDetailPage.tsx:193,
// overlay at :600). `.card-vapor` sets backdrop-filter (index.css:235), which
// makes the header the containing block and stacking context for that overlay:
// the dialog is clipped to the header area and the track list paints over it,
// so its lower half — including "save" and "cancel" — can't be clicked.
test('the edit-playlist dialog save button is clickable', async ({ page }) => {
  test.fail()
  await openPlaylist(page, 'Sunday Chill')
  await page.getByRole('button', { name: '✎ edit' }).click()
  const dialog = page.getByRole('dialog', { name: 'edit playlist' })
  await dialog.getByRole('textbox', { name: 'name' }).fill('Sunday Reset')
  await dialog.getByRole('button', { name: 'save' }).click({ timeout: 3_000 })
  await expect(toast(page, 'playlist updated')).toBeVisible()
})

test('share copies a link to a public playlist', async ({ page, context, baseURL }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL })
  await openPlaylist(page, 'Gym Rotation')
  await page.getByRole('button', { name: '◈ share' }).click()
  await expect(toast(page, 'share link copied')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${baseURL}/playlists/pl-gym`)
})

test('drag a track to reorder, and the order sticks', async ({ page }) => {
  await openPlaylist(page, 'Late Night Drive')
  const first = catalogRow(page, lateNightTitles[0])
  const third = catalogRow(page, lateNightTitles[2])
  const saved = orderSaved(page)
  await first.dragTo(third)
  await saved

  const expected = [lateNightTitles[1], lateNightTitles[2], lateNightTitles[0], ...lateNightTitles.slice(3)]
  await expectOrder(page, expected)
  await page.reload()
  await expectOrder(page, expected)
})

test('remove a track, then undo', async ({ page }) => {
  await openPlaylist(page, 'Late Night Drive')
  await catalogRow(page, 'Laser Grid').getByTitle('remove from playlist').click()
  await expect(toast(page, 'removed from playlist')).toBeVisible()
  await expect(catalogRow(page, 'Laser Grid')).toHaveCount(0)
  await expect(page.getByText(`${lateNightTitles.length - 1} tracks`)).toBeVisible()

  await toast(page, 'removed from playlist').getByRole('button', { name: /undo/ }).click()
  await expect(catalogRow(page, 'Laser Grid')).toBeVisible()
  await expect(page.getByText(`${lateNightTitles.length} tracks`)).toBeVisible()
})

test('delete asks for confirmation first', async ({ page }) => {
  await openPlaylist(page, 'Gym Rotation')
  await page.getByRole('button', { name: '✕ delete' }).click()
  await page.getByTitle('cancel').click()
  await expect(page.getByRole('heading', { name: 'Gym Rotation' })).toBeVisible()

  await page.getByRole('button', { name: '✕ delete' }).click()
  await page.getByTitle('confirm').click()
  await expect(toast(page, 'playlist deleted')).toBeVisible()
  await expect(page).toHaveURL(/\/playlists$/)
  await expect(page.getByRole('link', { name: /Late Night Drive/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Gym Rotation/ })).toHaveCount(0)
})

test("someone else's public playlist is read-only but playable", async ({ page }) => {
  await page.goto('/playlists')
  await page.getByRole('button', { name: '◉ public' }).click()
  await page.getByRole('link', { name: /Marta's Picks/ }).click()
  await expect(page.getByRole('heading', { name: "Marta's Picks" })).toBeVisible()
  await expect(page.getByRole('button', { name: '✎ edit' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '✕ delete' })).toHaveCount(0)
  await expect(page.getByTitle('remove from playlist')).toHaveCount(0)
  await page.getByRole('button', { name: '▶ play all' }).click()
  await expectNowPlaying(page, 'Fuego Lento')
})

async function exportLateNight(page: Page, outPath: string) {
  await openPlaylist(page, 'Late Night Drive')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '⬇ export' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('Late_Night_Drive.json')
  await file.saveAs(outPath)
  return JSON.parse(readFileSync(outPath, 'utf8'))
}

async function importJson(page: Page, data: unknown) {
  await page.goto('/playlists')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '⬆ import' }).click()
  await (await chooser).setFiles({
    name: 'copy.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  })
}

test('export to JSON and import it back as a new playlist', async ({ page }, testInfo) => {
  const data = await exportLateNight(page, testInfo.outputPath('export.json'))
  expect(data.name).toBe('Late Night Drive')
  expect(data.description).toBe(lateNight.description)
  expect(data.tracks.map((t: { title: string }) => t.title)).toEqual(lateNightTitles)

  const unknown = { video_id: 'zzzzzzzzzzz', codec: 'mp3', bitrate: '320', title: 'Not Downloaded' }
  await importJson(page, { ...data, name: 'Late Night Copy', tracks: [...data.tracks, unknown] })
  await expect(
    toast(page, `imported "Late Night Copy" — ${lateNightTitles.length} added, 1 not in catalog yet`),
  ).toBeVisible()
  await page.getByRole('link', { name: /Late Night Copy/ }).click()
  await expect(page.getByRole('heading', { name: 'Late Night Copy' })).toBeVisible()
  await expect(page.getByText('◌ private playlist')).toBeVisible()
  await expect(page.getByText(`${lateNightTitles.length} tracks`)).toBeVisible()
  for (const t of lateNightTitles) await expect(catalogRow(page, t)).toBeVisible()
})

// BUG: ImportButton (frontend/src/pages/PlaylistsPage.tsx:190-196) fires every
// addToPlaylist POST at once via Promise.allSettled, so tracks land in whatever
// order the requests finish and an imported playlist loses its order. Holding
// back the first request makes the race deterministic.
test('importing a playlist keeps its track order', async ({ page }, testInfo) => {
  test.fail()
  const data = await exportLateNight(page, testInfo.outputPath('export.json'))
  let held: import('@playwright/test').Route | undefined
  let settled = 0
  await page.route('**/api/playlists/*/tracks', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    if (!held) {
      held = route
      return
    }
    await route.fulfill({ response: await route.fetch() })
    if (++settled === data.tracks.length - 1) await held.continue()
  })
  await importJson(page, { ...data, name: 'Late Night Copy' })
  await expect(toast(page, `imported "Late Night Copy" — ${lateNightTitles.length} added`)).toBeVisible()
  await page.getByRole('link', { name: /Late Night Copy/ }).click()
  await expect(page.getByRole('heading', { name: 'Late Night Copy' })).toBeVisible()
  await expect(page.getByText(`${lateNightTitles.length} tracks`)).toBeVisible()
  await expectOrder(page, lateNightTitles)
})

test('a broken playlist file is rejected', async ({ page }) => {
  await page.goto('/playlists')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '⬆ import' }).click()
  await (await chooser).setFiles({ name: 'oops.json', mimeType: 'application/json', buffer: Buffer.from('{not json') })
  await expect(toast(page, 'import failed — invalid playlist file')).toBeVisible()
})
