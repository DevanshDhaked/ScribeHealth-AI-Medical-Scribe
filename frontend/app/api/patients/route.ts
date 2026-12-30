import { NextRequest, NextResponse } from "next/server"
import { activeSession } from "@/lib/api-auth"
import { createServiceClient } from "@/utils/supabase/service"
import { PatientProfileBuilder, PatientProfileError } from "@/lib/patient-profile-builder"

export const runtime = "nodejs"

export async function GET() {
  const session = await activeSession()
  const email = session?.user?.email
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const { data, error } = await createServiceClient()
    .from("patients")
    .select("*")
    .eq("doctor_email", email)
    .order("created_at", { ascending: false })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ patients: data ?? [] })
}

export async function POST(req: NextRequest) {
  const session = await activeSession()
  const email = session?.user?.email
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const body = await req.json()
  let row: Record<string, unknown>
  try {
    row = new PatientProfileBuilder()
      .withIdentity(body.name, body.age, body.gender)
      .withContact(body.email, body.phone)
      .withChronicConditions(body.chronicConditions)
      .withAllergies(body.allergies)
      .withEmergencyContact(body.emergencyContact)
      .withInsurance(body.insuranceDetails)
      .build()
  } catch (err) {
    if (err instanceof PatientProfileError) return NextResponse.json({ error: err.message }, { status: 400 })
    throw err
  }

  const id = crypto.randomUUID()
  const { error } = await createServiceClient().from("patients").insert({
    ...row,
    id,
    doctor_email:    email,
    organization_id: session.user.organizationId ?? null,
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ id })
}

export async function DELETE(req: NextRequest) {
  const session = await activeSession()
  const email = session?.user?.email
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const { id } = await req.json() as { id: string }
  if (!id) return NextResponse.json({ error: "Missing patient id" }, { status: 400 })

  const supabase = createServiceClient()
  // Sessions go with the patient (on delete cascade), so their recordings must go too.
  const { data: sessions } = await supabase
    .from("sessions").select("id").eq("patient_id", id).eq("doctor_email", email)

  const { data, error } = await supabase
    .from("patients").delete().eq("id", id).eq("doctor_email", email).select("id")
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data?.length) return NextResponse.json({ error: "Patient not found" }, { status: 404 })

  if (sessions?.length) {
    await supabase.storage.from("sessions").remove(sessions.map(s => `${email}/${s.id}.webm`))
  }
  return NextResponse.json({ ok: true })
}
