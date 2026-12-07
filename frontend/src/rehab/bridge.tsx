import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, CheckCircle2, Circle, Copy, Flag, HeartPulse, Stethoscope } from 'lucide-react'
import { api, normalizeApiError } from '../api/client'
import { useAuth } from '../auth'
import { Badge, Card, EmptyState, ErrorState, Field, Modal, PageHeader, Skeleton, btnP, btnS, inp, useToast, type Tone } from '../ui'
import { isPendingClinician, useRehabProfile } from './profile'

/* ---------- Injury -> rehab (backend/rehab/bridge_routes.py) ---------- */

export interface RehabStatus {
  player_id: number | null
  player_name?: string
  team_id?: number | null
  in_rehab: boolean
  has_login?: boolean
  patient_id?: number
  injury_event_id?: number | null
  therapist?: string | null
  account_status?: string
  plan_status?: string | null
  exercises?: number
  sessions_count?: number
  last_session_at?: string | null
  adherence?: { label: string; color?: string; tone?: string; pct?: number | null; [k: string]: unknown }
  condition?: string | null // admin, medical, owner and the player only
  pain_alert?: boolean
  rtp_stage?: RtpStage
}

/* ---------- Return to play (GET /rehab/players/{id}/return-to-play) ---------- */

export type RtpStage = 'NO_INJURY' | 'INJURED' | 'ASSESSED' | 'IN_REHAB' | 'CLEARED'
interface RtpStep { key: string; label: string; done: boolean; at: string | null; detail: string | null }
export interface ReturnToPlay {
  player_id: number
  player_name: string
  stage: RtpStage
  injury_event_id?: number | null
  days_since_injury?: number | null
  steps: RtpStep[]
  expected_return?: string | null // clinical roles and the player only
  pain_alert?: boolean
}

export const RTP_STAGE: Record<RtpStage, [string, Tone]> = {
  NO_INJURY: ['No recent injury', 'gray'],
  INJURED: ['Injured', 'red'],
  ASSESSED: ['Assessed', 'amber'],
  IN_REHAB: ['In rehab', 'blue'],
  CLEARED: ['Cleared to play', 'green'],
}

/* ---------- Rehab alerts for medical staff (GET /rehab/rehab-alerts) ---------- */

export interface RehabAlert {
  session_id: number
  kind: 'HIGH_PAIN' | 'PAIN_STOP' | 'NOT_WELL'
  patient_id: number
  player_id: number
  player_name: string
  exercise_name: string
  pain_score: number | null
  note: string | null
  at: string | null
  therapist: string | null
  mine: boolean
}

const ALERT_TEXT: Record<RehabAlert['kind'], string> = {
  HIGH_PAIN: 'High pain after rehab',
  PAIN_STOP: 'Stopped rehab because of pain',
  NOT_WELL: 'Not well - skipped rehab',
}

interface StartRehabResult { patient_id: number; created: boolean; invitation: { url: string; expires_at: string } | null }

const getStatus = async (path: string) => (await api.get<RehabStatus>(path)).data

const PLAN_TONE: Record<string, Tone> = { ACTIVE: 'green', PAUSED: 'amber', DRAFT: 'gray', ENDED: 'blue' }
const fmt = (v?: string | null) => (v ? new Date(v).toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—')

function adherenceTone(a?: RehabStatus['adherence']): Tone {
  const c = String(a?.color ?? a?.tone ?? '').toLowerCase()
  return c.includes('green') ? 'green' : c.includes('amber') || c.includes('yellow') ? 'amber' : c.includes('red') ? 'red' : 'gray'
}

function StatusRows({ s }: { s: RehabStatus }) {
  const rows: [string, React.ReactNode][] = [
    ['Therapist', s.therapist ?? '—'],
    ['Plan', s.plan_status ? <Badge tone={PLAN_TONE[s.plan_status] ?? 'gray'}>{s.plan_status.toLowerCase()}</Badge> : 'No plan yet'],
    ['Exercises', s.exercises ?? 0],
    ['Sessions done', s.sessions_count ?? 0],
    ['Last session', fmt(s.last_session_at)],
  ]
  if (s.adherence?.label) rows.push(['Adherence (recent sessions)', <Badge tone={adherenceTone(s.adherence)}>{s.adherence.label}</Badge>])
  if (s.condition) rows.unshift(['Condition', s.condition])
  if (s.account_status === 'INVITED') rows.push(['Login', <Badge tone="amber">invitation sent</Badge>])
  return (
    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
      {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd className="font-medium text-navy-900">{v}</dd></div>)}
    </dl>
  )
}

