"use client"

import { create } from "zustand"
import { logAudit } from "@/lib/audit"
import { assertTransition } from "@/lib/session-state-machine"

export interface ChronicCondition {
  name: string
  icdCode?: string
  diagnosedYear?: number
}

export interface Allergy {
  substance: string
  severity: "mild" | "moderate" | "severe"
  reaction?: string
}

export interface EmergencyContact {
  name: string
  relationship?: string
  phone: string
}

export interface InsuranceDetails {
  provider: string
  policyNumber: string
  validUntil?: string
}

export interface Patient {
  id: string
  name: string
  age: number
  gender: string
  email?: string
  phone?: string
  chronicConditions?: ChronicCondition[]
  allergies?: Allergy[]
  emergencyContact?: EmergencyContact
  insuranceDetails?: InsuranceDetails
}

// Full 7-stage lifecycle (FR-11). Old values kept for backward compat with existing DB rows.
export type SessionStatus =
  | "SCHEDULED"    // session created, recording not started
  | "IN_PROGRESS"  // recording in progress
  | "RECORDED"     // recording stopped, transcription pending
  | "TRANSCRIBED"  // transcript ready, note generation pending
  | "UNDER_REVIEW" // note generated, awaiting doctor approval
  | "APPROVED"     // doctor approved — note is locked
  | "REJECTED"     // doctor rejected — flagged for regeneration
  // legacy statuses for backward compat
  | "IDLE" | "PROCESSING" | "COMPLETED"

// FR-05: structured medical entities extracted from transcript
export interface MedicalEntities {
  symptoms:      string[]
  diagnoses:     string[]
  medications:   Array<{ name: string; dosage: string; frequency: string }>
  allergies:     Array<{ substance: string; severity: string }>
  vitals:        Array<{ metric: string; value: string; unit: string }>
  treatmentPlans: string[]
}

export interface Session {
  id: string
  patientId: string
  createdAt: string
  status: SessionStatus
  soap?: Record<string, string>
  transcription?: string
  audioUrl?: string
  durationSeconds?: number
  entities?: MedicalEntities
  edits?: Array<{
    field: string
    oldValue: string
    newValue: string
    timestamp: string
  }>
  prescription?: {
    diagnosis: string
    medicines: Array<{
      id: string
      name: string
      dose: string
      frequency: string
      duration: string
      timing: string
    }>
    nextSteps: string
  }
}

export interface SafeZone {
  xPct: number
  yPct: number
  widthPct: number
  heightPct: number
  fontSizePt: number
  lineHeightPt: number
}

export interface PrescriptionTemplate {
  id: string
  imagePath: string
  imageUrl: string
  imageWidth: number
  imageHeight: number
  safeZone: SafeZone
}

/** Calls our own API and turns an error response into a thrown Error with its message. */
async function api<T = unknown>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error ?? "Something went wrong. Please try again.")
  return data as T
}

interface ScribeStore {
  loaded: boolean
  loadError: string | null
  userEmail: string | null
  setUserEmail: (email: string) => void

  patients: Patient[]
  sessions: Session[]

  fetchPatients: () => Promise<void>
  addPatient: (patient: Omit<Patient, "id">) => Promise<string>
  updatePatientProfile: (id: string, data: Omit<Patient, "id" | "name" | "age" | "gender">) => Promise<void>
  deletePatient: (id: string) => Promise<void>
  fetchAllSessions: () => Promise<void>
  fetchSessions: (patientId: string) => Promise<void>
  addSession: (patientId: string, consentConfirmedAt: string) => Promise<string>
  updateSession: (id: string, data: Partial<Session>) => Promise<void>
  transitionSession: (id: string, status: SessionStatus, extraData?: Omit<Partial<Session>, "status">) => Promise<void>
  deleteSession: (id: string, deleteAudio?: boolean) => Promise<string | undefined>

  getPatient: (id: string) => Patient | undefined
  getSessions: (patientId: string) => Session[]

  prescriptionTemplate: PrescriptionTemplate | null
  fetchPrescriptionTemplate: () => Promise<void>
  setPrescriptionTemplate: (template: PrescriptionTemplate | null) => void
}

function rowToSession(row: Record<string, unknown>): Session {
  return {
    id:            row.id as string,
    patientId:     (row.patient_id as string) ?? "",
    createdAt:     row.created_at as string,
    status:        row.status as Session["status"],
    soap:          row.soap as Session["soap"] ?? undefined,
    transcription: (row.transcription as string) ?? undefined,
    // the bucket is private: play it through our own route, which checks who is asking
    audioUrl:      row.audio_url ? `/api/sessions/${row.id}/audio` : undefined,
    durationSeconds: (row.duration_seconds as number) ?? undefined,
    entities:      row.entities as Session["entities"] ?? undefined,
    edits:         (row.edits as Session["edits"]) ?? [],
    prescription:  row.prescription as Session["prescription"] ?? undefined,
  }
}

