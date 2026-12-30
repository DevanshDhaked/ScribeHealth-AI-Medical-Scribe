import { NextRequest, NextResponse } from "next/server"
import { activeSession } from "@/lib/api-auth"
import { createServiceClient } from "@/utils/supabase/service"

export const runtime = "nodejs"

/** Sends the owning doctor to a link that stops working after 10 minutes. The bucket is private. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await activeSession()
  const email = session?.user?.email
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const supabase = createServiceClient()
  const { data: row } = await supabase
    .from("sessions").select("id").eq("id", id).eq("doctor_email", email).maybeSingle()
  if (!row) return NextResponse.json({ error: "Session not found" }, { status: 404 })

  const { data, error } = await supabase.storage.from("sessions").createSignedUrl(`${email}/${id}.webm`, 600)
  if (error || !data) return NextResponse.json({ error: "Recording not found" }, { status: 404 })
  return NextResponse.redirect(data.signedUrl)
}
