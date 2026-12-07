import { readFileSync } from 'node:fs'
import { expect, type Page } from '@playwright/test'

/** What e2e/server.py prepared: CR7's injury, his rehab record and plan. */
export interface E2EState { player_id: number; player_name: string; patient_id: number; event_id: number }
export const state = (): E2EState => JSON.parse(readFileSync('e2e/.state.json', 'utf8'))

/** Sign in with the username / password form on /login. */
export async function signIn(page: Page, user: string, password: string) {
  await page.goto('/login')
  await page.locator('#login-user').fill(user)
  await page.getByPlaceholder('Password').fill(password)
  await page.locator('form').getByRole('button', { name: 'Login' }).click()
  await expect(page).not.toHaveURL(/\/login$/)
}

/** Open the patient home; give consent first if the rehab side asks for it. */
export async function openPatientHome(page: Page) {
  await page.goto('/rehab/patient')
  const consent = page.getByRole('checkbox', { name: 'I have read and understood this.' })
  const home = page.getByText("Today's Prescribed Exercises")
  await expect(consent.or(home)).toBeVisible()
  if (await consent.isVisible()) {
    await consent.check()
    await page.getByRole('button', { name: 'I agree, but no camera' }).click()
    await expect(consent).toBeHidden() // saved: the page moves on by itself
    if (!/\/rehab\/patient$/.test(page.url())) await page.goto('/rehab/patient')
  }
  await expect(home).toBeVisible()
}
