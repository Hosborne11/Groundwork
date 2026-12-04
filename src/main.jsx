import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import Login from './components/Login.jsx'
import { useAuth } from './lib/auth'
import './styles.css'

// Groundwork opens only for signed-in Sunbelt users.
function Gate() {
  const { status, problem } = useAuth()
  if (status === 'loading') return <div className="login" aria-busy="true" />
  return status === 'in' ? <App /> : <Login problem={problem} />
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Gate />
  </StrictMode>,
)
