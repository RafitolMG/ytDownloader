import { expect, test } from './fixtures'

test('unknown routes render the 404 page with a way home', async ({ page }) => {
  await page.goto('/definitely/not/a/page')
  await expect(page.getByText('404')).toBeVisible()
  await expect(page.getByText('░▒▓ lost in the void ▓▒░')).toBeVisible()
  await page.getByRole('link', { name: '◀ back to base' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByPlaceholder('search or paste URL...')).toBeVisible()
})

test('/library is an alias for the catalog', async ({ page }) => {
  await page.goto('/library')
  await expect(page).toHaveURL(/\/catalog$/)
  await expect(page.getByRole('textbox', { name: 'search the catalog and youtube music' })).toBeVisible()
})

test('header tabs move between the main sections', async ({ page }) => {
  await page.goto('/')
  const tabs = [
    { name: 'catalog', url: /\/catalog$/, marker: page.getByRole('textbox', { name: 'search the catalog and youtube music' }) },
    { name: 'albums', url: /\/albums$/, marker: page.getByText('░▒▓ albums ▓▒░') },
    { name: 'playlists', url: /\/playlists$/, marker: page.getByText('░▒▓ playlists ▓▒░') },
    { name: 'capture', url: /\/$/, marker: page.getByPlaceholder('search or paste URL...') },
  ]
  for (const t of tabs) {
    await page.getByRole('link', { name: t.name, exact: true }).click()
    await expect(page).toHaveURL(t.url)
    await expect(t.marker).toBeVisible()
  }
})

test('side menu opens secondary pages and closes again', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'open menu' }).click()
  const menu = page.getByRole('dialog', { name: 'menu' })
  await expect(menu).not.toHaveAttribute('inert')
  await expect(menu.getByText('dev')).toBeVisible()
  await menu.getByRole('link', { name: /stats/ }).click()
  await expect(page).toHaveURL(/\/stats$/)
  await expect(page.getByText('★ your stats')).toBeVisible()

  await expect(menu).toHaveAttribute('inert', '')
  await page.getByRole('button', { name: 'open menu' }).click()
  await expect(menu).not.toHaveAttribute('inert')
  await menu.getByRole('button', { name: 'close menu' }).click()
  // The drawer stays mounted off-screen; closed means inert.
  await expect(menu).toHaveAttribute('inert', '')
})
