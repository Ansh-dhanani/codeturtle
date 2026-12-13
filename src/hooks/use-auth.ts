'use client'
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { authClient } from '@/lib/auth-client'
import { useAuthStore } from '@/stores/auth-store'
import { toast } from 'sonner'
export function useAuth() {
  const session = authClient.useSession()
  const { setUser, clearUser } = useAuthStore()
  
  useEffect(() => {
    if (session.data) {
      setUser(session.data.user)
    } else if (session.data === null) {
      clearUser()
    }
  }, [session.data, setUser, clearUser])

  const signOut = async () => {
    // The dev pooler (and tunnel hiccups) can make the sign-out POST fail
    // transiently; retry a few times before giving up on the server call.
    let signedOut = false
    for (let attempt = 0; attempt < 3 && !signedOut; attempt += 1) {
      try {
        await authClient.signOut()
        signedOut = true
      } catch (error) {
        console.error('Sign out attempt failed:', error)
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)))
      }
    }
    clearUser()
    if (!signedOut) {
      toast.error('Could not reach the server to sign out — clearing this device anyway. Sign in again if you remain signed in.')
    }
    // Hard navigation (not router.push): guarantees a fresh server render
    // of /login with the cleared cookies — no stale router/session cache
    // can bounce the user back to /dashboard.
    window.location.href = '/login'
  }

  return {
    session: session.data,
    isLoading: session.isPending,
    isAuthenticated: !!session.data,
    signOut,
  }
}
export function useRequireAuth() {
  const { session, isLoading, signOut } = useAuth()
  const router = useRouter()

  useEffect(() => {
    if (!isLoading && !session) {
      router.push('/login')
    }
    }, [isLoading, session, router]) 

  return { session, isLoading, signOut }
}
export function useRedirectIfAuthenticated(redirectTo: string = '/dashboard') {
  const { session, isLoading } = useAuth()
  const router = useRouter()

  useEffect(() => {
    if (!isLoading && session) {
      router.replace(redirectTo)
    }
  }, [isLoading, session, router, redirectTo])
  
  return { isLoading }
}
