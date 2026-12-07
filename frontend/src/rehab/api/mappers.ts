// Backend field names -> frontend field names.
// Today the backend already sends the names the screens use, so these are pass-through.
// If the backend renames a field, change it HERE only - never in the screens.

import type { AuditEntry, PatientSummary, PlanItem, Prescription, RehabSession, RehabUser, TherapistRow } from '../types'

const same = <T,>(x: T): T => x

export const mapUser: (u: RehabUser) => RehabUser = same
export const mapPatient: (p: PatientSummary) => PatientSummary = same
export const mapPlan: (p: PlanItem) => PlanItem = same
export const mapSession: (s: RehabSession) => RehabSession = same
export const mapPrescription: (p: Prescription) => Prescription = same
export const mapTherapist: (t: TherapistRow) => TherapistRow = same
export const mapAudit: (e: AuditEntry) => AuditEntry = same

export const mapList = <T,>(fn: (x: T) => T) => (list: T[] | null | undefined): T[] => (Array.isArray(list) ? list.map(fn) : [])
