import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Role } from './types'
import { firebaseLogin, login as loginSvc } from './api/services'
import type { LoginDto } from './api/dto'
import { googleIdToken } from './firebase'
import { devMode, sessionKeyStore, setUnauthorizedHandler, tokenStore } from './api/client'
import { toRole } from './api/mappers'
import { clearRehabProfile, getRehabProfile, isPendingClinician, loadRehabProfile, rehabHome, setSessionStarter } from './rehab/profile'

export interface User { name: string; role: Role; teamId: number | null; dev?: boolean }
interface Ctx { user: User | null; login: (u: string, p: string) => Promise<User>; loginWithGoogle: () => Promise<User>; devPreview: (r: Role) => void; logout: () => void }

const C = createContext<Ctx>(null as unknown as Ctx)
export const useAuth = () => useContext(C)
export const home: Record<Role, string> = { ADMIN: '/admin/dashboard', COACH: '/coach/dashboard', MEDICAL: '/medical/dashboard', PLAYER: '/player/dashboard', OWNER: '/owner/dashboard' }

/** Start page after sign-in. A clinician who registered themselves only sees their verification page until an admin approves them. */
export const homeOf = (u: User) => (u.role === 'MEDICAL' && isPendingClinician(getRehabProfile()) ? rehabHome(getRehabProfile()) : home[u.role])

const USER_KEY = 'athleteguard_user'

function savedUser(): User | null {
  try {
    if (!tokenStore.get()) return null
    const raw = localStorage.getItem(USER_KEY)
    return raw ? (JSON.parse(raw) as User) : null
  } catch {
    return null
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(savedUser)
  const qc = useQueryClient()

  // Drop everything loaded for the previous account, so a new login never sees its cached lists
  // (e.g. a player's own one-player list showing as "Total players: 1" on the admin dashboard).
  const logout = useCallback(() => {
    qc.clear()
    tokenStore.clear()
    sessionKeyStore.clear()
    localStorage.removeItem(USER_KEY)
    clearRehabProfile()
    devMode.set(false)
    setUser(null)
  }, [qc])

  // Session expired -> log out (Layout then redirects to /login)
  useEffect(() => { setUnauthorizedHandler(logout) }, [logout])

  // the rehab profile (GET /rehab/me) is loaded before the first page, so the menu and the start page fit it
  // (tokens first so /rehab/me can be called, the user last so no page renders without the profile)
  const signIn = async (r: LoginDto) => {
    begin(r)
    await loadRehabProfile(r.role)
    return finish(r)
  }
  const login = async (u: string, p: string) => signIn(await loginSvc(u, p))

  /** Sign in with Google (Firebase): Google checks the account, the backend checks the Gmail's role. */
  const loginWithGoogle = async () => signIn(await firebaseLogin(await googleIdToken()))

  // a RehabRep invitation accepted on /rehab/invite/... logs in with the same kind of answer
  useEffect(() => { setSessionStarter((r) => { start(r) }) })

  // keep the rehab profile current after a page refresh (verification approved, consent given ...)
  const signedIn = !!user && !user.dev
  const role = user?.role
  useEffect(() => { if (signedIn && role) void loadRehabProfile(role) }, [signedIn, role])

  const begin = (r: LoginDto) => {
    qc.clear()
    tokenStore.set(r.access_token)
    sessionKeyStore.set(r.session_key)
    devMode.set(false)
  }
  const start = (r: LoginDto) => { begin(r); return finish(r) }
  const finish = (r: LoginDto) => {
    const next: User = { name: r.username, role: toRole(r.role), teamId: r.team_id }
    localStorage.setItem(USER_KEY, JSON.stringify(next))
    setUser(next)
    return next
  }

  /** Look at each role's screens without logging in (no data is loaded). */
  const devPreview = (role: Role) => {
    qc.clear()
    tokenStore.clear()
    sessionKeyStore.clear()
    localStorage.removeItem(USER_KEY)
    devMode.set(true)
    setUser({ name: `Preview ${role.toLowerCase()}`, role, teamId: null, dev: true })
  }

  return <C.Provider value={{ user, login, loginWithGoogle, devPreview, logout }}>{children}</C.Provider>
}