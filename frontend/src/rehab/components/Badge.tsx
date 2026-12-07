// Small coloured labels used across the app.
import type { AdherenceBadge as Badge } from "../types";

type Tone = "green" | "amber" | "red" | "grey";
const pick = <T,>(map: Record<string, T>, key: string | null | undefined): T | undefined => (key ? map[key] : undefined);

export function AdherenceBadge({ badge }: { badge: Badge | null | undefined }) {
  if (!badge) return null;
  const pct = badge.avg_adherence_pct;
  return (
    <span className={`badge badge-${badge.color}`}>
      <span className="dot" />
      {badge.label}
      {pct !== null && pct !== undefined ? ` · ${pct}%` : ""}
    </span>
  );
}

export function ResultBadge({ result }: { result: string }) {
  const cls = pick<Tone>({ GOOD: "green", UNDER: "amber", OVER: "red" }, result) || "grey";
  return <span className={`badge badge-${cls}`}>{result}</span>;
}

// `short` = just the value, for table columns already headed "Plan followed"
export function FollowedBadge({ value, short = false }: { value: string | null | undefined; short?: boolean }) {
  const cls = pick<Tone>({ YES: "green", PARTLY: "amber", NO: "red" }, value) || "grey";
  return <span className={`badge badge-${cls}`}>{short ? value : `Plan followed: ${value}`}</span>;
}

export function PainBadge({ score }: { score: number | null | undefined }) {
  if (score === null || score === undefined) return <span className="muted">-</span>;
  const cls = score >= 7 ? "red" : score >= 4 ? "amber" : "green";
  return (
    <span className={`badge badge-${cls}`}>
      {score}/10{score >= 7 ? " · HIGH" : ""}
    </span>
  );
}

export function VerificationBadge({ status }: { status: string | null | undefined }) {
  const cls = pick<Tone>({ APPROVED: "green", PENDING: "amber", REJECTED: "red" }, status) || "grey";
  const label = pick({ APPROVED: "Verified", PENDING: "Pending review", REJECTED: "Rejected" }, status) || status || "-";
  return <span className={`badge badge-${cls}`}>{label}</span>;
}

export function AccountBadge({ status }: { status: string | null | undefined }) {
  const map: Record<string, [Tone, string]> = {
    SUSPENDED: ["red", "Suspended"],
    INVITED: ["amber", "Invited"],
    DRAFT: ["grey", "Draft - not invited"],
  };
  const [cls, label] = pick(map, status) || ["green", "Active"];
  return <span className={`badge badge-${cls}`}>{label}</span>;
}

export function PlanStatusBadge({ status }: { status: string | null | undefined }) {
  const map: Record<string, [Tone, string]> = {
    ACTIVE: ["green", "Active"],
    PAUSED: ["amber", "Paused"],
    DRAFT: ["grey", "Draft"],
    ENDED: ["grey", "Ended"],
    SUPERSEDED: ["grey", "Replaced by newer version"],
    DISCARDED: ["grey", "Draft discarded"],
  };
  const [cls, label] = pick(map, status) || ["grey", status || "No plan"];
  return <span className={`badge badge-${cls}`}>{label}</span>;
}

export function SessionStatusBadge({ status }: { status: string | null | undefined }) {
  const map: Record<string, [Tone, string]> = {
    COMPLETED: ["green", "Completed"],
    PARTIAL: ["amber", "Partly done"],
    INTERRUPTED: ["red", "Stopped early"],
    SKIPPED: ["grey", "Skipped"],
    DONE: ["green", "Done"],
    PENDING: ["grey", "To do"],
  };
  const [cls, label] = pick(map, status) || ["grey", status || "-"];
  return <span className={`badge badge-${cls}`}>{label}</span>;
}

export function ModeBadge({ mode }: { mode: string | null | undefined }) {
  if (mode === "GUIDED") return <span className="badge badge-grey">Patient-confirmed</span>;
  if (mode === "NONE") return null;
  return <span className="badge badge-green">Camera-measured</span>;
}
