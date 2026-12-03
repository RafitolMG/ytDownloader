import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'

const section = (page: Page, heading: string) =>
  page.getByRole('main').locator('section').filter({ has: page.getByRole('heading', { name: heading, exact: true }) })
const row = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('xpath=following-sibling::span[1]')

test('shows the account and app info', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('complementary', { name: 'Primary navigation' }).getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('menu', { name: 'Profile' }).getByRole('menuitem', { name: 'Settings' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()

  const account = section(page, 'Account')
  await expect(account.getByText('dev', { exact: true })).toBeVisible()
  await expect(account.getByText('Administrator', { exact: true })).toBeVisible()
  await expect(account.getByRole('button', { name: 'Sign out' })).toBeVisible()

  await expect(row(page, 'Server')).toHaveText('same origin')
  await expect(row(page, 'Version')).not.toBeEmpty()

  const playback = section(page, 'Playback')
  await expect(playback).toContainText('When the queue runs out')
  await playback.getByRole('button', { name: 'Keyboard shortcuts' }).click()
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(help).toBeVisible()
  await help.getByRole('button', { name: 'Close' }).click()
  await expect(help).toBeHidden()
})

test('the language selector switches the UI to Spanish and back', async ({ page }) => {
  await page.goto('/settings')
  const html = page.locator('html')
  const language = page.getByRole('radiogroup', { name: 'Language' })
  await expect(language.getByRole('radio', { name: 'Automatic (system language)' })).toBeChecked()
  await expect(html).toHaveAttribute('lang', 'en')

  await language.getByRole('radio', { name: 'Español' }).check()
  const idioma = page.getByRole('radiogroup', { name: 'Idioma' })
  await expect(page.getByRole('heading', { level: 1, name: 'Ajustes' })).toBeVisible()
  await expect(idioma.getByRole('radio', { name: 'Español' })).toBeChecked()
  await expect(html).toHaveAttribute('lang', 'es')
  // The whole shell follows, not just this page.
  const barra = page.getByRole('complementary', { name: 'Navegación principal' })
  await expect(barra.getByRole('link', { name: 'Inicio', exact: true })).toBeVisible()
  await expect(barra.getByRole('link', { name: 'Biblioteca', exact: true })).toBeVisible()
  await expect(barra.getByRole('button', { name: 'Perfil' })).toBeVisible()

  // The choice sticks across a reload.
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Ajustes' })).toBeVisible()
  await expect(idioma.getByRole('radio', { name: 'Español' })).toBeChecked()

  // The UI switches once the English strings have loaded, so poll for it.
  await idioma.getByRole('radio', { name: 'English' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  await expect(language.getByRole('radio', { name: 'English' })).toBeChecked()
  await expect(html).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('complementary', { name: 'Primary navigation' }).getByRole('link', { name: 'Home', exact: true })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  await expect(language.getByRole('radio', { name: 'English' })).toBeChecked()
})

test('picking the language the UI already shows still selects it', async ({ page }) => {
  // SettingsPage reads getLangPref() without subscribing to it and only
  // re-renders when the resolved language changes, so React reverts the radio.
  await page.goto('/settings')
  const language = page.getByRole('radiogroup', { name: 'Language' })
  const auto = language.getByRole('radio', { name: 'Automatic (system language)' })
  const english = language.getByRole('radio', { name: 'English' })
  await expect(auto).toBeChecked()

  // "Automatic" already resolves to English under en-US.
  await english.click()
  await expect(english).toBeChecked()
  await expect(auto).not.toBeChecked()
  await auto.click()
  await expect(auto).toBeChecked()
  await expect(english).not.toBeChecked()
})
