/**
 * Every specialty note has one field no other specialty has, and the generator always
 * returns every field. So a saved note tells us its own template, with no extra column.
 */
const SIGNATURE_FIELD: Record<string, string> = {
  mental_health_soap: "safety_assessment",
  physiotherapy:      "home_exercise_program",
  pediatric:          "parent_instructions",
  cardiology:         "medications",
  surgical_followup:  "wound_assessment",
}

export const TEMPLATE_LABELS: Record<string, string> = {
  general_opd:        "General OPD",
  mental_health_soap: "Mental Health (SOAP)",
  physiotherapy:      "Physiotherapy",
  pediatric:          "Pediatric",
  cardiology:         "Cardiology",
  surgical_followup:  "Surgical Follow-up",
}

export const TEMPLATE_FIELDS: Record<string, Array<{ key: string; label: string }>> = {
  general_opd: [
    { key: "subjective",   label: "Subjective" },
    { key: "objective",    label: "Objective" },
    { key: "assessment",   label: "Assessment" },
    { key: "diagnosis",    label: "Diagnosis" },
    { key: "prescription", label: "Prescription" },
    { key: "advice",       label: "Advice" },
    { key: "follow_up",    label: "Follow-up" },
  ],
  mental_health_soap: [
    { key: "subjective",        label: "Subjective" },
    { key: "objective",         label: "Objective" },
    { key: "assessment",        label: "Assessment" },
    { key: "plan",              label: "Plan" },
    { key: "safety_assessment", label: "Safety Assessment" },
  ],
  physiotherapy: [
    { key: "subjective",            label: "Subjective" },
    { key: "objective",             label: "Objective" },
    { key: "assessment",            label: "Assessment" },
    { key: "treatment",             label: "Treatment" },
    { key: "home_exercise_program", label: "Home Exercise Program" },
    { key: "plan",                  label: "Plan" },
  ],
  pediatric: [
    { key: "subjective",         label: "Subjective" },
    { key: "objective",          label: "Objective" },
    { key: "assessment",         label: "Assessment" },
    { key: "plan",               label: "Plan" },
    { key: "parent_instructions",label: "Parent Instructions" },
    { key: "follow_up",          label: "Follow-up" },
  ],
  cardiology: [
    { key: "subjective",  label: "Subjective" },
    { key: "objective",   label: "Objective" },
    { key: "assessment",  label: "Assessment" },
    { key: "plan",        label: "Plan" },
    { key: "medications", label: "Medications" },
    { key: "follow_up",   label: "Follow-up" },
  ],
  surgical_followup: [
    { key: "wound_assessment", label: "Wound Assessment" },
    { key: "subjective",       label: "Subjective" },
    { key: "objective",        label: "Objective" },
    { key: "assessment",       label: "Assessment" },
    { key: "plan",             label: "Plan" },
    { key: "next_review",      label: "Next Review" },
  ],
}

export function inferTemplate(note?: Record<string, string> | null): string {
  if (!note) return "general_opd"
  return Object.keys(SIGNATURE_FIELD).find(t => SIGNATURE_FIELD[t] in note) ?? "general_opd"
}

/** Old rows stored the note as { s, o, a, p }. */
export function normaliseNote(soap?: Record<string, string> | null): Record<string, string> {
  if (!soap) return {}
  if (!("s" in soap || "o" in soap || "a" in soap || "p" in soap)) return soap
  return {
    subjective: soap.s ?? "",
    objective:  soap.o ?? "",
    assessment: soap.a ?? "",
    plan:       soap.p ?? "",
    diagnosis:  soap.a ?? "",
    follow_up:  soap.p ?? "",
  }
}

export function chiefComplaint(soap?: Record<string, string> | null): string {
  return (normaliseNote(soap).subjective ?? "").split("\n")[0].trim()
}

export function formatDuration(seconds?: number | null): string | null {
  if (seconds == null) return null
  const m = Math.floor(seconds / 60)
  return m > 0 ? `${m}m ${seconds % 60}s` : `${seconds}s`
}
