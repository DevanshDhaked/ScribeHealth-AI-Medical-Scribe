import { auth } from "@/lib/auth"

/** Signed-in session for API routes. A deactivated account counts as signed out. */
export async function activeSession() {
  const session = await auth()
  return session && session.user?.isActive !== false ? session : null
}
