"use client"

import * as React from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Loader2, RefreshCw } from "lucide-react"
import { Session, useScribeStore } from "@/lib/mock-store"
import { logAudit } from "@/lib/audit"
import { toast } from "sonner"
import { useRouter } from "next/navigation"

interface TranscriptPanelProps {
  session: Session
}

export function TranscriptPanel({ session }: TranscriptPanelProps) {
  const router = useRouter()
  const { updateSession, transitionSession } = useScribeStore()
  const [isTranscribing, setIsTranscribing] = React.useState(false)
  const hasAudio = !!session.audioUrl
  const hasTranscript = !!session.transcription

  const isLocked = session.status === "APPROVED"

  const handleTranscribe = async () => {
    setIsTranscribing(true)
    try {
      const fd = new FormData()
      fd.append("sessionId", session.id)
      const res  = await fetch("/api/transcribe", { method: "POST", body: fd })
      const data = await res.json().catch(() => ({})) as { transcript?: string; error?: string }
      if (!res.ok) throw new Error(data.error ?? "Transcription failed")
      if (!data.transcript?.trim()) throw new Error("No speech was heard in the recording")

      if (session.status === "RECORDED") {
        await transitionSession(session.id, "TRANSCRIBED", { transcription: data.transcript })
      } else {
        await updateSession(session.id, { transcription: data.transcript })
      }
      await logAudit("session_transcribed", "session", session.id)
      toast.success("Transcript ready")
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Transcription failed")
    } finally {
      setIsTranscribing(false)
    }
  }

  // Path A — no transcript
  if (!hasTranscript) {
    return (
      <div className="flex flex-col items-center gap-3 py-8 text-center">
        <p className="text-sm text-muted-foreground">
          {hasAudio
            ? "Audio was recorded but transcription hasn't run yet."
            : "No audio or transcript available for this session."}
        </p>
        {hasAudio && (
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            onClick={handleTranscribe}
            disabled={isTranscribing}
          >
            {isTranscribing
              ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Transcribing…</>
              : <><RefreshCw className="w-3.5 h-3.5" /> Transcribe now</>
            }
          </Button>
        )}
      </div>
    )
  }

  // Path B — transcript exists
  return (
    <div className="space-y-3">
      {hasAudio && !isLocked && (
        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            onClick={handleTranscribe}
            disabled={isTranscribing}
          >
            {isTranscribing
              ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Transcribing…</>
              : <><RefreshCw className="w-3.5 h-3.5" /> Re-transcribe</>
            }
          </Button>
        </div>
      )}
      <pre className="text-sm text-muted-foreground whitespace-pre-wrap font-sans leading-relaxed">
        {session.transcription}
      </pre>
    </div>
  )
}
