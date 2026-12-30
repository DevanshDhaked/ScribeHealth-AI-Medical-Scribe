"use client"

import * as React from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Loader2, Sparkles, Check, CheckCircle2, XCircle, Lock } from "lucide-react"
import { Session, useScribeStore } from "@/lib/mock-store"
import { logAudit } from "@/lib/audit"
import {
  sendSystemNotification,
  noteApprovedTemplate,
} from "@/lib/notifications"
import { toast } from "sonner"
import { useRouter } from "next/navigation"
import { cn } from "@/lib/utils"
import { TEMPLATE_FIELDS, TEMPLATE_LABELS, inferTemplate, normaliseNote } from "@/lib/note-templates"

// ── NoteEditor ────────────────────────────────────────────────────────────────

interface NoteEditorProps {
  session: Session
  initialNote: Record<string, string>
  template: string
}

type SaveState = "idle" | "saving" | "saved"

function NoteEditor({ session, initialNote, template: initialTemplate }: NoteEditorProps) {
  const { updateSession, transitionSession, userEmail, getPatient } = useScribeStore()
  const router = useRouter()
  const patientName = getPatient(session.patientId)?.name ?? "Patient"
  const [template, setTemplate]         = React.useState(initialTemplate)
  const [note, setNote]                 = React.useState<Record<string, string>>(initialNote)
  const [saveState, setSaveState]       = React.useState<SaveState>("idle")
  const [isRegenerating, setIsRegenerating] = React.useState(false)
  const [isApproving, setIsApproving]   = React.useState(false)
  const [isRejecting, setIsRejecting]   = React.useState(false)
  const saveTimer   = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const savedTimer  = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  const fields   = TEMPLATE_FIELDS[template] ?? TEMPLATE_FIELDS["general_opd"]
  const isLocked = session.status === "APPROVED"
  const isUnderReview = session.status === "UNDER_REVIEW" || session.status === "COMPLETED"
  const isRejected    = session.status === "REJECTED"

  // Edits wait 800ms before saving. `pending` holds what is typed but not yet saved,
  // with the text each field had before, so history shows one real change per edit.
  const pending = React.useRef<Record<string, string>>({})
  const noteRef = React.useRef(note)
  noteRef.current = note

  const flushEdits = React.useCallback(async () => {
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null }
    const changed = Object.entries(pending.current).filter(([key, before]) => before !== (noteRef.current[key] ?? ""))
    pending.current = {}
    if (!changed.length) return
    const current   = useScribeStore.getState().sessions.find(s => s.id === session.id)
    const timestamp = new Date().toISOString()
    try {
      await updateSession(session.id, {
        soap:  noteRef.current,
        edits: [
          ...(current?.edits ?? []),
          ...changed.map(([field, oldValue]) => ({ field, oldValue, newValue: noteRef.current[field] ?? "", timestamp })),
        ].slice(-20),
      })
    } catch (err) {
      // put them back so the next save tries again
      pending.current = { ...pending.current, ...Object.fromEntries(changed) }
      throw err
    }
    // Field names only: clinical text belongs in the note, not in a log that admins read
    await logAudit("note_edited", "session", session.id, { fields: changed.map(([k]) => k).join(", ") })
  }, [session.id, updateSession])

  // Save anything still waiting when the doctor leaves the page or switches tab
  React.useEffect(() => () => { void flushEdits().catch(() => toast.error("Your last edit was not saved")) }, [flushEdits])

  const handleFieldChange = (key: string, value: string) => {
    if (isLocked) return
    if (!(key in pending.current)) pending.current[key] = note[key] ?? ""
    setNote(prev => ({ ...prev, [key]: value }))
    setSaveState("saving")

    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(async () => {
      try {
        await flushEdits()
        setSaveState("saved")
        if (savedTimer.current) clearTimeout(savedTimer.current)
        savedTimer.current = setTimeout(() => setSaveState("idle"), 2000)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Failed to save")
        setSaveState("idle")
      }
    }, 800)
  }

  /** Ask for a new draft in the given template. The current note is replaced only if this works. */
  const requestNote = async (forTemplate: string) => {
    const res = await fetch("/api/generate-note", {
      method:  "POST",
      headers: { "Content-Type": "application/json" },
      body:    JSON.stringify({ transcript: session.transcription ?? "", template: forTemplate }),
    })
    const data = await res.json().catch(() => ({})) as { note?: Record<string, string>; error?: string }
    if (!res.ok || !data.note) throw new Error(data.error ?? "Regeneration failed")
    return data.note
  }

  const handleTemplateChange = async (newTemplate: string) => {
    if (isLocked || newTemplate === template) return
    setIsRegenerating(true)
    try {
      await flushEdits()
      const newNote = await requestNote(newTemplate)
      await updateSession(session.id, { soap: newNote, status: "UNDER_REVIEW" })
      setTemplate(newTemplate)
      setNote(newNote)
      await logAudit("note_regenerated", "session", session.id, { template: newTemplate })
      toast.success(`Note regenerated for ${TEMPLATE_LABELS[newTemplate] ?? newTemplate}`)
    } catch (err) {
      toast.error(`${err instanceof Error ? err.message : "Regeneration failed"} Your current note is unchanged.`)
    } finally {
      setIsRegenerating(false)
    }
  }

  // FR-08: Approve — locks the note permanently
  const handleApprove = async () => {
    setIsApproving(true)
    try {
      await flushEdits()
      await transitionSession(session.id, "APPROVED", { soap: note })    // UNDER_REVIEW → APPROVED, in one step
      await logAudit("note_approved", "session", session.id)
      if (userEmail) {
        const { subject, body } = noteApprovedTemplate(patientName, session.id)
        void sendSystemNotification(userEmail, subject, body, `note_approved:${session.id}`)
      }
      toast.success("Note approved and locked")
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to approve note")
    } finally {
      setIsApproving(false)
    }
  }

  // FR-08: Reject — flags for regeneration
  const handleReject = async () => {
    setIsRejecting(true)
    try {
      await flushEdits()
      await transitionSession(session.id, "REJECTED")    // UNDER_REVIEW → REJECTED
      await logAudit("note_rejected", "session", session.id)
      toast.info("Note rejected — use 'Regenerate' to create a new one")
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to reject note")
    } finally {
      setIsRejecting(false)
    }
  }

  // FR-08: Regenerate after rejection
  const handleRegenerate = async () => {
    setIsRegenerating(true)
    try {
      const newNote = await requestNote(template)
      setNote(newNote)
      await transitionSession(session.id, "UNDER_REVIEW", { soap: newNote })  // REJECTED → UNDER_REVIEW
      await logAudit("note_regenerated", "session", session.id)
      toast.success("Note regenerated — review and approve when ready")
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Regeneration failed")
    } finally {
      setIsRegenerating(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* ── Approved banner ── */}
      {isLocked && (
        <div className="flex items-center gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3">
          <Lock className="w-4 h-4 text-emerald-700 shrink-0" />
          <p className="text-sm text-emerald-800 font-medium">
            This note has been approved and is locked for editing.
          </p>
        </div>
      )}

      {/* ── Rejected banner ── */}
      {isRejected && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <XCircle className="w-4 h-4 text-red-700 shrink-0" />
            <p className="text-sm text-red-800 font-medium">
              This note was rejected and is flagged for regeneration.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5 text-xs border-red-300 text-red-700 hover:bg-red-100 shrink-0"
            onClick={handleRegenerate}
            disabled={isRegenerating}
          >
            {isRegenerating
              ? <><Loader2 className="w-3 h-3 animate-spin" /> Regenerating…</>
              : <><Sparkles className="w-3 h-3" /> Regenerate note</>
            }
          </Button>
        </div>
      )}

      {/* Controls row */}
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-sm text-muted-foreground">Template:</span>
        <Badge variant="secondary">{TEMPLATE_LABELS[template] ?? template}</Badge>
        {!isLocked && (
          <Select value={template} onValueChange={handleTemplateChange} disabled={isRegenerating || isRejected}>
            <SelectTrigger className="w-[200px] h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(TEMPLATE_LABELS).map(([value, label]) => (
                <SelectItem key={value} value={value} className="text-xs">{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {isRegenerating && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="w-3 h-3 animate-spin" /> Regenerating…
          </span>
        )}
      </div>

      <Separator />

      {/* Fields */}
      <div className="space-y-4">
        {fields.map(field => (
          <div key={field.key} className="space-y-1.5">
            <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {field.label}
            </Label>
            <Textarea
              value={note[field.key] ?? ""}
              onChange={e => handleFieldChange(field.key, e.target.value)}
              placeholder={`${field.label}…`}
              className={cn("text-sm resize-none leading-relaxed", isLocked && "opacity-70 cursor-not-allowed")}
              rows={3}
              disabled={isRegenerating || isLocked || isRejected}
            />
          </div>
        ))}
      </div>

      {/* Bottom action row */}
      <div className="flex items-center justify-between pt-2 flex-wrap gap-3">
        {/* Save indicator */}
        <span className="text-xs text-muted-foreground flex items-center gap-1.5">
          {saveState === "saving" && <><Loader2 className="w-3 h-3 animate-spin" /> Saving…</>}
          {saveState === "saved"  && <><Check className="w-3 h-3 text-green-600" /> Saved</>}
        </span>

        <div className="flex items-center gap-2">
          {/* Approve / Reject — only when note is under review */}
          {isUnderReview && !isLocked && (
            <>
              <Button
                size="sm"
                variant="ghost"
                className="gap-1.5 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                onClick={handleReject}
                disabled={isRejecting || isApproving}
              >
                {isRejecting
                  ? <Loader2 className="w-3 h-3 animate-spin" />
                  : <XCircle className="w-3.5 h-3.5" />
                }
                Reject
              </Button>
              <Button
                size="sm"
                className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={handleApprove}
                disabled={isApproving || isRejecting}
              >
                {isApproving
                  ? <Loader2 className="w-3 h-3 animate-spin" />
                  : <CheckCircle2 className="w-3.5 h-3.5" />
                }
                Approve note
              </Button>
            </>
          )}

          {/* Save & complete — shown when not yet under review and not locked */}
          {!isUnderReview && !isLocked && !isRejected && (
            <Button
              onClick={async () => {
                setSaveState("saving")
                try {
                  await flushEdits()
                  await updateSession(session.id, { soap: note, status: "UNDER_REVIEW" })
                  await logAudit("note_under_review", "session", session.id)
                  toast.success("Session note saved")
                  router.refresh()
                } catch {
                  toast.error("Failed to save")
                } finally { setSaveState("idle") }
              }}
              disabled={saveState === "saving"}
              size="sm"
            >
              Save &amp; complete
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

// ── NoteSection ───────────────────────────────────────────────────────────────

interface NoteSectionProps {
  session: Session
}

export function NoteSection({ session }: NoteSectionProps) {
  const router = useRouter()
  const { transitionSession } = useScribeStore()
  const [isGenerating, setIsGenerating] = React.useState(false)

  const initialNote = normaliseNote(session.soap)
  const template    = inferTemplate(session.soap)
  const hasNote      = Object.values(initialNote).some(v => v?.trim())
  const hasTranscript = !!session.transcription

  if (!hasNote && !hasTranscript && session.status !== "SCHEDULED" && session.audioUrl) {
    return (
      <p className="text-sm text-muted-foreground py-8 text-center">
        The recording is saved but not transcribed yet. Open the Transcript tab and choose “Transcribe now”.
      </p>
    )
  }

  if (!hasNote && !hasTranscript) {
    return (
      <p className="text-sm text-muted-foreground py-8 text-center">
        No clinical note available for this session.
      </p>
    )
  }

  if (!hasNote && hasTranscript) {
    const handleGenerate = async () => {
      setIsGenerating(true)
      try {
        const res = await fetch("/api/generate-note", {
          method:  "POST",
          headers: { "Content-Type": "application/json" },
          body:    JSON.stringify({ transcript: session.transcription }),
        })
        if (!res.ok) throw new Error("Generation failed")
        const { note } = await res.json() as { note: Record<string, string> }
        await transitionSession(session.id, "UNDER_REVIEW", { soap: note })   // TRANSCRIBED → UNDER_REVIEW
        await logAudit("note_generated", "session", session.id)
        toast.success("Clinical note generated")
        router.refresh()
      } catch {
        toast.error("Failed to generate note")
      } finally {
        setIsGenerating(false)
      }
    }

    return (
      <div className="flex flex-col items-center justify-center py-12 space-y-3 text-center">
        <p className="text-sm text-muted-foreground">
          Clinical note was not generated for this session.
        </p>
        <Button onClick={handleGenerate} disabled={isGenerating} className="gap-2">
          {isGenerating
            ? <><Loader2 className="w-4 h-4 animate-spin" /> Generating…</>
            : <><Sparkles className="w-4 h-4" /> Generate clinical note</>
          }
        </Button>
      </div>
    )
  }

  return <NoteEditor session={session} initialNote={initialNote} template={template} />
}
