import { expect, test } from '@playwright/test'
import { openPatientHome, signIn, state } from './helpers'

// One story across both halves of the app: CR7 fell (left knee) and medical1 started his rehab
// (prepared by e2e/server.py).

test('a wrong password is refused', async ({ page }) => {
  await page.goto('/login')
  await page.locator('#login-user').fill('admin')
  await page.getByPlaceholder('Password').fill('not-the-password')
  await page.locator('form').getByRole('button', { name: 'Login' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(/\/login$/)
})

test('the admin lands on the admin dashboard', async ({ page }) => {
  await signIn(page, 'admin', 'admin123')
  await expect(page).toHaveURL(/\/admin\/dashboard/)
})

test('the therapist sees the injured player and knee exercises are suggested', async ({ page }) => {
  const s = state()
  await signIn(page, 'medical1', 'medical123')
  await page.goto('/rehab/therapist/patients')
  await expect(page.getByText(s.player_name).first()).toBeVisible()

  await page.goto(`/rehab/therapist/patients/${s.patient_id}/plan/new`)
  await expect(page.getByText('Suggested for this injury')).toBeVisible()
  await expect(page.getByRole('button', { name: /Add the \d+ knee exercises/i })).toBeVisible()
})

test('the player page shows return to play', async ({ page }) => {
  const s = state()
  await signIn(page, 'medical1', 'medical123')
  await page.goto(`/players/${s.player_id}`)
  await expect(page.getByRole('heading', { name: 'Return to play' })).toBeVisible()
})

test('the player gives consent and sees today\'s exercise', async ({ page }) => {
  await signIn(page, 'CR7', '123456')
  await openPatientHome(page)
  await expect(page.getByText('Mini squat').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start session' }).first()).toBeVisible()
})
