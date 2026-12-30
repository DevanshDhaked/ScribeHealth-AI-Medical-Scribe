import type { Allergy, ChronicCondition, EmergencyContact, InsuranceDetails } from "@/lib/mock-store"

/**
 * Builder pattern: the web copy of backend/java/.../PatientProfileBuilder.java, with the same rules.
 * Based on the unmerged `p3t1` branch. The API routes use it so bad data never reaches the database.
 */
export class PatientProfileError extends Error {}

const digits = (s: string) => s.replace(/\D/g, "").length
const fail = (message: string): never => { throw new PatientProfileError(message) }

export class PatientProfileBuilder {
  private row: Record<string, unknown> = {}

  withIdentity(name: unknown, age: unknown, gender: unknown): this {
    const n = String(name ?? "").trim(), g = String(gender ?? "").trim()
    if (!n) fail("Patient name is required.")
    if (n.length > 100) fail("Patient name must be 100 characters or fewer.")
    // 0 is valid: newborns are patients too
    if (typeof age !== "number" || !Number.isInteger(age) || age < 0 || age > 150) fail("Age must be between 0 and 150.")
    if (!g) fail("Gender is required.")
    Object.assign(this.row, { name: n, age, gender: g })
    return this
  }

  withContact(email?: string | null, phone?: string | null): this {
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("Email address is not valid.")
    if (phone && digits(phone) < 7) fail("Phone number must contain at least 7 digits.")
    if (email !== undefined) this.row.email = email || null
    if (phone !== undefined) this.row.phone = phone || null
    return this
  }

  withChronicConditions(list?: ChronicCondition[] | null): this {
    if (list === undefined) return this
    for (const c of list ?? []) {
      if (!c.name?.trim()) fail("Chronic condition name cannot be empty.")
      if (c.icdCode && !/^[A-Z][0-9]{2}(\.[0-9]+)?$/.test(c.icdCode)) fail(`"${c.icdCode}" is not a valid ICD code (example: E11.9).`)
    }
    this.row.chronic_conditions = list?.length ? list : null
    return this
  }

  withAllergies(list?: Allergy[] | null): this {
    if (list === undefined) return this
    for (const a of list ?? []) {
      if (!a.substance?.trim()) fail("Allergy substance cannot be empty.")
      if (!["mild", "moderate", "severe"].includes(a.severity)) fail("Allergy severity must be mild, moderate, or severe.")
    }
    this.row.allergies = list?.length ? list : null
    return this
  }

  withEmergencyContact(c?: EmergencyContact | null): this {
    if (c === undefined) return this
    if (c) {
      if (!c.name?.trim()) fail("Emergency contact name is required.")
      if (!c.phone?.trim()) fail("Emergency contact phone is required.")
      if (digits(c.phone) < 7) fail("Emergency contact phone must contain at least 7 digits.")
    }
    this.row.emergency_contact = c
    return this
  }

  withInsurance(i?: InsuranceDetails | null): this {
    if (i === undefined) return this
    if (i) {
      if (!i.provider?.trim()) fail("Insurance provider is required.")
      if (!i.policyNumber?.trim()) fail("Insurance policy number is required.")
    }
    this.row.insurance_details = i
    return this
  }

  /** Only the columns that were supplied, ready for insert or update. */
  build(): Record<string, unknown> { return this.row }
}
