import { useEffect, useState } from 'react'
import { supabase, supabaseConfigured } from './lib/supabase'
import './App.css'

const sections = ['Tableau de bord', 'Calendrier', 'Cours', 'Classeur', 'Quiz', 'Classes', 'Temps de travail']

function App() {
  const [session, setSession] = useState(null)
  const [activeSection, setActiveSection] = useState(sections[0])
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!supabaseConfigured) return undefined

    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_, nextSession) => setSession(nextSession))
    return () => data.subscription.unsubscribe()
  }, [])

  async function signOut() {
    if (!supabaseConfigured) return
    const { error } = await supabase.auth.signOut()
    if (error) setMessage(error.message)
  }

  async function submitAuth(event) {
    event.preventDefault()
    if (!supabaseConfigured) return

    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) setMessage(error.message)
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span>B</span> Blocus</div>
        <nav aria-label="Navigation principale">
          {sections.map((section) => (
            <button
              className={activeSection === section ? 'nav-item active' : 'nav-item'}
              key={section}
              onClick={() => setActiveSection(section)}
              type="button"
            >
              {section}
            </button>
          ))}
        </nav>
      </aside>

      <main>
        <header className="topbar">
          <div>
            <p className="eyebrow">Session d'examens</p>
            <h1>{activeSection}</h1>
          </div>
          {session && <button type="button" onClick={signOut}>Déconnexion</button>}
        </header>

        <section className="content">
          {!supabaseConfigured && (
            <article className="panel warning">
              <h2>Configuration requise</h2>
              <p>Renseigne <code>VITE_SUPABASE_URL</code> et <code>VITE_SUPABASE_ANON_KEY</code>, puis redémarre l'application.</p>
            </article>
          )}

          {supabaseConfigured && !session && (
            <article className="panel auth-panel">
              <h2>Connexion</h2>
              <form onSubmit={submitAuth}>
                <label>E-mail<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
                <label>Mot de passe<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
                <button type="submit">Se connecter</button>
              </form>
              {message && <p role="alert">{message}</p>}
            </article>
          )}

          {(!supabaseConfigured || session) && (
            <article className="panel">
              <p className="eyebrow">Nouvelle application</p>
              <h2>{activeSection}</h2>
              <p>Socle React/PWA prêt. Les écrans métier seront migrés ici, module par module, sans interrompre le MVP actuel.</p>
              <div className="status-grid">
                <div><strong>React</strong><span>Interface moderne</span></div>
                <div><strong>Supabase</strong><span>Authentification et données</span></div>
                <div><strong>PWA</strong><span>Installation et hors ligne</span></div>
              </div>
            </article>
          )}
        </section>
      </main>
    </div>
  )
}

export default App
