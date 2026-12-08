import { useState } from 'react'
import { signInMicrosoft, signInPassword, sendCode, verifyCode, domainHint, microsoftOn } from '../lib/auth'

/** The sign-in screen shown before Groundwork opens: Microsoft, or a password, or an emailed code. */
export default function Login({ problem }) {
  const [mode, setMode] = useState('password') // 'password' | 'code'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const run = async (fn) => {
    setBusy(true); setError(null)
    try { await fn() } catch (e) { setError(e.message) }
    setBusy(false)
  }
  const submit = (e) => {
    e.preventDefault()
    if (mode === 'password') run(() => signInPassword(email, password))
    else if (!sent) run(async () => { await sendCode(email); setSent(true) })
    else run(() => verifyCode(email, code))
  }
  const pick = (m) => { setMode(m); setError(null); setSent(false); setCode('') }
  const canSubmit = mode === 'password' ? email && password : sent ? code.trim().length >= 6 : email

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <div className="login-kicker">Sunbelt Utilities</div>
        <h1 className="login-title">Groundwork</h1>

        {microsoftOn() && <>
          <button type="button" className="login-ms" onClick={() => run(signInMicrosoft)} disabled={busy}>Sign in with Microsoft</button>
          <div className="login-or">or</div>
        </>}

        <div className="login-seg" role="tablist" aria-label="Sign-in method">
          <button type="button" role="tab" aria-selected={mode === 'password'} className={mode === 'password' ? 'on' : ''} onClick={() => pick('password')}>Password</button>
          <button type="button" role="tab" aria-selected={mode === 'code'} className={mode === 'code' ? 'on' : ''} onClick={() => pick('code')}>Email me a code</button>
        </div>

        <label className="login-field"><span>Email</span>
          <input type="email" value={email} onChange={(e) => { setEmail(e.target.value); setSent(false) }} placeholder={`you@${domainHint()}`} autoComplete="email" required />
        </label>
        {mode === 'password' && (
          <label className="login-field"><span>Password</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </label>
        )}
        {mode === 'code' && sent && (
          <label className="login-field"><span>Code</span>
            <input type="text" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))} autoComplete="one-time-code" maxLength={10} autoFocus required />
            <small>We emailed a code to {email}. It can take a minute to arrive.</small>
          </label>
        )}

        {(error || problem) && <p className="login-error" role="alert">{error || problem}</p>}
        <button className="login-go" type="submit" disabled={busy || !canSubmit}>
          {busy ? 'One moment…' : mode === 'password' ? 'Sign in' : sent ? 'Sign in' : 'Email me a code'}
        </button>
        {mode === 'code' && sent && <button type="button" className="login-link" onClick={() => run(() => sendCode(email))} disabled={busy}>Send a new code</button>}
      </form>
    </div>
  )
}
