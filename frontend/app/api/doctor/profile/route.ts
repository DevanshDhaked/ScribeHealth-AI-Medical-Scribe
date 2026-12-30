import { NextRequest, NextResponse } from "next/server"
import { activeSession } from "@/lib/api-auth"
import { createServiceClient } from "@/utils/supabase/service"

export const runtime = "nodejs"

export async function PATCH(req: NextRequest) {
  const session = await activeSession()
  if (!session?.user?.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { specialization, licenseNumber } = await req.json()

  const supabase = createServiceClient()
  const { data, error } = await supabase
    .from("profiles")
    .update({
      specialization,
      license_number: licenseNumber
    })
    .eq("email", session.user.email)
    .select()
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}
