// Rehab display settings (frontend .env). The API address and login are AthleteGuard's (src/api/client.ts).
//   VITE_CLINICIAN_LABEL=Therapist     # what clinicians are called on screen
//   VITE_EMERGENCY_DIAL=               # DEMO ONLY: number the emergency button dials instead of 108

const env = import.meta.env

export const config = {
  appName: 'AthleteGuard Rehab',
  clinicianLabel: (env.VITE_CLINICIAN_LABEL as string | undefined) || 'Therapist',
  // DEMO ONLY: number the emergency button really dials (e.g. your own phone for a jury demo).
  // Empty = dial the real emergency number. Keep it in .env so it never reaches Git.
  emergencyDialOverride: ((env.VITE_EMERGENCY_DIAL as string | undefined) || '').replace(/[^\d+]/g, ''),
  isDev: Boolean(env.DEV),
}
