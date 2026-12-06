import { useSyncExternalStore } from 'react'
import { api, tokenStore } from '../api/client'

/* ---------- RehabRep profile of the signed-in AthleteGuard login ----------
 * One login for the whole app. GET /rehab/me gives the rehab side of it: admin -> ADMIN,
 * medical -> THERAPIST (with verification status), player -> PATIENT (with consent + patient record).
 * Coaches and owners have no rehab profile (null). Kept in localStorage so a refresh keeps it. */

export type RehabRole = 'ADMIN' | 'THERAPIST' | 'PATIENT'
export interface RehabProfile {
  id: number
  name: string
  email: string
  role: RehabRole
  status: string
  patient_id: number | null
  therapist: { status: 'PENDING' | 'APPROVED' | 'REJECTED'; profession: string; [k: string]: unknown } | null
  consent: { needs_consent: boolean; camera_allowed: boolean; [k: string]: unknown } | null
}

const KEY = 'rehabrep_user'
const listeners = new Set<() => void>()
let cached: RehabProfile | null = read()

function read(): RehabProfile | null {
  try {
    if (!tokenStore.get()) return null
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as RehabProfile) : null
  } catch {
    return null
  }
}

export function getRehabProfile(): RehabProfile | null {
  return tokenStore.get() ? cached : null
}

export function setRehabProfile(p: RehabProfile | null) {
  cached = p
  try {
    if (p) localStorage.setItem(KEY, JSON.stringify(p))
    else localStorage.removeItem(KEY)
  } catch { /* private window */ }
  listeners.forEach((fn) => fn())
}

export const clearRehabProfile = () => setRehabProfile(null)

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export const useRehabProfile = () => useSyncExternalStore(subscribe, getRehabProfile, getRehabProfile)

/** Logins with a rehab side: admin, medical staff, players. */
export const hasRehabSide = (role: string) => ['ADMIN', 'MEDICAL', 'PLAYER'].includes(role.toUpperCase())

/** Loads /rehab/me (null for coaches and owners, or when rehab is not reachable). */
export async function loadRehabProfile(role: string): Promise<RehabProfile | null> {
  if (!hasRehabSide(role)) { setRehabProfile(null); return null }
  try {
    const r = await api.get<RehabProfile>('/rehab/me')
    setRehabProfile(r.data)
    return r.data
  } catch {
    setRehabProfile(null)
    return null
  }
}

export const isPendingClinician = (p: RehabProfile | null) => !!p && p.role === 'THERAPIST' && p.therapist?.status !== 'APPROVED'
export const needsConsent = (p: RehabProfile | null) => !!p && p.role === 'PATIENT' && (!p.consent || p.consent.needs_consent)

/** Start page inside rehab for this profile. */
export function rehabHome(p: RehabProfile | null): string {
  if (!p) return '/login'
  if (p.role === 'ADMIN') return '/rehab/admin'
  if (p.role === 'THERAPIST') return isPendingClinician(p) ? '/rehab/therapist/verification' : '/rehab/therapist'
  if (!p.patient_id) return '/rehab/not-started'
  return needsConsent(p) ? '/rehab/patient/consent' : '/rehab/patient'
}

/* Set by AuthProvider: starts a session from a login answer (invitation accepted in rehab). */
type Starter = (login: { access_token: string; session_key: string; role: string; team_id: number | null; username: string }) => void
let starter: Starter | null = null
export const setSessionStarter = (fn: Starter) => { starter = fn }
export const startSession: Starter = (login) => { starter?.(login) }
