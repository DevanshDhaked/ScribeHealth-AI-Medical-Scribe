import { notFound, redirect } from "next/navigation"
import { activeSession } from "@/lib/api-auth"
import { createServiceClient } from "@/utils/supabase/service"
import { TEMPLATE_FIELDS, TEMPLATE_LABELS, inferTemplate, normaliseNote } from "@/lib/note-templates"
import { PrintButton } from "./print-button"

export const dynamic = "force-dynamic"

/** Printable clinical report. Layout adapted from the second version of ScribeHealth. */
export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await activeSession()
  const email = session?.user?.email
  if (!email) redirect("/login")

  const supabase = createServiceClient()
  const [{ data: visit }, { data: doctor }] = await Promise.all([
    supabase.from("sessions").select("soap, status, created_at, patients(name, age, gender)")
      .eq("id", id).eq("doctor_email", email).maybeSingle(),
    supabase.from("profiles").select("name, specialization, license_number, organizations(name)")
      .eq("email", email).maybeSingle(),
  ])
  if (!visit?.soap) notFound()

  const note     = normaliseNote(visit.soap as Record<string, string>)
  const template = inferTemplate(note)
  const patient  = visit.patients as unknown as { name: string; age: number; gender: string } | null
  const clinic   = (doctor?.organizations as unknown as { name: string } | null)?.name
  const doctorName = doctor?.name ? `Dr. ${doctor.name.replace(/^dr\.?\s+/i, "")}` : "Doctor"
  const approved = visit.status === "APPROVED"

  return (
    <div className="min-h-screen bg-white text-gray-900">
      <div className="print:hidden flex justify-end px-6 py-4 border-b sticky top-0 bg-white">
        <PrintButton />
      </div>
      <main className="max-w-2xl mx-auto px-8 py-10 print:p-0 print:max-w-none">
        {!approved && (
          <p className="mb-6 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-900">
            Draft. The doctor has not approved this note yet.
          </p>
        )}
        <header className="border-b-2 border-gray-900 pb-4 mb-6">
          {clinic && <p className="text-lg font-bold">{clinic}</p>}
          <p className="font-semibold">
            {doctorName}
            {doctor?.specialization && <span className="font-normal text-gray-500"> · {doctor.specialization}</span>}
          </p>
          {doctor?.license_number && <p className="text-sm text-gray-500">Reg. no. {doctor.license_number}</p>}
        </header>
        <div className="flex justify-between mb-8">
          <div>
            <p className="text-xs uppercase tracking-wide text-gray-500">Patient</p>
            <p className="font-semibold">
              {patient?.name ?? "Not linked"}
              {patient && <span className="font-normal text-gray-600"> · {patient.age} yrs · {patient.gender}</span>}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs uppercase tracking-wide text-gray-500">Date</p>
            <p>{new Date(visit.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" })}</p>
          </div>
        </div>
        <h1 className="text-xs uppercase tracking-widest text-gray-500 font-medium mb-5">{TEMPLATE_LABELS[template]} note</h1>
        <div className="space-y-5">
          {TEMPLATE_FIELDS[template].filter(f => note[f.key]?.trim()).map(f => (
            <section key={f.key} className="break-inside-avoid">
              <h2 className="text-xs uppercase tracking-wide font-semibold text-gray-500 mb-1">{f.label}</h2>
              <p className="whitespace-pre-wrap leading-relaxed">{note[f.key]}</p>
            </section>
          ))}
        </div>
        <div className="mt-16 flex justify-end">
          <div className="text-center">
            <div className="border-t border-gray-400 w-48 mb-2" />
            <p className="text-sm font-semibold">{doctorName}</p>
          </div>
        </div>
      </main>
    </div>
  )
}
