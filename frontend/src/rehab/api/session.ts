// Rehab screens use the ONE AthleteGuard login. This file keeps the names the screens import
// (getUser, saveLogin, updateUser, logout, homeFor) on top of ../profile.ts.
//   getUser()      the rehab profile of the signed-in login (GET /rehab/me), or null
//   saveLogin()    an invitation was accepted: start the AthleteGuard session from its login answer

import { clearRehabProfile, getRehabProfile, rehabHome, setRehabProfile, startSession } from '../profile'
import { tokenStore } from '../../api/client'
import type { LoginAnswer, RehabUser } from '../types'

export function getToken(): string | null {
  return tokenStore.get()
}

export function getUser(): RehabUser | null {
  return getRehabProfile()
}

export function saveLogin(login: Partial<LoginAnswer> | null, user?: RehabUser | null) {
  if (login && login.access_token && login.session_key) {
    startSession({
      access_token: login.access_token,
      session_key: login.session_key,
      role: login.role ?? '',
      team_id: login.team_id ?? null,
      username: login.username ?? '',
    })
  }
  if (user) setRehabProfile(user)
}

export function updateUser(user: RehabUser) {
  setRehabProfile(user)
}

export function logout() {
  clearRehabProfile()
}

export function homeFor(user: RehabUser | null | undefined): string {
  return rehabHome(user || null)
}
