import { expect, test } from '@playwright/test'
import { openPatientHome, signIn } from './helpers'

// The patient pages on a phone: nothing may be wider than the screen.
const PAGES = ['/rehab/patient', '/rehab/patient/plan', '/rehab/patient/sessions', '/rehab/patient/settings', '/rehab/safety']

test('the patient pages fit a phone screen', async ({ page }) => {
  await signIn(page, 'CR7', '123456')
  await openPatientHome(page)
  for (const path of PAGES) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    const { scroll, width } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      width: document.documentElement.clientWidth,
    }))
    expect(scroll, `${path} is wider than the screen`).toBeLessThanOrEqual(width)
  }
})
