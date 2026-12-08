// Groundwork sign-in with Supabase Auth: Microsoft (work account), password, or a code emailed to
// a company address. Only company addresses get in; the server checks this again on every request.
import { useEffect, useState } from 'react'
import { createClient } from '@supabase/supabase-js'

export const AUTH_EVENT = 'groundwork:auth-changed'
let client = null, domains = [], current = null, status = 'loading', problem = null, microsoft = false
const emit = () => window.dispatchEvent(new Event(AUTH_EVENT))
const allowed = (email) => domains.includes(String(email || '').toLowerCase().split('@')[1] || '')
const workOnly = () => `Use your work email (${domains.map((d) => `@${d}`).join(' or ')}).`

function apply(session) {
  if (session && !allowed(session.user?.email)) {
    problem = `${session.user?.email} isn’t a Sunbelt account. ${workOnly()}`
    client.auth.signOut()
    current = null
  } else current = session || null
  status = current ? 'in' : 'out'
  emit()
}

const ready = (async () => {
  try {
    const r = await fetch('/api/config')
    const cfg = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(cfg.error || (r.status === 404 ? 'Sign-in isn’t deployed on this site yet.' : `Sign-in error (${r.status}).`))
    domains = cfg.domains
    // show "Sign in with Microsoft" only once Microsoft (Azure) sign-in is turned on in Supabase
    microsoft = await fetch(`${cfg.url}/auth/v1/settings`, { headers: { apikey: cfg.anonKey } }).then((s) => s.json()).then((s) => !!s.external?.azure).catch(() => false)
    client = createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'groundwork-auth' } })
    client.auth.onAuthStateChange((_event, session) => apply(session))
    const { data } = await client.auth.getSession()
    apply(data.session)
  } catch (e) {
    problem = e.message; status = 'out'; emit()
  }
})()

const fail = (error) => { if (error) throw new Error(friendly(error.message)) }
function friendly(m) {
  if (/invalid login credentials/i.test(m)) return 'That email and password don’t match. If you usually use Microsoft or an emailed code, use that instead.'
  if (/token has expired|otp.*(invalid|expired)/i.test(m)) return 'That code is wrong or has expired. Send a new one.'
  if (/rate limit|too many/i.test(m)) return 'Too many tries. Wait a minute and try again.'
  return m
}
const checkEmail = (email) => { if (!allowed(email)) throw new Error(workOnly()) }

export async function signInMicrosoft() {
  await ready
  problem = null
  const { error } = await client.auth.signInWithOAuth({ provider: 'azure', options: { scopes: 'openid email profile', redirectTo: location.origin + location.pathname } })
  fail(error)
}
export async function signInPassword(email, password) {
  await ready
  checkEmail(email); problem = null
  const { error } = await client.auth.signInWithPassword({ email: email.trim(), password })
  fail(error)
}
export async function sendCode(email) {
  await ready
  checkEmail(email); problem = null
  const { error } = await client.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true } })
  fail(error)
}
export async function verifyCode(email, code) {
  await ready
  const { error } = await client.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' })
  fail(error)
}
export async function signOut() { await ready; await client.auth.signOut() }

/** A current access token for the team workspace (Supabase refreshes it automatically). */
export async function accessToken() {
  await ready
  const { data } = await client.auth.getSession()
  if (!data.session) throw new Error('Sign in to use the team workspace.')
  return data.session.access_token
}

export function getSession() {
  if (!current) return null
  const m = current.user?.user_metadata || {}
  return { user: { email: current.user.email, name: m.full_name || m.name || current.user.email.split('@')[0] } }
}

/** { status: 'loading' | 'in' | 'out', session, problem }, kept current. */
export function useAuth() {
  const read = () => ({ status, session: getSession(), problem })
  const [s, set] = useState(read)
  useEffect(() => {
    const on = () => set(read())
    window.addEventListener(AUTH_EVENT, on)
    on()
    return () => window.removeEventListener(AUTH_EVENT, on)
  }, [])
  return s
}
export const useSession = () => useAuth().session
export const domainHint = () => domains[0] || 'sunbeltutilities.com'
export const microsoftOn = () => microsoft
