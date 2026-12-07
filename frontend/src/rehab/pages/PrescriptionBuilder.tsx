import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { DAY_NAMES, api, errMsg, type Exercise, type ExerciseSuggestions, type PatientSummary, type PlanItem, type Prescription, type Side } from "../api";

// Prescription builder: choose exercises (nothing pre-ticked), set parameters per exercise,
// review, then save as a NEW plan version (or as a draft the patient cannot see).
//
// Phase 2 will add the condition library (Core / Additional exercises per condition).
// Until then the exercises are grouped by joint and the condition is free text.

const SIDES: [Side, string][] = [
  ["BOTH", "Both"],
  ["LEFT", "Left"],
  ["RIGHT", "Right"],
];

type NumField = "sets" | "reps_per_set" | "hold_s" | "rest_s" | "min_angle" | "max_angle";
const COUNT_FIELDS: NumField[] = ["sets", "reps_per_set", "hold_s", "rest_s"];

/** One exercise while it is being edited; number fields hold the raw input text until saved. */
type DraftItem = {
  uid: number;
  exercise_type: string;
  condition: string;
  side: Side;
  days: number[];
  time_of_day: string;
  note: string;
} & Record<NumField, number | string>;

const LIMITS: Record<NumField, [number, number]> = {
  sets: [1, 10],
  reps_per_set: [1, 50],
  hold_s: [0, 120],
  rest_s: [0, 600],
  min_angle: [0, 180],
  max_angle: [0, 180],
};
const LABEL: Record<NumField, string> = {
  sets: "Sets",
  reps_per_set: "Reps per set",
  hold_s: "Hold (seconds)",
  rest_s: "Rest between sets (s)",
  min_angle: "Min angle (°, approx.)",
  max_angle: "Max angle (°, approx.)",
};
let uid = 0;

function newItem(ex: Exercise, condition: string | null | undefined, side: Side | null = null): DraftItem {
  uid += 1;
  return {
    uid,
    exercise_type: ex.key,
    condition: condition || "",
    sets: 3,
    reps_per_set: 10,
    hold_s: 0,
    rest_s: 30,
    side: side || "BOTH",
    min_angle: ex.default_min,
    max_angle: ex.default_max,
    days: [0, 1, 2, 3, 4, 5, 6],
    time_of_day: "",
    note: "",
  };
}

function fromPlanItem(it: PlanItem): DraftItem {
  uid += 1;
  return {
    uid,
    exercise_type: it.exercise_type,
    condition: it.condition || "",
    sets: it.sets,
    reps_per_set: it.reps_per_set,
    hold_s: it.hold_s ?? 0,
    rest_s: it.rest_s ?? 30,
    side: it.side || "BOTH",
    min_angle: it.min_angle,
    max_angle: it.max_angle,
    days: it.days && it.days.length ? it.days : [0, 1, 2, 3, 4, 5, 6],
    time_of_day: it.time_of_day || "",
    note: it.note || "",
  };
}

function problemsOf(items: DraftItem[]) {
  const out: string[] = [];
  const seen = new Set<string>();
  if (!items.length) out.push("Select at least one exercise.");
  items.forEach((it, n) => {
    const name = `Exercise ${n + 1}`;
    (Object.entries(LIMITS) as [NumField, [number, number]][]).forEach(([k, [lo, hi]]) => {
      const v = Number(it[k]);
      if (it[k] === "" || !Number.isFinite(v) || v < lo || v > hi) out.push(`${name}: ${LABEL[k]} must be ${lo}–${hi}.`);
      else if (k !== "min_angle" && k !== "max_angle" && !Number.isInteger(v)) out.push(`${name}: ${LABEL[k]} must be a whole number.`);
    });
    if (Number(it.min_angle) >= Number(it.max_angle)) out.push(`${name}: min angle must be below max angle.`);
    if (!it.days.length) out.push(`${name}: choose at least one day.`);
    if (it.time_of_day && !/^([01]\d|2[0-3]):[0-5]\d$/.test(it.time_of_day)) out.push(`${name}: time must look like 08:30.`);
    const key = `${it.exercise_type}-${it.side}`;
    if (seen.has(key)) out.push(`${name}: the same exercise and side is already in the plan.`);
    seen.add(key);
  });
  return out;
}

