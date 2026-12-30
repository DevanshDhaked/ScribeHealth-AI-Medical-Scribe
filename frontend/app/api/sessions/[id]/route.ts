import { NextRequest, NextResponse } from "next/server"
import { activeSession } from "@/lib/api-auth"
import { createServiceClient } from "@/utils/supabase/service"
import { canTransition } from "@/lib/session-state-machine"
import type { SessionStatus } from "@/lib/mock-store"

export const runtime = "nodejs"

type Params = { params: Promise<{ id: string }> }

const COLUMNS: Record<string, string> = {
  status:          "status",
  soap:            "soap",
  transcription:   "transcription",
  edits:           "edits",
  prescription:    "prescription",
  entities:        "entities",
  patientId:       "patient_id",
  durationSeconds: "duration_seconds",
}

// An approved note is a medical record. Only these may still change.
const ALLOWED_AFTER_APPROVAL = ["prescription", "patientId"]

export async function PATCH(req: NextRequest, { params }: Params) {
  const { id } = await params
  const session = await activeSession()
  const email = session?.user?.email
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const body = await req.json() as Record<string, unknown>
  const supabase = createServiceClient()
  const { data: row } = await supabase
    .from("sessions").select("status, soap").eq("id", id).eq("doctor_email", email).maybeSingle()
  if (!row) return NextResponse.json({ error: "Session not found" }, { status: 404 })

  const from = row.status as SessionStatus
  const keys = Object.keys(body).filter(k => k in COLUMNS)
  if (!keys.length) return NextResponse.json({ error: "Nothing to update" }, { status: 400 })

  if (from === "APPROVED" && keys.some(k => !ALLOWED_AFTER_APPROVAL.includes(k))) {
    return NextResponse.json({ error: "This note is approved and locked." }, { status: 409 })
  }

  const to = (body.status ?? from) as SessionStatus
  if (to !== from && !canTransition(from, to)) {
    return NextResponse.json({ error: `Illegal state transition: ${from} → ${to}` }, { status: 409 })
  }
  if (to === "APPROVED") {
    const note = (body.soap ?? row.soap ?? {}) as Record<string, string>
    if (!Object.values(note).some(v => v?.trim())) {
      return NextResponse.json({ error: "An empty note cannot be approved." }, { status: 400 })
    }
  }
  if (body.patientId) {
    const { data: patient } = await supabase
      .from("patients").select("id").eq("id", body.patientId as string).eq("doctor_email", email).maybeSingle()
    if (!patient) return NextResponse.json({ error: "Patient not found" }, { status: 404 })
  }

  const updates = Object.fromEntries(
    keys.map(k => [COLUMNS[k], k === "patientId" ? body[k] || null : body[k]])
  )
  // Matching on the old status stops two tabs from overwriting each other's step.
  const { data, error } = await supabase
    .from("sessions").update(updates)
    .eq("id", id).eq("doctor_email", email).eq("status", from).select("id")
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data?.length) {
    return NextResponse.json({ error: "This session changed in another window. Refresh and try again." }, { status: 409 })
  }
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const { id } = await params
  const session = await activeSession()
  const email = session?.user?.email
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const supabase = createServiceClient()
  const { data, error } = await supabase
    .from("sessions").delete().eq("id", id).eq("doctor_email", email).select("id")
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data?.length) return NextResponse.json({ error: "Session not found" }, { status: 404 })

  if (req.nextUrl.searchParams.get("audio") === "1") {
    const { error: audioError } = await supabase.storage.from("sessions").remove([`${email}/${id}.webm`])
    if (audioError) return NextResponse.json({ ok: true, warning: "Session deleted, but the recording could not be removed." })
  }
  return NextResponse.json({ ok: true })
}
