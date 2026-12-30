import type { Allergy } from "@/lib/mock-store"

/**
 * Warns when a prescribed medicine names, or belongs to the family of, a recorded allergy.
 * ponytail: small name list, not a drug database. A clear result does NOT mean "safe".
 * Swap in a real drug-interaction service before any clinical use.
 */
const FAMILIES: Record<string, string[]> = {
  penicillin:    ["amoxicillin", "amoxycillin", "ampicillin", "augmentin", "cloxacillin", "piperacillin", "penicillin"],
  sulfa:         ["sulfamethoxazole", "cotrimoxazole", "co-trimoxazole", "bactrim", "septran", "sulfadiazine"],
  nsaid:         ["ibuprofen", "diclofenac", "naproxen", "aspirin", "aceclofenac", "ketorolac", "combiflam"],
  cephalosporin: ["cefixime", "cephalexin", "cefuroxime", "ceftriaxone", "cefpodoxime"],
}
const ALIASES: Record<string, string> = { sulpha: "sulfa", sulfonamide: "sulfa", sulphonamide: "sulfa", nsaids: "nsaid" }

export function allergyConflicts(
  medicines: Array<{ name: string }>,
  allergies: Allergy[] = [],
): Array<{ medicine: string; allergy: Allergy }> {
  const out: Array<{ medicine: string; allergy: Allergy }> = []
  for (const { name } of medicines) {
    const med = name.toLowerCase()
    if (!med.trim()) continue
    for (const allergy of allergies) {
      const words = allergy.substance.toLowerCase().split(/[^a-z-]+/).filter(w => w.length > 3)
      const hit = words.some(w => {
        const key = ALIASES[w] ?? w
        const family = FAMILIES[key] ?? FAMILIES[key.replace(/s$/, "")]
          // allergic to one member of a family: warn about the rest too
          ?? Object.values(FAMILIES).find(f => f.includes(key))
        return med.includes(w) || !!family?.some(m => med.includes(m))
      })
      if (hit) out.push({ medicine: name, allergy })
    }
  }
  return out
}