export default function PrescriptionBuilder() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const from = params.get("from");
  const navigate = useNavigate();

  const [patient, setPatient] = useState<PatientSummary | null>(null);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [items, setItems] = useState<DraftItem[]>([]);
  const [planNote, setPlanNote] = useState("");
  const [base, setBase] = useState<Prescription | null>(null); // the version being edited
  const [suggested, setSuggested] = useState<ExerciseSuggestions | null>(null); // from the linked injury
  const [info, setInfo] = useState<string | null>(null); // exercise key whose details are open
  const [reviewed, setReviewed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([api.patient(id), api.exercises(), api.plans(id)])
      .then(([p, ex, plans]) => {
        setPatient(p);
        setExercises(ex);
        const b = from ? plans.find((x) => String(x.id) === String(from)) : null;
        if (b) {
          setBase(b);
          setItems(b.items.map(fromPlanItem));
          setPlanNote(b.note || "");
        }
      })
      .catch((e) => setError(errMsg(e)));
    api.suggestions(id).then(setSuggested).catch(() => setSuggested(null)); // optional: the plan works without it
  }, [id, from]);

  const exByKey = useMemo<Record<string, Exercise>>(() => Object.fromEntries(exercises.map((e) => [e.key, e])), [exercises]);
  const groups = useMemo(() => {
    const g: Record<string, Exercise[]> = {};
    exercises.forEach((e) => (g[e.joint] = g[e.joint] || []).push(e));
    return Object.entries(g);
  }, [exercises]);
  const problems = problemsOf(items);

  function changed() {
    setReviewed(false);
    setDirty(true);
    setSaveError("");
  }

  function toggle(ex: Exercise) {
    const has = items.some((it) => it.exercise_type === ex.key);
    setItems(has ? items.filter((it) => it.exercise_type !== ex.key) : [...items, newItem(ex, patient?.surgery_type, suggested?.side)]);
    changed();
  }

  // the exercises for the injured joint itself (the first suggested joint), not yet in the plan
  const suggestedKeys = new Set((suggested?.exercises || []).map((s) => s.key));
  const mainSuggestions = (suggested?.exercises || []).filter(
    (s) => s.joint === suggested?.joints[0] && exByKey[s.key] && !items.some((it) => it.exercise_type === s.key),
  );

  function addSuggested() {
    setItems([...items, ...mainSuggestions.map((s) => newItem(exByKey[s.key], patient?.surgery_type, suggested?.side))]);
    changed();
  }

  function update<K extends keyof DraftItem>(u: number, field: K, value: DraftItem[K]) {
    setItems(items.map((it) => (it.uid === u ? { ...it, [field]: value } : it)));
    changed();
  }

  function toggleDay(u: number, d: number) {
    const it = items.find((x) => x.uid === u);
    if (!it) return;
    update(u, "days", it.days.includes(d) ? it.days.filter((x) => x !== d) : [...it.days, d].sort());
  }

  function remove(u: number) {
    setItems(items.filter((it) => it.uid !== u));
    changed();
  }

  function cancel() {
    if (dirty && !window.confirm("Discard your changes to this plan?")) return;
    navigate(`/rehab/therapist/patients/${id}?tab=plan`);
  }

  async function save(status: "ACTIVE" | "DRAFT") {
    setSaveError("");
    if (problems.length) return setSaveError(problems[0]);
    setSaving(true);
    try {
      await api.savePlan(id, {
        status,
        note: planNote.trim() || null,
        draft_id: base && base.status === "DRAFT" ? base.id : null,
        items: items.map((it) => ({
          exercise_type: it.exercise_type,
          condition: it.condition.trim() || null,
          sets: Number(it.sets),
          reps_per_set: Number(it.reps_per_set),
          hold_s: Number(it.hold_s),
          rest_s: Number(it.rest_s),
          side: it.side,
          min_angle: Number(it.min_angle),
          max_angle: Number(it.max_angle),
          days: it.days,
          time_of_day: it.time_of_day || null,
          note: it.note.trim() || null,
        })),
      });
      setDirty(false);
      navigate(`/rehab/therapist/patients/${id}?tab=plan`);
    } catch (err) {
      setSaveError(errMsg(err));
      setSaving(false);
    }
  }

  if (error) return <div className="alert alert-red">{error}</div>;
  if (!patient) return <p className="muted">Loading...</p>;

  return (
    <div className="builder">
      <Link to={`/rehab/therapist/patients/${id}?tab=plan`} className="back">
        ← {patient.name}
      </Link>
      <div className="page-head">
        <div>
          <h1>{base && base.status !== "DRAFT" ? `Edit plan - new version` : base ? "Continue draft" : "New plan"}</h1>
          <p className="muted">
            {patient.name} · {patient.surgery_type || "no condition recorded"}
            {base && base.status !== "DRAFT" ? ` · starting from version ${base.version}. Old versions and their reports stay unchanged.` : ""}
          </p>
        </div>
      </div>

      {/* ---------- Step 1: choose exercises ---------- */}
      <div className="card">
        <h3>1. Choose exercises</h3>
        <p className="muted small">
          Nothing is pre-selected - tick only what this patient should do. The condition library (core and additional
          exercises per condition) arrives in Phase 2.
        </p>
        {suggested && (suggested.exercises.length > 0 || suggested.note) && (
          <div className="alert alert-grey small">
            <b>Suggested for this injury</b>
            {" "}({[suggested.source.impression || suggested.source.body_part || suggested.source.region, suggested.side && `${suggested.side.toLowerCase()} side`]
              .filter(Boolean)
              .join(", ")}
            ): {suggested.exercises.length ? suggested.joints.join(" and ").toLowerCase() + " exercises are marked below." : suggested.note}
            {mainSuggestions.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <button type="button" className="btn btn-outline btn-sm" onClick={addSuggested}>
                  Add the {mainSuggestions.length} {suggested.joints[0].toLowerCase()} exercise{mainSuggestions.length === 1 ? "" : "s"}
                </button>
              </div>
            )}
            <div className="muted">Suggestions only - you decide what this patient does.</div>
          </div>
        )}
        {groups.map(([joint, list]) => (
          <div key={joint} className="ex-group">
            <div className="ex-group-title">{joint}</div>
            <div className="ex-grid">
              {list.map((ex) => {
                const picked = items.some((it) => it.exercise_type === ex.key);
                return (
                  <div key={ex.key} className={`ex-card ${picked ? "picked" : ""}`}>
                    <label className="ex-pick">
                      <input type="checkbox" checked={picked} onChange={() => toggle(ex)} />
                      <span>
                        <span className="strong">{ex.name}</span>
                        {suggestedKeys.has(ex.key) && <span className="badge badge-green" style={{ marginLeft: 6 }}>Suggested</span>}
                        <span className="muted small">
                          {" "}
                          · {ex.view} view · default {ex.default_min}°–{ex.default_max}°
                        </span>
                      </span>
                    </label>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setInfo(info === ex.key ? null : ex.key)}>
                      {info === ex.key ? "Hide" : "Details"}
                    </button>
                    {info === ex.key && (
                      <div className="ex-info small">
                        <p>{ex.instructions}</p>
                        <p className="muted">
                          Measures: {ex.measure}. Camera: {ex.view === "side" ? "patient side-on" : "patient facing the camera"}.
                          Tracking: AI camera tracking (approximate 2-D angle).
                        </p>
                        <span className="badge badge-amber">Needs clinician review</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* ---------- Step 2: parameters ---------- */}
      <div className="card">
        <h3>2. Set parameters ({items.length} selected)</h3>
        {items.length === 0 && <p className="muted">Tick an exercise above to set its parameters.</p>}
        {items.map((it, n) => {
          const ex: Pick<Exercise, "name"> & Partial<Exercise> = exByKey[it.exercise_type] || { name: it.exercise_type };
          return (
            <div key={it.uid} className="item-card">
              <div className="card-head">
                <div className="strong">
                  {n + 1}. {ex.name}
                </div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => remove(it.uid)}>
                  Remove
                </button>
              </div>
              <div className="item-grid">
                {COUNT_FIELDS.map((k) => (
                  <label key={k}>
                    {LABEL[k]}
                    <input type="number" min={LIMITS[k][0]} max={LIMITS[k][1]} value={it[k]} onChange={(e) => update(it.uid, k, e.target.value)} />
                  </label>
                ))}
                <label>
                  Side
                  <select value={it.side} onChange={(e) => update(it.uid, "side", e.target.value as Side)}>
                    {SIDES.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {LABEL.min_angle}
                  <input type="number" min="0" max="180" value={it.min_angle} onChange={(e) => update(it.uid, "min_angle", e.target.value)} />
                </label>
                <label>
                  {LABEL.max_angle}
                  <input type="number" min="0" max="180" value={it.max_angle} onChange={(e) => update(it.uid, "max_angle", e.target.value)} />
                </label>
                <label>
                  Time of day (optional)
                  <input type="time" value={it.time_of_day} onChange={(e) => update(it.uid, "time_of_day", e.target.value)} />
                </label>
              </div>
              {ex.direction && (
                <p className="muted small">
                  {ex.direction === "down"
                    ? "Lower angle = straighter. The patient must reach at most the max angle."
                    : "The patient must reach at least the min angle and not go past the max."}
                </p>
              )}
              <div className="days-row">
                <span className="muted small">Days:</span>
                {DAY_NAMES.map((d, i) => (
                  <button
                    type="button"
                    key={d}
                    className={`day ${it.days.includes(i) ? "on" : ""}`}
                    onClick={() => toggleDay(it.uid, i)}
                    aria-pressed={it.days.includes(i)}
                  >
                    {d}
                  </button>
                ))}
              </div>
              <div className="item-grid two">
                <label>
                  Condition this exercise is for
                  <input value={it.condition} placeholder="e.g. Knee replacement (left)" onChange={(e) => update(it.uid, "condition", e.target.value)} />
                </label>
                <label>
                  Note to patient (optional)
                  <input value={it.note} maxLength={300} placeholder="e.g. Go slowly, stop if pain increases" onChange={(e) => update(it.uid, "note", e.target.value)} />
                </label>
              </div>
            </div>
          );
        })}
        {items.length > 0 && (
          <label>
            General note to the patient (optional)
            <textarea rows={2} maxLength={500} value={planNote} onChange={(e) => (setPlanNote(e.target.value), changed())} />
          </label>
        )}
      </div>

      {/* ---------- Step 3: review and save ---------- */}
      <div className="card">
        <h3>3. Review and save</h3>
        {!reviewed ? (
          <>
            {items.length > 0 && problems.length > 0 && (
              <div className="alert alert-amber small">
                {problems.slice(0, 4).map((p) => (
                  <div key={p}>{p}</div>
                ))}
              </div>
            )}
            <div className="row-gap">
              <button className="btn btn-primary" disabled={problems.length > 0} onClick={() => setReviewed(true)}>
                Review plan
              </button>
              <button className="btn btn-outline" disabled={saving || items.length === 0} onClick={() => save("DRAFT")}>
                Save as draft
              </button>
              <button className="btn btn-ghost" onClick={cancel}>
                Cancel
              </button>
            </div>
            <p className="muted small">Save becomes available after you review the plan.</p>
          </>
        ) : (
          <>
            <table className="table review-table">
              <thead>
                <tr>
                  <th>Exercise</th>
                  <th>Side</th>
                  <th>Amount</th>
                  <th>Range</th>
                  <th>When</th>
                  <th>For / note</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.uid}>
                    <td className="strong">{exByKey[it.exercise_type]?.name ?? it.exercise_type}</td>
                    <td>{it.side}</td>
                    <td>
                      {it.sets} × {it.reps_per_set}
                      {Number(it.hold_s) ? `, hold ${it.hold_s}s` : ""}, rest {it.rest_s}s
                    </td>
                    <td>
                      {it.min_angle}°–{it.max_angle}°
                    </td>
                    <td>
                      {it.days.length === 7 ? "Every day" : it.days.map((d) => DAY_NAMES[d]).join(", ")}
                      {it.time_of_day ? ` at ${it.time_of_day}` : ""}
                    </td>
                    <td className="small">
                      {it.condition || "-"}
                      {it.note ? ` · "${it.note}"` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {planNote.trim() && <p className="small">General note: {planNote}</p>}
            {saveError && <div className="alert alert-red">{saveError}</div>}
            <div className="row-gap">
              <button className="btn btn-primary" disabled={saving} onClick={() => save("ACTIVE")}>
                {saving ? "Saving..." : "Save plan"}
              </button>
              <button className="btn btn-outline" disabled={saving} onClick={() => save("DRAFT")}>
                Save as draft
              </button>
              <button className="btn btn-ghost" onClick={() => setReviewed(false)}>
                Back to editing
              </button>
            </div>
            <p className="muted small">
              Save plan shows these exercises on the patient's home page
              {base && base.status !== "DRAFT" ? ` and replaces version ${base.version}` : ""}.
            </p>
          </>
        )}
        {!reviewed && saveError && <div className="alert alert-red">{saveError}</div>}
      </div>
    </div>
  );
}