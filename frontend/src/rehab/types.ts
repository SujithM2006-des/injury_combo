// What the rehab API (/rehab/..., backend/rehab/) sends. Field names match the backend exactly
// (serializers.py, security.py, admin_routes.py, today.py); change both sides together.

export type Iso = string // ISO date-time
export type RehabRole = 'ADMIN' | 'THERAPIST' | 'PATIENT'
export type AccountStatus = 'ACTIVE' | 'INVITED' | 'DRAFT' | 'SUSPENDED'
export type VerificationStatus = 'PENDING' | 'APPROVED' | 'REJECTED'
export type PlanStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'ENDED' | 'SUPERSEDED' | 'DISCARDED'
export type SessionMode = 'TRACKED' | 'GUIDED' | 'NONE'
export type SessionStatus = 'COMPLETED' | 'PARTIAL' | 'INTERRUPTED' | 'SKIPPED'
export type Side = 'LEFT' | 'RIGHT' | 'BOTH'
export type PlanFollowed = 'YES' | 'PARTLY' | 'NO'
export type Direction = 'up' | 'down'

/* ---------- people ---------- */

export interface CredentialDocument {
  id: number
  kind: string
  label: string
  name: string
  content_type: string | null
  uploaded_at: Iso | null
  uploaded_by: string | null
  uploaded_by_admin: boolean
}

export interface RequiredDocument { kind: string; label: string; provided?: boolean }

export interface Verification {
  status: VerificationStatus
  profession: string
  workplace: string | null
  phone: string | null
  registration_number: string | null
  issuing_body: string | null
  decision_reason: string | null
  reviewed_at: Iso | null
  submitted_at: Iso | null
  has_document: boolean
  document_name: string | null
  documents: CredentialDocument[]
  required_documents: RequiredDocument[]
  missing_documents: string[]
}

export interface Consent {
  given: boolean
  camera_allowed: boolean
  version: string | null
  current_version: string
  needs_consent: boolean
  action?: string
  updated_at: Iso | null
}

export interface ConsentHistoryEntry { action: string; version: string; camera_allowed: boolean; created_at: Iso | null }
export interface MyConsent extends Consent { history: ConsentHistoryEntry[] }

/** GET /rehab/me: the rehab side of the signed-in login. */
export interface RehabUser {
  id: number
  name: string
  email: string
  role: RehabRole
  status: AccountStatus | string
  patient_id: number | null
  therapist: Verification | null
  consent: Consent | null
}

/* ---------- exercises and plans ---------- */

export interface ExerciseInfo {
  exercise_type: string
  exercise_name: string
  joint: string | null
  direction: Direction
  view: string | null
  instructions: string | null
}

export interface Exercise {
  key: string
  name: string
  joint: string
  measure: string
  direction: Direction
  view: string
  default_min: number
  default_max: number
  instructions: string
  custom: boolean
  based_on: string | null
  created_by_id: number | null
  created_by: string | null
}

export interface NewExercise {
  name: string
  joint?: string
  based_on: string
  default_min?: number
  default_max?: number
  instructions?: string
}

/** One exercise of a plan (rehab_exercise_plans row). */
export interface PlanItem extends ExerciseInfo {
  id: number
  prescription_id: number | null
  condition: string | null
  sets: number
  reps_per_set: number
  prescribed_reps: number
  hold_s: number
  rest_s: number
  side: Side
  min_angle: number
  max_angle: number
  days: number[]
  days_label: string
  time_of_day: string | null
  scheduled_today: boolean
  note: string | null
  active: boolean
  created_at: Iso | null
}

/** A versioned plan (prescription) with its exercises. */
export interface Prescription {
  id: number
  patient_id: number
  version: number
  status: PlanStatus
  note: string | null
  status_reason: string | null
  previous_id: number | null
  created_by: string | null
  created_at: Iso | null
  activated_at: Iso | null
  ended_at: Iso | null
  sessions_count: number
  items: PlanItem[]
}

export interface PlanItemInput {
  exercise_type: string
  condition?: string | null
  sets: number
  reps_per_set: number
  hold_s: number
  rest_s: number
  side: Side
  min_angle: number
  max_angle: number
  days: number[]
  time_of_day?: string | null
  note?: string | null
}

/** GET /patients/{id}/suggestions - exercises that fit the injury that started the rehab (backend care.py). */
export interface ExerciseSuggestions {
  injury_event_id: number | null
  source: { region: string | null; body_part: string | null; impression: string | null; condition: string | null }
  joints: string[]
  side: Side | null
  exercises: { key: string; name: string; joint: string; default_min: number; default_max: number; reason: string }[]
  note: string | null
}

/** Body of POST /patients/{id}/exercise-plans (backend PrescriptionIn). */
export interface SavePlanInput { status: 'ACTIVE' | 'DRAFT'; note: string | null; draft_id: number | null; items: PlanItemInput[] }
export type PlanAction = 'ACTIVATE' | 'PAUSE' | 'RESUME' | 'END' | 'DISCARD' | string

/* ---------- sessions ---------- */

export interface RepLog { rep_number: number; peak_angle: number | null; result: string; duration_s: number | null; time_s: number | null }

export interface RehabSession extends ExerciseInfo {
  id: number
  patient_id: number
  plan_id: number | null
  side: Side
  mode: SessionMode
  status: SessionStatus
  measured: boolean
  review_flag: string | null
  patient_note: string | null
  started_at: Iso | null
  ended_at: Iso | null
  min_angle: number | null
  max_angle: number | null
  prescribed_reps: number | null
  reps_done: number | null
  good_reps: number | null
  under_reps: number | null
  over_reps: number | null
  accuracy_pct: number | null
  completion_pct: number | null
  adherence_pct: number | null
  max_angle_reached: number | null
  avg_peak_angle: number | null
  duration_s: number | null
  plan_followed: PlanFollowed | null
  pain_score: number | null
  high_pain: boolean
  reps?: RepLog[]
  vitals?: SessionVitals | null // session report only: the wristband readings while it ran
}

