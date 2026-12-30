import { NextRequest, NextResponse } from "next/server"
import { activeSession } from "@/lib/api-auth"
import { createServiceClient } from "@/utils/supabase/service"
import { TranscriptionServiceFactory } from "@/lib/transcription-factory"

export const runtime = "nodejs"
export const maxDuration = 60

/** With `audio`: save the recording, then transcribe it. Without: transcribe the saved recording again. */
export async function POST(req: NextRequest) {
  const session = await activeSession()
  const email = session?.user?.email
  if (!email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const formData  = await req.formData()
  const audio     = formData.get("audio")     as File | null
  const sessionId = formData.get("sessionId") as string | null
  if (!sessionId) return NextResponse.json({ error: "Missing sessionId" }, { status: 400 })

  const supabase = createServiceClient()
  const { data: row } = await supabase
    .from("sessions").select("status").eq("id", sessionId).eq("doctor_email", email).maybeSingle()
  if (!row) return NextResponse.json({ error: "Session not found" }, { status: 404 })
  if (row.status === "APPROVED") return NextResponse.json({ error: "This note is approved and locked." }, { status: 409 })

  const storagePath = `${email}/${sessionId}.webm`
  let audioBuffer: Buffer
  let audioSaved = true

  if (audio) {
    audioBuffer = Buffer.from(await audio.arrayBuffer())
    // Best effort: transcription continues even if storage fails.
    const { error } = await supabase.storage
      .from("sessions").upload(storagePath, audioBuffer, { contentType: "audio/webm", upsert: true })
    audioSaved = !error
    // Recorded now, not after transcription, so a failed transcription can be retried later.
    if (audioSaved) await supabase.from("sessions").update({ audio_url: storagePath }).eq("id", sessionId)
  } else {
    const { data, error } = await supabase.storage.from("sessions").download(storagePath)
    if (error || !data) return NextResponse.json({ error: "No saved recording for this session" }, { status: 404 })
    audioBuffer = Buffer.from(await data.arrayBuffer())
  }

  try {
    // Provider comes from the factory (currently Sarvam; swap via TRANSCRIPTION_PROVIDER)
    const transcript = await TranscriptionServiceFactory.create().transcribe(audioBuffer, audio?.type || "audio/webm")
    return NextResponse.json({ transcript, audioSaved })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Transcription failed", audioSaved },
      { status: 502 },
    )
  }
}
