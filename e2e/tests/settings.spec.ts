import { expect, test } from './fixtures'

test('shows the account and app info', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'open menu' }).click()
  await page.getByRole('dialog', { name: 'menu' }).getByRole('link', { name: /settings/ }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByText('░▒▓ settings ▓▒░')).toBeVisible()

  const row = (label: string) => page.getByText(label, { exact: true }).locator('xpath=following-sibling::span[1]')
  await expect(row('user')).toHaveText('dev')
  await expect(row('role')).toHaveText('ADMIN')
  await expect(row('backend')).toHaveText('same origin')
  await expect(page.getByText('// playback')).toBeVisible()
  await expect(page.getByRole('button', { name: '⏻ sign out' })).toBeVisible()
})
