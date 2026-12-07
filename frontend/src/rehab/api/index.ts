// Rehab API layer - screens import ONLY from here (or from ../api, which re-exports this).
// Every path is under /rehab on the AthleteGuard API (see client.ts).

import { request } from './client'
import { mapAudit, mapList, mapPatient, mapPlan, mapPrescription, mapSession, mapTherapist, mapUser } from './mappers'
import type {
  AdminAccount, AdminOverview, AdminPatientGroup, AuditEntry, ConsentText, EmergencyAlertInfo, EmergencyAlertResult,
  Exercise, ExerciseSuggestions, GuidedSessionInput, LiveVitals, InvitationInfo, LoginAnswer, MyConsent, NewAdmin, NewExercise, NewPatient,
  PatientSummary, PlanAction, PlanItem, Prescription, RegistrationConfig, RehabSession, RehabUser, SafetyInfo,
  SavePlanInput, SessionInput, SkipInput, SkipResult, StartedSession, TherapistRow, Today, TrendPoint, Verification,
} from '../types'

export { config } from './config'
export { ApiError } from './client'
export { getUser, saveLogin, updateUser, logout, homeFor } from './session'
export type * from '../types'

const enc = encodeURIComponent

export const api = {
  health: () => request<{ status: string }>('GET', '/health', { auth: false }),

  // auth + registration
  me: () => request<RehabUser>('GET', '/me').then(mapUser),
  registrationConfig: () => request<RegistrationConfig>('GET', '/config/registration', { auth: false }),
  registerTherapist: (formData: FormData) =>
    request<{ id: number; message?: string }>('POST', '/auth/register-therapist', { form: formData, auth: false }),
  invitation: (token: string) => request<InvitationInfo>('GET', `/invitations/${enc(token)}`, { auth: false }),
  acceptInvite: (token: string, password: string) =>
    request<LoginAnswer>('POST', `/auth/invitations/${enc(token)}/accept`, { json: { password }, auth: false }).then(
      (r) => ({ ...r, user: mapUser(r.user) }),
    ),
  consentText: () => request<ConsentText>('GET', '/consent', { auth: false }),
  safety: () => request<SafetyInfo>('GET', '/safety', { auth: false }),
  myVerification: () => request<Verification>('GET', '/therapist/verification'),
  resubmitVerification: (formData: FormData) => request<Verification>('POST', '/therapist/verification', { form: formData }),

  // exercises
  exercises: () => request<Exercise[]>('GET', '/exercises'),
  addExercise: (data: NewExercise) => request<Exercise>('POST', '/exercises', { json: data }),
  removeExercise: (key: string) => request<{ removed: string }>('DELETE', `/exercises/${enc(key)}`),

  // therapist
  patients: () => request<PatientSummary[]>('GET', '/patients').then(mapList(mapPatient)),
  addPatient: (data: NewPatient) => request<PatientSummary>('POST', '/patients', { json: data }).then(mapPatient), // returns .invitation {url}
  updatePatient: (id: number, data: Partial<NewPatient>) =>
    request<PatientSummary>('PATCH', `/patients/${id}`, { json: data }).then(mapPatient),
  sendInvite: (id: number) => request<{ url: string; expires_at: string }>('POST', `/patients/${id}/invitation`),
  patient: (id: number | string) => request<PatientSummary>('GET', `/patients/${id}`).then(mapPatient),
  suggestions: (id: number | string) => request<ExerciseSuggestions>('GET', `/patients/${id}/suggestions`),

  // prescriptions (versioned plans)
  plans: (patientId: number | string) =>
    request<Prescription[]>('GET', `/patients/${patientId}/exercise-plans`).then(mapList(mapPrescription)),
  savePlan: (patientId: number | string, data: SavePlanInput) =>
    request<Prescription>('POST', `/patients/${patientId}/exercise-plans`, { json: data }).then(mapPrescription),
  planAction: (planId: number, action: PlanAction, reason?: string | null) =>
    request<Prescription>('PATCH', `/exercise-plans/${planId}`, { json: { action, reason: reason || null } }).then(mapPrescription),
  patientSessions: (id: number | string) => request<RehabSession[]>('GET', `/patients/${id}/sessions`).then(mapList(mapSession)),
  trend: (id: number | string) => request<TrendPoint[]>('GET', `/patients/${id}/trend`),
  session: (id: number | string) => request<RehabSession>('GET', `/sessions/${id}`).then(mapSession),

  // patient
  myPlans: () => request<PlanItem[]>('GET', '/my/plans').then(mapList(mapPlan)),
  mySessions: () => request<RehabSession[]>('GET', '/my/sessions').then(mapList(mapSession)),
  myVitals: () => request<{ reading: LiveVitals | null }>('GET', '/my/vitals/latest'),
  sessionInput: (planId: number | string) => request<SessionInput>('GET', `/my/sessions/input?plan_id=${enc(String(planId))}`),
  startSession: (planId: number | string, useCamera = false) =>
    request<StartedSession>('POST', '/my/sessions/start', { json: { plan_id: Number(planId), use_camera: useCamera } }),
  setPain: (sessionId: number, pain: number | null, note?: string | null) =>
    request<RehabSession>('PATCH', `/sessions/${sessionId}/pain`, { json: { pain_score: pain, note: note || null } }).then(mapSession),
  today: () => request<Today>('GET', '/me/today'),
  emergencyAlertInfo: () => request<EmergencyAlertInfo>('GET', '/me/emergency-alert'),
  emergencyAlert: () => request<EmergencyAlertResult>('POST', '/me/emergency-alert'),
  myConsent: () => request<MyConsent>('GET', '/me/consent'),
  giveConsent: (version: string, cameraAllowed: boolean) =>
    request<RehabUser>('POST', '/me/consent', { json: { version, camera_allowed: cameraAllowed } }).then(mapUser),
  setCamera: (allow: boolean) => request<RehabUser>('POST', '/me/consent/camera', { json: { allow } }).then(mapUser),
  guidedSession: (data: GuidedSessionInput) => request<RehabSession>('POST', '/my/sessions/guided', { json: data }).then(mapSession),
  skipToday: (data: SkipInput) => request<SkipResult>('POST', '/my/sessions/skip', { json: data }),

  // admin
  adminOverview: () => request<AdminOverview>('GET', '/admin/overview'),
  adminTherapists: (status?: string | null) =>
    request<TherapistRow[]>('GET', `/admin/therapists${status ? `?status=${enc(status)}` : ''}`).then(mapList(mapTherapist)),
  adminTherapist: (id: number | string) => request<TherapistRow>('GET', `/admin/therapists/${id}`).then(mapTherapist),
  adminTherapistDocument: (id: number | string) => request<Blob>('GET', `/admin/therapists/${id}/document`, { raw: true }),
  adminDocument: (id: number | string, docId: number) => request<Blob>('GET', `/admin/therapists/${id}/documents/${docId}`, { raw: true }),
  adminUploadDocument: (id: number | string, kind: string, file: File) => {
    const fd = new FormData()
    fd.append('kind', kind)
    fd.append('document', file)
    return request<TherapistRow>('POST', `/admin/therapists/${id}/documents`, { form: fd }).then(mapTherapist)
  },
  adminDecide: (id: number | string, decision: 'APPROVE' | 'REJECT', reason: string, registerCheckNote?: string | null) =>
    request<TherapistRow>('POST', `/admin/therapists/${id}/decision`, {
      json: { decision, reason, register_check_note: registerCheckNote || null },
    }).then(mapTherapist),
  adminPatients: () => request<AdminPatientGroup[]>('GET', '/admin/patients'),
  adminClearSessions: (patientId: number, reason: string) =>
    request<{ cleared: number }>('POST', `/admin/patients/${patientId}/clear-sessions`, { json: { reason } }),
  adminSetStatus: (userId: number, suspend: boolean, reason: string) =>
    request<{ id: number; status: string }>('POST', `/admin/users/${userId}/${suspend ? 'suspend' : 'reactivate'}`, { json: { reason } }),
  adminAdmins: () => request<AdminAccount[]>('GET', '/admin/admins'),
  adminAddAdmin: (data: NewAdmin) => request<AdminAccount>('POST', '/admin/admins', { json: data }),
  adminAuditLog: (limit = 200) => request<AuditEntry[]>('GET', `/admin/audit-log?limit=${limit}`).then(mapList(mapAudit)),
}

/** Message of anything thrown (ApiError, Error, or something else) for showing on screen. */
export function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message
  return typeof e === 'string' ? e : 'Something went wrong'
}

// ---------- small display helpers ----------
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '-'
  const d = new Date(iso)
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

// one id per user action, so a double click or a retry never creates two sessions
export function newRequestId(): string {
  try {
    return crypto.randomUUID().replace(/-/g, '')
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`
  }
}

export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function fmtNum(v: number | null | undefined, digits = 0): string {
  return v === null || v === undefined ? '-' : Number(v).toFixed(digits)
}
