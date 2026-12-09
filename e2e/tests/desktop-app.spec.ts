import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'

// The browser offers the desktop app (desktop/) at /app: pages/DesktopAppPage.tsx.

const RELEASES = 'https://github.com/RafitolMG/ytDownloader/releases/latest/download/'
const BUILDS = {
  Windows: { 'Download .exe': 'YTDL-windows-x64-setup.exe' },
  macOS: { 'Download .dmg': 'YTDL-macos-universal.dmg' },
  Linux: {
    'Download AppImage': 'YTDL-linux-x86_64.AppImage',
    'Download .deb': 'YTDL-linux-amd64.deb',
    'Download .rpm': 'YTDL-linux-x86_64.rpm',
  },
}

const main = (page: Page) => page.getByRole('main')

async function openProfile(page: Page) {
  await page.getByRole('button', { name: 'Profile' }).click()
  const menu = page.getByRole('menu', { name: 'Profile' }).or(page.getByRole('dialog', { name: 'Profile' }))
  await expect(menu).toBeVisible()
  return menu
}

test('the profile menu offers the desktop app, with a build for each system @mobile', async ({ page }, testInfo) => {
  await page.goto('/library')
  const menu = await openProfile(page)
  await menu.getByRole('menuitem', { name: 'Desktop app' }).click()
  await expect(page).toHaveURL(/\/app$/)
  await expect(main(page).getByRole('heading', { name: 'Desktop app', level: 1 })).toBeVisible()

  for (const [system, files] of Object.entries(BUILDS)) {
    const card = main(page).getByRole('region', { name: system })
    for (const [label, file] of Object.entries(files)) {
      await expect(card.getByRole('link', { name: label })).toHaveAttribute('href', RELEASES + file)
    }
  }

  const first = main(page).getByRole('region').first()
  if (testInfo.project.name === 'mobile') {
    // Nothing to install on a phone: the page says where to open it.
    await expect(main(page).getByText('It doesn\'t install from a phone: open this page on your computer.')).toBeVisible()
    await expect(first).toHaveAccessibleName('Windows')
  } else {
    // Desktop Chrome reports Windows: its build leads.
    await expect(first).toHaveAccessibleName('Windows')
    await expect(main(page).getByText('It doesn\'t install from a phone', { exact: false })).toHaveCount(0)
  }
})