/**
 * Rehab card for an injury page (eventId) or a player page (playerId).
 * Medical staff can start rehab from an injury; everyone else sees the progress they are allowed to see.
 */
export function RehabCard({ eventId, playerId }: { eventId?: number; playerId?: number }) {
  const { user } = useAuth()
  const profile = useRehabProfile()
  const toast = useToast()
  const nav = useNavigate()
  const qc = useQueryClient()
  const path = eventId !== undefined ? `/rehab/injuries/${eventId}/rehab` : `/rehab/players/${playerId}/rehab`
  const q = useQuery({ queryKey: ['rehabStatus', path], queryFn: () => getStatus(path), enabled: !!user && !user.dev })
  const [ask, setAsk] = useState(false)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [invite, setInvite] = useState<string | null>(null)
  const canStart = eventId !== undefined && user?.role === 'MEDICAL' && profile?.role === 'THERAPIST' && !isPendingClinician(profile)

  if (!user || user.dev) return null
  if (q.isLoading) return <Card><Skeleton className="h-5 w-40" /><Skeleton className="mt-3 h-20 w-full" /></Card>
  if (q.isError) return null // not visible to this login (e.g. another team's player)
  const s = q.data!

  const start = async () => {
    setBusy(true)
    try {
      const r = (await api.post<StartRehabResult>(`/rehab/injuries/${eventId}/start-rehab`, s.has_login === false ? { email } : {})).data
      qc.invalidateQueries({ queryKey: ['rehabStatus'] })
      setAsk(false)
      if (r.invitation) { setInvite(r.invitation.url); return }
      toast(r.created ? 'Rehab started. Add the exercise plan next.' : 'This player is already in your rehab list.')
      nav(`/rehab/therapist/patients/${r.patient_id}${r.created ? '/plan/new' : ''}`)
    } catch (x) {
      toast(normalizeApiError(x), true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="flex items-center gap-2 font-semibold"><HeartPulse size={18} className="text-brand-600" />Rehab</h2>
        {s.in_rehab ? <Badge tone="green">In rehab</Badge> : <Badge>Not in rehab</Badge>}
      </div>
      {s.player_id === null ? (
        <p className="mt-3 text-sm text-slate-500">Identify the player of this injury before starting rehab.</p>
      ) : s.in_rehab ? (
        <>
          {s.pain_alert && <p className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2.5 text-sm text-red-800">High pain reported in a recent session.</p>}
          <StatusRows s={s} />
          <div className="mt-4 flex flex-wrap gap-2">
            {profile?.role === 'THERAPIST' && s.patient_id && <Link className={btnS} to={`/rehab/therapist/patients/${s.patient_id}`}><Stethoscope size={16} />Open rehab record</Link>}
            {user.role === 'PLAYER' && <Link className={btnP} to="/rehab/patient"><Activity size={16} />My exercises</Link>}
          </div>
        </>
      ) : (
        <>
          <p className="mt-3 text-sm text-slate-500">
            {canStart ? 'Start home rehab: you become the therapist, the injury is linked, and the player does the exercises with camera rep counting.' : 'No rehab plan has been started for this player.'}
          </p>
          {canStart && <button className={btnP + ' mt-4'} disabled={busy} onClick={() => (s.has_login === false ? setAsk(true) : start())}><HeartPulse size={16} />Start rehab</button>}
        </>
      )}

      <Modal open={ask} title={`Invite ${s.player_name ?? 'the player'} to rehab`} onClose={() => setAsk(false)}>
        <p className="text-sm text-slate-600">{s.player_name ?? 'This player'} has no AthleteGuard login yet. Enter their email: they get a one-time link to choose a password, and that login becomes their player login.</p>
        <div className="mt-4"><Field label="Email"><input className={inp} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field></div>
        <div className="mt-5 flex justify-end gap-2"><button className={btnS} onClick={() => setAsk(false)}>Cancel</button><button className={btnP} disabled={busy || !email.includes('@')} onClick={start}>Create invitation</button></div>
      </Modal>
      <Modal open={!!invite} title="Invitation link" onClose={() => setInvite(null)}>
        <p className="text-sm text-slate-600">Send this link to the player (it works once and expires in 7 days). Then add the exercise plan.</p>
        <div className="mt-3 flex gap-2"><input className={inp} readOnly value={invite ?? ''} onFocus={(e) => e.target.select()} /><button className={btnS} onClick={() => { void navigator.clipboard?.writeText(invite ?? ''); toast('Link copied.') }}><Copy size={16} /></button></div>
        <div className="mt-5 flex justify-end"><button className={btnP} onClick={() => { setInvite(null); if (s.patient_id || q.data) nav('/rehab/therapist/patients') }}>Go to my rehab patients</button></div>
      </Modal>
    </Card>
  )
}

/** The player's way back to the pitch: injury, assessment, rehab, clearance. */
export function ReturnToPlayCard({ playerId }: { playerId: number }) {
  const { user } = useAuth()
  const q = useQuery({
    queryKey: ['returnToPlay', playerId],
    queryFn: async () => (await api.get<ReturnToPlay>(`/rehab/players/${playerId}/return-to-play`)).data,
    enabled: !!user && !user.dev,
  })
  if (!user || user.dev || q.isError) return null
  if (q.isLoading) return <Card><Skeleton className="h-5 w-40" /><Skeleton className="mt-3 h-24 w-full" /></Card>
  const r = q.data!
  const [label, tone] = RTP_STAGE[r.stage]
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="flex items-center gap-2 font-semibold"><Flag size={18} className="text-brand-600" />Return to play</h2>
        <Badge tone={tone}>{label}</Badge>
      </div>
      {r.steps.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">No injury recorded for this player.</p>
      ) : (
        <>
          {(r.days_since_injury != null || r.expected_return) && (
            <p className="mt-2 text-sm text-slate-600">
              {r.days_since_injury != null && <>{r.days_since_injury} day{r.days_since_injury === 1 ? '' : 's'} since the injury. </>}
              {r.expected_return && <>Expected return (AI estimate): <b>{r.expected_return}</b></>}
            </p>
          )}
          {r.pain_alert && <p className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2.5 text-sm text-red-800">High pain reported in a recent rehab session.</p>}
          <ol className="mt-4 space-y-3">
            {r.steps.map((s) => (
              <li key={s.key} className="flex gap-3">
                {s.done ? <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-emerald-600" aria-label="Done" /> : <Circle size={20} className="mt-0.5 shrink-0 text-slate-300" aria-label="Not yet" />}
                <div className="min-w-0">
                  <p className={`text-sm font-medium ${s.done ? 'text-navy-900' : 'text-slate-400'}`}>{s.label}{s.at && <span className="ml-2 font-normal text-slate-500">{fmt(s.at)}</span>}</p>
                  {s.detail && <p className="text-xs text-slate-500">{s.detail}</p>}
                </div>
              </li>
            ))}
          </ol>
          {r.injury_event_id && user.role !== 'PLAYER' && <Link className="mt-4 inline-block text-sm font-semibold text-brand-600 hover:underline" to={`/events/${r.injury_event_id}`}>Open the injury</Link>}
        </>
      )}
    </Card>
  )
}

/** High pain and "stopped / not well" rehab sessions of the last 14 days (admin, medical, owner). */
export function RehabAlerts() {
  const { user } = useAuth()
  const profile = useRehabProfile()
  const q = useQuery({
    queryKey: ['rehabAlerts'],
    queryFn: async () => (await api.get<RehabAlert[]>('/rehab/rehab-alerts')).data,
    enabled: !!user && !user.dev && ['ADMIN', 'MEDICAL', 'OWNER'].includes(user.role),
    refetchInterval: 30000,
  })
  if (!q.data?.length) return null
  return (
    <Card className="mb-4 !p-0">
      <h2 className="flex items-center gap-2 border-b px-4 py-3 text-sm font-semibold"><HeartPulse size={16} className="text-red-600" />Rehab alerts · last 14 days</h2>
      <ul className="divide-y divide-slate-100">
        {q.data.map((a) => (
          <li key={a.session_id}>
            <Link
              to={a.mine && profile?.role === 'THERAPIST' ? `/rehab/sessions/${a.session_id}` : `/players/${a.player_id}`}
              className="flex items-start gap-3 px-4 py-3 hover:bg-slate-50"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{a.player_name} · {ALERT_TEXT[a.kind]}</p>
                <p className="truncate text-xs text-slate-500">{a.exercise_name}{a.note ? ` · "${a.note}"` : ''}{a.therapist ? ` · therapist ${a.therapist}` : ''}</p>
                <p className="text-xs text-slate-400">{fmt(a.at)}</p>
              </div>
              {a.pain_score != null ? <Badge tone={a.pain_score >= 7 ? 'red' : 'amber'}>pain {a.pain_score}/10</Badge> : <Badge tone="amber">review</Badge>}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** Players in rehab that this login may see (coach: own team, no clinical detail). */
export function TeamRehab() {
  const { user } = useAuth()
  const q = useQuery({ queryKey: ['teamRehab'], queryFn: async () => (await api.get<RehabStatus[]>('/rehab/team-rehab')).data, enabled: !!user && !user.dev })
  return (
    <>
      <PageHeader title="Rehab progress" crumbs={[{ label: 'Rehab progress' }]} />
      <Card className="!p-0">
        {q.isLoading ? <div className="space-y-3 p-5"><Skeleton /><Skeleton /><Skeleton /></div>
          : q.isError ? <ErrorState title="Unable to load rehab progress" text={normalizeApiError(q.error)} onRetry={() => q.refetch()} />
          : !q.data?.length ? <EmptyState title="No players in rehab" text="When medical staff start rehab from an injury, the player's progress shows here." />
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr>{['Player', 'Return to play', 'Therapist', 'Plan', 'Sessions', 'Last session', 'Adherence (recent sessions)', ''].map((h) => <th key={h} className="px-5 py-3 font-semibold">{h}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {q.data.map((s) => (
                    <tr key={s.player_id} className="hover:bg-slate-50">
                      <td className="px-5 py-3 font-semibold text-navy-900">{s.player_name}{s.pain_alert && <span className="ml-2"><Badge tone="red">pain</Badge></span>}</td>
                      <td className="px-5 py-3">{s.rtp_stage ? <Badge tone={RTP_STAGE[s.rtp_stage][1]}>{RTP_STAGE[s.rtp_stage][0]}</Badge> : '—'}</td>
                      <td className="px-5 py-3">{s.therapist ?? '—'}</td>
                      <td className="px-5 py-3">{s.plan_status ? <Badge tone={PLAN_TONE[s.plan_status] ?? 'gray'}>{s.plan_status.toLowerCase()}</Badge> : <Badge>no plan yet</Badge>}</td>
                      <td className="px-5 py-3">{s.sessions_count ?? 0}</td>
                      <td className="px-5 py-3">{fmt(s.last_session_at)}</td>
                      <td className="px-5 py-3">{s.adherence?.label ? <Badge tone={adherenceTone(s.adherence)}>{s.adherence.label}</Badge> : '—'}</td>
                      <td className="px-5 py-3 text-right">{user?.role === 'PLAYER' ? null : <Link className="font-semibold text-brand-600 hover:underline" to={`/players/${s.player_id}`}>Player</Link>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Card>
    </>
  )
}

/** A player login without a rehab record yet. */
export function NotStarted() {
  return (
    <>
      <PageHeader title="My rehab" crumbs={[{ label: 'My rehab' }]} />
      <Card><EmptyState title="No rehab plan yet" text="When the medical staff start rehab after an injury, your exercise plan appears here and you can do the exercises with your camera." /></Card>
    </>
  )
}
