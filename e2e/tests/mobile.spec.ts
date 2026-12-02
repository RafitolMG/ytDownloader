import type { Page } from '@playwright/test'
import { byId, catalogRow, expect, expectAudible, expectNowPlaying, playerBar, seedPlaylist, test } from './fixtures'

const bottomNav = (page: Page) => page.getByRole('navigation', { name: 'primary' })
const lateNightTitles = seedPlaylist('late_night').track_ids.map((id) => byId(id).title)

test.describe('phone layout @mobile', () => {
  test('the bottom bar replaces the header tabs', async ({ page }) => {
    await page.goto('/')
    await expect(bottomNav(page)).toBeVisible()
    // The header copies of the same links are hidden on phones.
    await expect(page.getByRole('main').getByRole('link', { name: 'catalog', exact: true })).toBeHidden()

    const stops = [
      { name: 'catalog', url: /\/catalog$/, marker: page.getByRole('textbox', { name: 'search the catalog and youtube music' }) },
      { name: 'albums', url: /\/albums$/, marker: page.getByText('░▒▓ albums ▓▒░') },
      { name: 'playlists', url: /\/playlists$/, marker: page.getByText('░▒▓ playlists ▓▒░') },
      { name: 'capture', url: /\/$/, marker: page.getByPlaceholder('search or paste URL...') },
    ]
    for (const s of stops) {
      await bottomNav(page).getByRole('link', { name: s.name }).click()
      await expect(page).toHaveURL(s.url)
      await expect(s.marker).toBeVisible()
      await expect(bottomNav(page).getByRole('link', { name: s.name })).toHaveClass(/text-hot/)
    }
  })

  test('the side menu reaches the secondary pages', async ({ page }) => {
    await page.goto('/')
    const menu = page.getByRole('dialog', { name: 'menu' })
    for (const [link, marker] of [[/stats/, '★ your stats'], [/import/, '░▒▓ bulk import ▓▒░'], [/settings/, '░▒▓ settings ▓▒░']] as const) {
      await page.getByRole('button', { name: 'open menu' }).click()
      await expect(menu).not.toHaveAttribute('inert')
      await menu.getByRole('link', { name: link }).click()
      await expect(page.getByText(marker)).toBeVisible()
      await expect(menu).toHaveAttribute('inert', '')
    }
  })

  test('the mini player floats above the bottom bar and opens full screen', async ({ page }) => {
    await page.goto('/playlists/pl-late_night')
    await page.getByRole('button', { name: '▶ play all' }).click()
    await expectNowPlaying(page, lateNightTitles[0])
    await expectAudible(page)

    const bar = (await playerBar(page).root.boundingBox())!
    const nav = (await bottomNav(page).boundingBox())!
    expect(bar.y + bar.height).toBeLessThanOrEqual(nav.y + 1)

    await playerBar(page).title.click()
    const close = page.getByRole('button', { name: 'close now playing' })
    await expect(close).toBeVisible()
    await page.getByRole('button', { name: 'shuffle' }).click()
    await page.getByRole('button', { name: /^repeat: / }).last().click()
    await expect(page.getByRole('button', { name: 'repeat: all' }).last()).toBeVisible()
    await close.click()
    await expect(close).toBeHidden()
    await expect(playerBar(page).shuffle).toBeHidden()
  })

  test('the play queue opens full width', async ({ page }) => {
    await page.goto('/playlists/pl-late_night')
    await page.getByRole('button', { name: '▶ play all' }).click()
    await playerBar(page).queueButton.click()
    const queue = page.getByTestId('play-queue')
    await expect(queue.locator('li')).toHaveCount(lateNightTitles.length)
    const box = (await queue.boundingBox())!
    expect(box.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 2)
    await queue.getByRole('button', { name: new RegExp(lateNightTitles[2]) }).click()
    await expectNowPlaying(page, lateNightTitles[2])
  })

  test('▲ / ▼ reorder a playlist without drag and drop', async ({ page }) => {
    await page.goto('/playlists/pl-late_night')
    const rows = page.getByRole('button', { name: /^play / })
    const saved = () => page.waitForResponse((r) => r.url().endsWith('/api/playlists/pl-late_night/order') && r.ok())

    await expect(catalogRow(page, lateNightTitles[0]).getByRole('button', { name: 'move up' })).toBeDisabled()
    let done = saved()
    await catalogRow(page, lateNightTitles[0]).getByRole('button', { name: 'move down' }).click()
    await done
    done = saved()
    await catalogRow(page, lateNightTitles[5]).getByRole('button', { name: 'move up' }).click()
    await done

    const expected = [lateNightTitles[1], lateNightTitles[0], lateNightTitles[2], lateNightTitles[3], lateNightTitles[5], lateNightTitles[4]]
    await page.reload()
    await expect
      .poll(() => rows.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))))
      .toEqual(expected.map((t) => `play ${t}`))
  })
})
