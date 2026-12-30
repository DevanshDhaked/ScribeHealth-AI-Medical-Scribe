import { NextRequest, NextResponse } from "next/server"
import { activeSession } from "@/lib/api-auth"
import { createServiceClient } from "@/utils/supabase/service"
import { PDFDocument, PDFFont, rgb, StandardFonts } from "pdf-lib"

export const runtime = "nodejs"
export const maxDuration = 30

interface Medicine {
  name: string
  dose: string
  frequency: string
  duration: string
  timing: string
}

/** Break text into lines that fit `width`, measured with the real font. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = []
  let line = ""
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word
    if (line && font.widthOfTextAtSize(next, size) > width) { out.push(line); line = word }
    else line = next
  }
  if (line) out.push(line)
  return out
}

interface GenerateRequest {
  sessionId: string
  templateId: string
  patientName: string
  age: string
  dateStr: string
  reasonForVisit: string
  whatsWrong: string
  medicines: Medicine[]
  nextSteps: string[]
}

export async function POST(req: NextRequest) {
  const session = await activeSession()
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const body = await req.json() as GenerateRequest

  const supabase = createServiceClient()

  const doctorEmail = session.user?.email
  if (!doctorEmail) return NextResponse.json({ error: "No email in session" }, { status: 400 })

  // Only an approved note may leave the clinic as a prescription (FR-08, FR-09)
  const { data: visit } = await supabase
    .from("sessions").select("status").eq("id", body.sessionId ?? "").eq("doctor_email", doctorEmail).maybeSingle()
  if (!visit) return NextResponse.json({ error: "Session not found" }, { status: 404 })
  if (visit.status !== "APPROVED") {
    return NextResponse.json({ error: "Approve the clinical note before creating the prescription." }, { status: 409 })
  }

  // Fetch template row and verify ownership
  const { data: tmpl, error: tmplError } = await supabase
    .from("prescription_templates")
    .select()
    .eq("id", body.templateId)
    .single()

  if (tmplError || !tmpl) {
    return NextResponse.json({ error: "Template not found" }, { status: 404 })
  }

  if (tmpl.doctor_email !== doctorEmail) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }

  // Download letterhead image from Supabase Storage
  const { data: imgData, error: imgError } = await supabase.storage
    .from("prescription-templates")
    .download(tmpl.image_path)

  if (imgError || !imgData) {
    return NextResponse.json({ error: "Failed to download letterhead image" }, { status: 500 })
  }

  const imgBuffer = Buffer.from(await imgData.arrayBuffer())

  // Determine PDF page size: A4 width, height proportional to image aspect ratio
  const A4_WIDTH_PT = 595.28
  const aspectRatio = tmpl.image_height / tmpl.image_width
  const pageHeight  = A4_WIDTH_PT * aspectRatio

  const pdfDoc = await PDFDocument.create()

  // Embed letterhead
  const isJpeg   = tmpl.image_path.endsWith(".jpg") || tmpl.image_path.endsWith(".jpeg")
  const embedded = isJpeg
    ? await pdfDoc.embedJpg(imgBuffer)
    : await pdfDoc.embedPng(imgBuffer)

  const newPage = () => {
    const p = pdfDoc.addPage([A4_WIDTH_PT, pageHeight])
    p.drawImage(embedded, { x: 0, y: 0, width: A4_WIDTH_PT, height: pageHeight })
    return p
  }
  let page = newPage()

  // Safe zone coordinates (percentage → points)
  const sz = tmpl.safe_zone as Record<string, number>
  const zoneX      = sz.x_pct      * A4_WIDTH_PT
  const zoneY      = sz.y_pct      * pageHeight
  const zoneWidth  = sz.width_pct  * A4_WIDTH_PT
  const zoneHeight = sz.height_pct * pageHeight
  // font_size_pt / line_height_pt are stored in image-pixel units (same coordinate space
  // as the pixel zone drawn on the canvas). Scale them to PDF points the same way the
  // image itself is scaled: imageWidth px → A4_WIDTH_PT pt.
  const imgScale      = A4_WIDTH_PT / tmpl.image_width
  const fontSizePt    = (sz.font_size_pt   ?? 10) * imgScale
  const lineHeightPt  = (sz.line_height_pt ?? 16) * imgScale

  // PDF coordinate system: origin at bottom-left, y increases upward
  // Convert: pdfY = pageHeight - imageY - zoneHeight
  const pdfZoneTop = pageHeight - zoneY

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica)
  const fontBold    = await pdfDoc.embedFont(StandardFonts.HelveticaBold)

  // Build text lines
  const lines: Array<{ text: string; bold: boolean; indent: number }> = []

  lines.push({ text: `${body.patientName}  ·  Age: ${body.age}  ·  ${body.dateStr}`, bold: true, indent: 0 })
  if (body.reasonForVisit) lines.push({ text: `Reason for visit: ${body.reasonForVisit}`, bold: false, indent: 0 })
  lines.push({ text: "", bold: false, indent: 0 })

  if (body.whatsWrong) {
    lines.push({ text: "What's wrong:", bold: true, indent: 0 })
    lines.push({ text: body.whatsWrong, bold: false, indent: 8 })
    lines.push({ text: "", bold: false, indent: 0 })
  }

  if (body.medicines.length > 0) {
    lines.push({ text: "Medicines:", bold: true, indent: 0 })
    body.medicines.forEach((med, i) => {
      lines.push({ text: `${i + 1}. ${med.name}`, bold: false, indent: 4 })
      const detail = [med.dose, med.frequency, med.duration, med.timing ? `(${med.timing})` : ""]
        .filter(Boolean).join("  ·  ")
      lines.push({ text: detail, bold: false, indent: 12 })
    })
    lines.push({ text: "", bold: false, indent: 0 })
  }

  if (body.nextSteps.filter(Boolean).length > 0) {
    lines.push({ text: "What to do next:", bold: true, indent: 0 })
    body.nextSteps.filter(Boolean).forEach(step => {
      lines.push({ text: `• ${step}`, bold: false, indent: 4 })
    })
  }

  // Draw top-to-bottom inside the safe zone. When it is full, carry on to a new page:
  // a medicine must never be dropped from a prescription.
  const zoneBottom = pageHeight - zoneY - zoneHeight
  let cursorY = pdfZoneTop - lineHeightPt
  try {
    for (const line of lines) {
      if (!line.text) { cursorY -= lineHeightPt * 0.5; continue }
      const font = line.bold ? fontBold : fontRegular
      for (const text of wrap(line.text, font, fontSizePt, zoneWidth - line.indent)) {
        if (cursorY < zoneBottom) { page = newPage(); cursorY = pdfZoneTop - lineHeightPt }
        page.drawText(text, { x: zoneX + line.indent, y: cursorY, size: fontSizePt, font, color: rgb(0, 0, 0) })
        cursorY -= lineHeightPt
      }
    }
  } catch {
    // ponytail: built-in PDF fonts are Latin only; embed Noto Sans Devanagari to support Hindi
    return NextResponse.json(
      { error: "The PDF supports English letters only. Please rewrite any Hindi text or special symbols." },
      { status: 422 },
    )
  }

  const pdfBytes = Buffer.from(await pdfDoc.save())

  return new NextResponse(pdfBytes, {
    headers: {
      "Content-Type":        "application/pdf",
      "Content-Disposition": `attachment; filename="prescription_${body.patientName.replace(/[^A-Za-z0-9]+/g, "_")}.pdf"`,
    },
  })
}
