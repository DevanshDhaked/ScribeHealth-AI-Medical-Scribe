import { NextRequest, NextResponse } from "next/server"
import { activeSession } from "@/lib/api-auth"
import { createServiceClient } from "@/utils/supabase/service"
import { PatientProfileBuilder, PatientProfileError } from "@/lib/patient-profile-builder"

export const runtime = "nodejs"

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const session = await activeSession()
  const email = session?.user?.email
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const body = await req.json()
  let updates: Record<string, unknown>
  try {
    updates = new PatientProfileBuilder()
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
  if (!Object.keys(updates).length) return NextResponse.json({ ok: true })

  const { data, error } = await createServiceClient()
    .from("patients").update(updates).eq("id", id).eq("doctor_email", email).select("id")
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data?.length) return NextResponse.json({ error: "Patient not found" }, { status: 404 })
  return NextResponse.json({ ok: true })
}
