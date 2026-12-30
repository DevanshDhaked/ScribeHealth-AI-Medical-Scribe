// Run: npm test   (uses Node's built-in test runner, no extra packages)
import { test } from "node:test"
import assert from "node:assert/strict"
import { allergyConflicts } from "../lib/allergy-check.ts"
import { inferTemplate, normaliseNote, chiefComplaint, formatDuration } from "../lib/note-templates.ts"
import { canTransition } from "../lib/session-state-machine.ts"
import { PatientProfileBuilder } from "../lib/patient-profile-builder.ts"

const allergy = (substance: string) => [{ substance, severity: "severe" as const }]

test("allergy check covers the drug family, brand names and spelling", () => {
  assert.equal(allergyConflicts([{ name: "Tab Amoxicillin 500mg" }], allergy("Penicillin")).length, 1)
  assert.equal(allergyConflicts([{ name: "Augmentin 625" }], allergy("penicillins")).length, 1)
  assert.equal(allergyConflicts([{ name: "Septran DS" }], allergy("Sulpha drugs")).length, 1)
  assert.equal(allergyConflicts([{ name: "Tab Combiflam" }], allergy("Ibuprofen")).length, 1)
  assert.equal(allergyConflicts([{ name: "Tab Paracetamol 650mg" }], allergy("Penicillin")).length, 0)
  assert.equal(allergyConflicts([{ name: "" }], allergy("Penicillin")).length, 0)
})

test("a note shows the fields of its own specialty", () => {
  assert.equal(inferTemplate({ subjective: "x", safety_assessment: "" }), "mental_health_soap")
  assert.equal(inferTemplate({ subjective: "x", advice: "" }), "general_opd")
  assert.equal(inferTemplate(undefined), "general_opd")
  assert.equal(chiefComplaint({ s: "Fever\nmore" }), "Fever")
  assert.equal(normaliseNote({ s: "a", p: "b" }).follow_up, "b")
  assert.equal(formatDuration(0), "0s")
  assert.equal(formatDuration(272), "4m 32s")
})

test("review cannot be skipped and approval is final", () => {
  assert.equal(canTransition("TRANSCRIBED", "APPROVED"), false)
  assert.equal(canTransition("UNDER_REVIEW", "APPROVED"), true)
  assert.equal(canTransition("APPROVED", "UNDER_REVIEW"), false)
})

test("patient rules", () => {
  const b = () => new PatientProfileBuilder()
  assert.doesNotThrow(() => b().withIdentity("Baby Rao", 0, "Female"))
  assert.throws(() => b().withIdentity("A", 151, "Male"), /Age/)
  assert.throws(() => b().withChronicConditions([{ name: "Diabetes", icdCode: "E1" }]), /ICD/)
  assert.throws(() => b().withEmergencyContact({ name: "Ravi", phone: "12" }), /7 digits/)
  assert.deepEqual(b().withAllergies([]).build(), { allergies: null })
  assert.deepEqual(b().withAllergies(undefined).build(), {})
})
