import { NextRequest, NextResponse } from "next/server"
import { activeSession } from "@/lib/api-auth"
import { createServiceClient } from "@/utils/supabase/service"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const session = await activeSession()
  const email = session?.user?.email
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  let query = createServiceClient().from("sessions").select("*").eq("doctor_email", email)
  const patientId = req.nextUrl.searchParams.get("patientId")
  if (patientId) query = query.eq("patient_id", patientId)

  const { data, error } = await query.order("created_at", { ascending: false })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ sessions: data ?? [] })
}

export async function POST(req: NextRequest) {
  const session = await activeSession()
  const email = session?.user?.email
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const { patientId, consentConfirmedAt } = await req.json() as { patientId: string; consentConfirmedAt?: string }
  if (!patientId) return NextResponse.json({ error: "Missing patientId" }, { status: 400 })
  if (!consentConfirmedAt) return NextResponse.json({ error: "Patient consent is required" }, { status: 400 })

  const supabase = createServiceClient()
  const { data: patient } = await supabase
    .from("patients").select("id").eq("id", patientId).eq("doctor_email", email).maybeSingle()
  if (!patient) return NextResponse.json({ error: "Patient not found" }, { status: 404 })

  const id = crypto.randomUUID()
  const createdAt = new Date().toISOString()
  const { error } = await supabase.from("sessions").insert({
    id,
    patient_id:           patientId,
    doctor_email:         email,
    organization_id:      session.user.organizationId ?? null,
    created_at:           createdAt,
    status:               "SCHEDULED",
    edits:                [],
    consent_confirmed_at: createdAt, // server clock, not the browser's
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ id, createdAt })
}
