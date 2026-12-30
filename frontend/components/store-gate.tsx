"use client"

import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useScribeStore } from "@/lib/mock-store"

/** Shown while data loads, when loading failed, or when the page points at something that is gone. */
export function StoreGate({ what }: { what: string }) {
  const { loaded, loadError, userEmail, setUserEmail } = useScribeStore()
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-24 text-center">
      {!loaded ? <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading" /> : (
        <>
          <p className="text-sm font-medium">{loadError ? "Could not load your data" : `${what} not found`}</p>
          <p className="text-sm text-muted-foreground">
            {loadError ?? "It may have been deleted, or it belongs to another doctor."}
          </p>
          {loadError && userEmail && <Button variant="outline" size="sm" onClick={() => setUserEmail(userEmail)}>Try again</Button>}
        </>
      )}
    </div>
  )
}