/** Wristband heart rate / SpO2 (backend vitals.py). */
export interface VitalPoint { at: string | null; heart_rate: number; spo2: number | null }
export interface LiveVitals extends VitalPoint { high: boolean }
export interface SessionVitals {
  readings: number
  hr_avg: number
  hr_max: number
  hr_min: number
  spo2_min: number | null
  points: VitalPoint[]
}

export interface TrendPoint extends ExerciseInfo {
  session_id: number
  date: string
  max_angle: number | null
  avg_peak_angle: number | null
  accuracy_pct: number | null
  adherence_pct: number | null
  pain_score: number | null
  target_min: number | null
  target_max: number | null
}

export interface SessionInput { mode: 'camera' | 'video'; video: string | null; available: boolean }
export interface StartedSession { started: boolean; pid: number; mode: string; started_at: Iso; stream: { port: number; token: string } }

/** Body of POST /my/sessions/guided (backend me_routes.GuidedIn). */
export interface GuidedSessionInput { plan_id: number; sets_done: number; stopped?: boolean; pain_stop?: boolean; duration_s?: number | null; client_request_id: string }
export interface SkipInput { plan_id: number | null; reason: string | null; not_well: boolean; client_request_id: string }
export interface SkipResult { skipped: number; duplicate?: boolean; session_ids?: number[] }

/* ---------- patients ---------- */

export interface AdherenceBadge { color: 'green' | 'amber' | 'red' | 'grey'; label: string; avg_adherence_pct: number | null }
export interface ReviewFlag { session_id: number; flag: string; date: Iso | null; exercise_name: string; note: string | null }
export interface Invitation { url: string; expires_at: Iso; [k: string]: unknown }

export interface PatientSummary {
  id: number
  user_id: number
  name: string
  email: string
  account_status: AccountStatus | string
  invitation_expires_at: Iso | null
  surgery_type: string | null
  notes: string | null
  plan_status: PlanStatus | null
  plan_version: number | null
  plan_status_reason: string | null
  has_draft_plan: boolean
  active_plans: PlanItem[]
  sessions_count: number
  last_session_at: Iso | null
  last_session: RehabSession | null
  badge: AdherenceBadge
  pain_alert: boolean
  review_flags: ReviewFlag[]
  invitation?: Invitation | null // only right after POST /patients
}

export interface NewPatient { name: string; email: string; surgery_type?: string | null; notes?: string | null; send_invite?: boolean; [k: string]: unknown }

/* ---------- patient home ---------- */

export type TodayStatus = 'DONE' | 'PARTIAL' | 'SKIPPED' | 'TODO' | string
export interface TodayItem extends PlanItem { today_status: TodayStatus; today_session_ids: number[] }
export interface Today {
  date: string
  weekday: string
  plan_status: PlanStatus | null
  plan_status_reason: string | null
  plan_note: string | null
  plan_version: number | null
  items: TodayItem[]
  other_items: TodayItem[]
  all_done_today: boolean
  streak: { days: number; rule: string }
  adherence_7d: { pct: number; done: number; scheduled: number; days_with_missed: number } | null
  adherence_rule: string
}

export interface ConsentText { version: string; sections: { title: string; text: string }[]; review_note: string }
export interface SafetyInfo { emergency_number: string; red_flags: string[]; stop_rule: string; not_emergency: string; review_note: string }
export interface EmergencyAlertInfo { configured: boolean; to: string | null }
export interface EmergencyAlertResult { configured: boolean; cooldown?: boolean; to?: string | null; call?: string | null; sms?: string | null }

/* ---------- registration and invitations ---------- */

export interface RegistrationConfig {
  professions: string[]
  issuing_bodies: string[]
  max_document_mb: number
  required_documents: Record<string, RequiredDocument[]>
  allowed_document_types: string[]
  min_password_length: number
}

export interface InvitationInfo { name: string; email: string; therapist: string | null; expires_at: Iso; min_password_length: number }

/** Login answer (same as AthleteGuard POST /auth/login) plus the rehab user. */
export interface LoginAnswer {
  access_token: string
  token: string
  session_key: string
  role: string
  team_id: number | null
  username: string
  player_id: number | null
  user: RehabUser
}

/* ---------- admin ---------- */

export interface AdminOverview {
  therapists_total: number
  therapists_by_status: Record<VerificationStatus, number>
  patients_total: number
  admins_total: number
  suspended_accounts: number
  sessions_total: number
  sessions_last_7_days: number
  high_pain_last_7_days: number
  plan_followed_last_7_days: Record<PlanFollowed, number>
}

export interface TherapistRow {
  id: number
  name: string
  email: string
  account_status: AccountStatus | string
  account_status_reason: string | null
  patient_count: number
  created_at: Iso | null
  verification: Verification | null
  register_check_note: string | null
  reviewed_by: string | null
}

export interface AdminPatientGroup {
  therapist: { id: number; name: string; email: string; verification_status: VerificationStatus | null; account_status: string }
  patients: PatientSummary[]
}

export interface AdminAccount { id: number; name: string; email: string; status: string }
export interface NewAdmin { name: string; email: string; password: string }

export interface AuditEntry {
  id: number
  created_at: Iso | null
  actor_id: number | null
  actor_name: string
  actor_role: RehabRole | null
  action: string
  target_type: string | null
  target_id: number | null
  target_name: string | null
  reason: string | null
}
