import { type ReactNode } from 'react'
import { Navigate, Route } from 'react-router-dom'
import { useAuth } from '../auth'
import * as P from '../pages'
import { usePageTitle } from '../ui'
import { isPendingClinician, needsConsent, rehabHome, useRehabProfile, type RehabRole } from './profile'
import { NotStarted, TeamRehab } from './bridge'
import Register from './pages/Register.jsx'
import TherapistPending from './pages/TherapistPending.jsx'
import AcceptInvite from './pages/AcceptInvite.jsx'
import PrescriptionBuilder from './pages/PrescriptionBuilder.jsx'
import TherapistDashboard from './pages/TherapistDashboard.jsx'
import TherapistPatients from './pages/TherapistPatients.jsx'
import ExerciseLibrary from './pages/ExerciseLibrary.jsx'
import PatientDetail from './pages/PatientDetail.jsx'
import SessionReport from './pages/SessionReport.jsx'
import PatientHome from './pages/PatientHome.jsx'
import PatientPlan from './pages/PatientPlan.jsx'
import PatientSessions from './pages/PatientSessions.jsx'
import ConsentPage from './pages/ConsentPage.jsx'
import ExerciseSession from './pages/ExerciseSession.jsx'
import PatientSettings from './pages/PatientSettings.jsx'
import Profile from './pages/Profile.jsx'
import SafetyPage from './pages/SafetyPage.jsx'
import AdminOverview from './pages/admin/AdminOverview.jsx'
import AdminTherapists from './pages/admin/AdminTherapists.jsx'
import TherapistReview from './pages/admin/TherapistReview.jsx'
import AdminPatients from './pages/admin/AdminPatients.jsx'
import AdminAudit from './pages/admin/AdminAudit.jsx'
import AdminAdmins from './pages/admin/AdminAdmins.jsx'
import './styles.css'
import './admin.css'
import './theme.css'

/** RehabRep screens keep their own stylesheet; .rehab-ui scopes it so it never touches the match pages. */
export function RehabScope({ children, page }: { children: ReactNode; page?: boolean }) {
  usePageTitle('Rehab') // the rehab screens set no tab title of their own
  return <div className="rehab-ui">{page ? <div className="rehab-page">{children}</div> : children}</div>
}

/**
 * A rehab page inside the AthleteGuard shell.
 * role: rehab role needed (none = any rehab profile). approved=false for the verification and consent pages.
 */
function Rehab({ role, approved = true, children }: { role?: RehabRole; approved?: boolean; children: ReactNode }) {
  const { user } = useAuth()
  const profile = useRehabProfile()
  if (!user) return <Navigate to="/login" replace />
  if (!profile) return <P.ErrorPage kind="403" />
  if (role && profile.role !== role) return <Navigate to={rehabHome(profile)} replace />
  if (role === 'PATIENT' && !profile.patient_id) return <Navigate to="/rehab/not-started" replace />
  if (approved && isPendingClinician(profile)) return <Navigate to="/rehab/therapist/verification" replace />
  if (approved && needsConsent(profile)) return <Navigate to="/rehab/patient/consent" replace />
  return <RehabScope>{children}</RehabScope>
}

const RehabHome = () => <Navigate to={rehabHome(useRehabProfile())} replace />

/** Rehab pages shown inside the AthleteGuard shell (children of the Layout route). */
export const rehabShellRoutes = (
  <>
    <Route path="/rehab" element={<RehabHome />} />
    <Route path="/rehab/not-started" element={<NotStarted />} />
    <Route path="/rehab/team" element={<TeamRehab />} />
    <Route path="/rehab/safety" element={<Rehab approved={false}><SafetyPage embedded /></Rehab>} />
    <Route path="/rehab/profile" element={<Rehab approved={false}><Profile /></Rehab>} />

    <Route path="/rehab/therapist" element={<Rehab role="THERAPIST"><TherapistDashboard /></Rehab>} />
    <Route path="/rehab/therapist/patients" element={<Rehab role="THERAPIST"><TherapistPatients /></Rehab>} />
    <Route path="/rehab/therapist/exercises" element={<Rehab role="THERAPIST"><ExerciseLibrary /></Rehab>} />
    <Route path="/rehab/therapist/verification" element={<Rehab role="THERAPIST" approved={false}><TherapistPending /></Rehab>} />
    <Route path="/rehab/therapist/patients/:id" element={<Rehab role="THERAPIST"><PatientDetail /></Rehab>} />
    <Route path="/rehab/therapist/patients/:id/plan/new" element={<Rehab role="THERAPIST"><PrescriptionBuilder /></Rehab>} />
    <Route path="/rehab/sessions/:id" element={<Rehab><SessionReport /></Rehab>} />

    <Route path="/rehab/patient" element={<Rehab role="PATIENT"><PatientHome /></Rehab>} />
    <Route path="/rehab/patient/plan" element={<Rehab role="PATIENT"><PatientPlan /></Rehab>} />
    <Route path="/rehab/patient/sessions" element={<Rehab role="PATIENT"><PatientSessions /></Rehab>} />
    <Route path="/rehab/patient/consent" element={<Rehab role="PATIENT" approved={false}><ConsentPage /></Rehab>} />
    <Route path="/rehab/patient/session/:planId" element={<Rehab role="PATIENT"><ExerciseSession /></Rehab>} />
    <Route path="/rehab/patient/settings" element={<Rehab role="PATIENT"><PatientSettings /></Rehab>} />

    <Route path="/rehab/admin" element={<Rehab role="ADMIN"><AdminOverview /></Rehab>} />
    <Route path="/rehab/admin/verification" element={<Rehab role="ADMIN"><AdminTherapists queue key="queue" /></Rehab>} />
    <Route path="/rehab/admin/therapists" element={<Rehab role="ADMIN"><AdminTherapists queue={false} key="all" /></Rehab>} />
    <Route path="/rehab/admin/therapists/:id" element={<Rehab role="ADMIN"><TherapistReview /></Rehab>} />
    <Route path="/rehab/admin/patients" element={<Rehab role="ADMIN"><AdminPatients /></Rehab>} />
    <Route path="/rehab/admin/audit" element={<Rehab role="ADMIN"><AdminAudit /></Rehab>} />
    <Route path="/rehab/admin/admins" element={<Rehab role="ADMIN"><AdminAdmins /></Rehab>} />
  </>
)

/** Rehab pages without the shell: clinician self-registration and the patient's invitation link. */
export const rehabPublicRoutes = (
  <>
    <Route path="/rehab/register" element={<RehabScope page><Register /></RehabScope>} />
    <Route path="/rehab/invite/:token" element={<RehabScope page><AcceptInvite /></RehabScope>} />
  </>
)
