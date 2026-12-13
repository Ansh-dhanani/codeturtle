import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth-utils'
import { AuthPage } from '@/components/auth-page'

export default async function LoginPage() {
  // Retry-aware lookup (auth-utils): a transient pooler failure must not
  // 500 the login page or masquerade as a signed-in session. If the lookup
  // still fails after retries, fail open to the login form.
  let session: Awaited<ReturnType<typeof getSession>> = null
  try {
    session = await getSession()
  } catch {
    session = null
  }
  if (session) redirect('/dashboard')
  return <AuthPage />
}