export const useScribeStore = create<ScribeStore>()((set, get) => ({
  userEmail: null,
  loaded: false,
  loadError: null,

  setUserEmail: (email: string) => {
    // A different doctor on the same computer must never see the last one's patients
    if (get().userEmail !== email) {
      set({ patients: [], sessions: [], prescriptionTemplate: null, loaded: false })
    }
    set({ userEmail: email, loadError: null })
    Promise.all([get().fetchPatients(), get().fetchAllSessions(), get().fetchPrescriptionTemplate()])
      .then(() => set({ loaded: true }))
      .catch(err => set({ loaded: true, loadError: err instanceof Error ? err.message : "Could not load your data" }))
  },

  patients: [],
  sessions: [],

  fetchPatients: async () => {
    const email = get().userEmail
    if (!email) return
    const { patients } = await api<{ patients: Record<string, unknown>[] }>("/api/patients")
    set({
      patients: patients.map(row => ({
        id:                row.id as string,
        name:              row.name as string,
        age:               row.age as number,
        gender:            row.gender as string,
        email:             (row.email as string)             ?? undefined,
        phone:             (row.phone as string)             ?? undefined,
        chronicConditions: (row.chronic_conditions as ChronicCondition[]) ?? undefined,
        allergies:         (row.allergies as Allergy[])                   ?? undefined,
        emergencyContact:  (row.emergency_contact as EmergencyContact)    ?? undefined,
        insuranceDetails:  (row.insurance_details as InsuranceDetails)    ?? undefined,
      })),
    })
  },

  addPatient: async (data) => {
    const { id } = await api<{ id: string }>("/api/patients", "POST", data)
    set(state => ({ patients: [{ id, ...data }, ...state.patients] }))
    await logAudit("patient_created", "patient", id, { name: data.name })
    return id
  },

  updatePatientProfile: async (id, data) => {
    // undefined is dropped from JSON, so send null: otherwise removing the last allergy never saves
    const body = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v ?? null]))
    await api(`/api/patients/${id}`, "PATCH", body)
    set(state => ({
      patients: state.patients.map(p => p.id === id ? { ...p, ...data } : p),
    }))
    await logAudit("patient_updated", "patient", id)
  },

  deletePatient: async (id) => {
    await api("/api/patients", "DELETE", { id })
    set(state => ({
      patients: state.patients.filter(p => p.id !== id),
      sessions: state.sessions.filter(s => s.patientId !== id),
    }))
    await logAudit("patient_deleted", "patient", id)
  },

  fetchAllSessions: async () => {
    const email = get().userEmail
    if (!email) return
    const { sessions } = await api<{ sessions: Record<string, unknown>[] }>("/api/sessions")
    set({ sessions: sessions.map(rowToSession) })
  },

  fetchSessions: async (patientId) => {
    const email = get().userEmail
    if (!email) return
    const { sessions } = await api<{ sessions: Record<string, unknown>[] }>(`/api/sessions?patientId=${encodeURIComponent(patientId)}`)
    const mapped = sessions.map(rowToSession)
    set(state => ({
      sessions: [
        ...state.sessions.filter(s => s.patientId !== patientId),
        ...mapped,
      ],
    }))
  },


  addSession: async (patientId, consentConfirmedAt) => {
    const { id, createdAt } = await api<{ id: string; createdAt: string }>("/api/sessions", "POST", { patientId, consentConfirmedAt })
    const newSession: Session = { id, patientId, createdAt, status: "SCHEDULED" }
    set(state => ({ sessions: [newSession, ...state.sessions] }))
    return id
  },

  updateSession: async (id, data) => {
    // audio_url is written by /api/transcribe when it saves the recording
    const { audioUrl: _audioUrl, id: _id, createdAt: _createdAt, ...body } = data
    if (Object.keys(body).length) await api(`/api/sessions/${id}`, "PATCH", body)
    set(state => ({
      sessions: state.sessions.map(s => s.id === id ? { ...s, ...data } : s),
    }))
  },

  transitionSession: async (id, status, extraData) => {
    const session = get().sessions.find(s => s.id === id)
    if (!session) throw new Error(`Session ${id} not found`)
    assertTransition(session.status, status)
    await get().updateSession(id, { ...extraData, status })
  },

  deleteSession: async (id, deleteAudio = false) => {
    const { warning } = await api<{ warning?: string }>(`/api/sessions/${id}${deleteAudio ? "?audio=1" : ""}`, "DELETE")
    set(state => ({ sessions: state.sessions.filter(s => s.id !== id) }))
    await logAudit("session_deleted", "session", id, { audioDeleted: deleteAudio && !warning })
    return warning
  },

  getPatient:  (id) => get().patients.find(p => p.id === id),
  getSessions: (patientId) => get().sessions.filter(s => s.patientId === patientId),

  prescriptionTemplate: null,

  fetchPrescriptionTemplate: async () => {
    if (!get().userEmail) return
    const { template } = await api<{ template: PrescriptionTemplate | null }>("/api/prescription-templates")
    set({ prescriptionTemplate: template })
  },

  setPrescriptionTemplate: (template) => set({ prescriptionTemplate: template }),
}))
