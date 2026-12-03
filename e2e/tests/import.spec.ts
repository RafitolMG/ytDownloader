import type { Page } from '@playwright/test'
import { catalogRow, expect, holdProgressSocketUntilFinished, test, world } from './fixtures'

const source = (page: Page) => page.getByRole('textbox', { name: 'Link or list' })
const importButton = (page: Page) => page.getByRole('button', { name: 'Import', exact: true })
const complete = (page: Page) => page.getByText('Import complete', { exact: true })
const count = (page: Page, text: string) => page.getByRole('main').getByText(text, { exact: true })

/** Reach /import the way a user does: the profile menu (sidebar on desktop,
 *  top bar on phones). */
async function openImport(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('menuitem', { name: 'Import' }).click()
  await expect(page).toHaveURL(/\/import$/)
  await expect(page.getByRole('heading', { name: 'Import', level: 1 })).toBeVisible()
}

/** The import's "Open Liked" link, then the songs in a freshly loaded Liked
 *  Songs (following the link in-app has its own test below). */
async function expectLiked(page: Page, titles: string[]) {
  await expect(page.getByRole('link', { name: 'Open Liked' })).toHaveAttribute('href', '/playlists/liked')
  await page.goto('/playlists/liked')
  const box = page.getByRole('textbox', { name: 'Search in playlist' })
  for (const title of titles) {
    await box.fill(title)
    await expect(catalogRow(page, title)).toBeVisible()
  }
}

test('import a public Spotify playlist', async ({ page }) => {
  const sp = world.spotify[0]
  await openImport(page)
  await expect(importButton(page)).toBeDisabled()
  await source(page).fill(`https://open.spotify.com/playlist/${sp.id}`)
  await importButton(page).click()

  await expect(complete(page)).toBeVisible()
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
  await expect(count(page, '2 new')).toBeVisible()
  await expect(count(page, '1 already had')).toBeVisible()
  await expect(count(page, '1 no match')).toBeVisible()
  await expect(page.getByRole('heading', { name: "Couldn't import (1)" })).toBeVisible()
  await expect(page.getByText('Imaginary Song Nobody Recorded')).toBeVisible()
  await expect(importButton(page)).toBeEnabled()

  await expectLiked(page, ['Verano Eterno', 'Late Bus Home', 'Paper Lanterns'])
})

test('import a pasted "Artist - Title" list @mobile', async ({ page }) => {
  await openImport(page)
  await source(page).fill('Glass Harbor - Driftwood\nNeon Drive 84 - Chrome Horizon\n')
  await importButton(page).click()
  await expect(page.getByRole('button', { name: 'Importing…' })).toBeDisabled()
  await expect(source(page)).toBeDisabled()
  await expect(complete(page)).toBeVisible()
  await expect(count(page, '1 new')).toBeVisible()
  await expect(count(page, '1 already had')).toBeVisible()
  await expect(page.getByRole('heading', { name: /^Couldn't import/ })).toHaveCount(0)

  await expectLiked(page, ['Driftwood', 'Chrome Horizon'])
})

test('upload a CSV tracklist', async ({ page }) => {
  await openImport(page)
  await page.getByLabel('Upload CSV').setInputFiles({
    name: 'tracks.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from("artist,title\nThe Blue Lantern Trio,Midnight at Mabel's\nSolenne,Signal Lost\n"),
  })
  await expect(source(page)).toHaveValue(/Midnight at Mabel's/)
  await importButton(page).click()
  await expect(complete(page)).toBeVisible()
  await expect(count(page, '2 new')).toBeVisible()

  await expectLiked(page, ["Midnight at Mabel's", 'Signal Lost'])
})

test('an import that finishes before the progress socket connects still shows its result', async ({ page, apiURL }) => {
  const sp = world.spotify[0]
  await holdProgressSocketUntilFinished(page, apiURL)
  await openImport(page)
  await source(page).fill(`https://open.spotify.com/playlist/${sp.id}`)
  await importButton(page).click()
  await expect(complete(page)).toBeVisible()
  await expect(count(page, '2 new')).toBeVisible()
  await expect(page.getByText(sp.name)).toBeVisible()
})

test('a private or unknown Spotify playlist is reported', async ({ page }) => {
  await openImport(page)
  await source(page).fill('https://open.spotify.com/playlist/0000000000000000000000')
  await importButton(page).click()
  await expect(page.getByText('Import failed', { exact: true })).toBeVisible()
  await expect(complete(page)).toHaveCount(0)
  // The source stays editable for another try.
  await expect(source(page)).toBeEditable()
  await expect(importButton(page)).toBeEnabled()
})

// Liked Songs caches the library forever, so the import has to refresh it.
test('"Open Liked" shows the imported songs without a reload', async ({ page }) => {
  await openImport(page)
  await source(page).fill('Glass Harbor - Driftwood\n')
  await importButton(page).click()
  await expect(complete(page)).toBeVisible()
  await page.getByRole('link', { name: 'Open Liked' }).click()
  await expect(page).toHaveURL(/\/playlists\/liked$/)
  await page.getByRole('textbox', { name: 'Search in playlist' }).fill('Driftwood')
  await expect(catalogRow(page, 'Driftwood')).toBeVisible()
})
