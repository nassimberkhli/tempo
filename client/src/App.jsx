import { useCallback, useEffect, useState } from 'react'
import { api } from './api.js'

const today = () => new Date().toISOString().slice(0, 10)
const eur = (n) =>
  n === null || n === undefined ? '—' : n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })
const PHASES = { base: 'Avant le test (base)', test: 'Pendant le test' }

export default function App() {
  const [user, setUser] = useState(undefined) // undefined = chargement
  useEffect(() => {
    api.me().then(setUser).catch(() => setUser(null))
  }, [])

  if (user === undefined) return <p className="center muted">Chargement…</p>
  if (user === null) return <AuthScreen onAuth={setUser} />
  return <Shell user={user} onLogout={() => api.logout().then(() => setUser(null))} />
}

/* ---------- Connexion / création de compte ---------- */
function AuthScreen({ onAuth }) {
  const [mode, setMode] = useState('login')
  const [form, setForm] = useState({ email: '', password: '', storeName: '', inviteCode: '' })
  const [inviteRequired, setInviteRequired] = useState(false)
  useEffect(() => {
    api.config().then((c) => setInviteRequired(c.inviteRequired)).catch(() => {})
  }, [])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      onAuth(await (mode === 'login' ? api.login(form) : api.register(form)))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth">
      <h1>Suivi du test colis</h1>
      <p className="muted">Notez les achats des clients venus chercher un colis et gardez les preuves.</p>
      <form onSubmit={submit} className="card stack">
        {mode === 'register' && (
          <label>
            Nom du magasin
            <input value={form.storeName} onChange={set('storeName')} required />
          </label>
        )}
        {mode === 'register' && inviteRequired && (
          <label>
            Code d'invitation
            <input value={form.inviteCode} onChange={set('inviteCode')} required autoComplete="off" />
          </label>
        )}
        <label>
          Email
          <input type="email" value={form.email} onChange={set('email')} required autoComplete="email" />
        </label>
        <label>
          Mot de passe
          <input
            type="password"
            value={form.password}
            onChange={set('password')}
            required
            minLength={8}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button disabled={busy}>{mode === 'login' ? 'Se connecter' : 'Créer mon compte'}</button>
        <button type="button" className="link" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? 'Pas de compte ? En créer un' : 'Déjà un compte ? Se connecter'}
        </button>
      </form>
    </main>
  )
}

/* ---------- Coque de l'application ---------- */
const TABS = [
  ['summary', 'Synthèse'],
  ['sales', 'Achats'],
  ['counts', 'Colis du jour'],
  ['files', 'Pièces jointes'],
]

function Shell({ user, onLogout }) {
  const [tab, setTab] = useState('summary')
  const tabs = user.isAdmin ? [...TABS, ['admin', 'Admin']] : TABS
  return (
    <div className="shell">
      <header>
        <strong>{user.storeName}</strong>
        <button className="link" onClick={onLogout}>
          Déconnexion
        </button>
      </header>
      <nav>
        {tabs.map(([id, label]) => (
          <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </nav>
      <main>
        {tab === 'summary' && <Summary />}
        {tab === 'sales' && <Sales />}
        {tab === 'counts' && <Counts />}
        {tab === 'files' && <Files />}
        {tab === 'admin' && user.isAdmin && <Admin />}
      </main>
    </div>
  )
}

function useList(loader) {
  const [items, setItems] = useState([])
  const [error, setError] = useState('')
  const reload = useCallback(
    () =>
      loader()
        .then((d) => {
          setItems(d)
          setError('')
        })
        .catch((e) => setError(e.message)),
    [loader],
  )
  useEffect(() => {
    reload()
  }, [reload])
  return [items, reload, error]
}

/* ---------- Achats (prix + promotion) ---------- */
function Sales() {
  const [sales, reload, loadError] = useList(api.sales)
  const empty = { date: today(), phase: 'test', product: '', qty: 1, unitPrice: '', promoPrice: '', promoLabel: '', offerShown: false }
  const [f, setF] = useState(empty)
  const [error, setError] = useState('')
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })

  async function submit(e) {
    e.preventDefault()
    setError('')
    try {
      await api.addSale({
        date: f.date,
        phase: f.phase,
        product: f.product,
        qty: Number(f.qty),
        unitPrice: Number(String(f.unitPrice).replace(',', '.')),
        promoPrice: f.promoPrice === '' ? null : Number(String(f.promoPrice).replace(',', '.')),
        promoLabel: f.promoLabel,
        offerShown: f.offerShown || f.promoPrice !== '',
      })
      setF({ ...empty, date: f.date, phase: f.phase })
      reload()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <>
      <form onSubmit={submit} className="card grid">
        <h2>Ajouter un achat d'un client « colis »</h2>
        <label>
          Date
          <input type="date" value={f.date} onChange={set('date')} required />
        </label>
        <label>
          Période
          <select value={f.phase} onChange={set('phase')}>
            {Object.entries(PHASES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="wide">
          Produit
          <input value={f.product} onChange={set('product')} required placeholder="Canette 33 cl" />
        </label>
        <label>
          Quantité
          <input type="number" min="1" step="1" value={f.qty} onChange={set('qty')} required />
        </label>
        <label>
          Prix normal (€)
          <input inputMode="decimal" value={f.unitPrice} onChange={set('unitPrice')} required placeholder="1,90" />
        </label>
        <label>
          Prix promo (€) — vide si aucune
          <input inputMode="decimal" value={f.promoPrice} onChange={set('promoPrice')} placeholder="1,50" />
        </label>
        <label>
          Nom de la promo
          <input value={f.promoLabel} onChange={set('promoLabel')} placeholder="Offre du jour" />
        </label>
        <label className="check wide">
          <input type="checkbox" checked={f.offerShown} onChange={set('offerShown')} />
          Le client a montré l'offre sur son téléphone
        </label>
        {error && <p className="error wide">{error}</p>}
        <button className="wide">Enregistrer</button>
      </form>

      {loadError && <p className="error">{loadError}</p>}
      <div className="card">
        <h2>Achats enregistrés ({sales.length})</h2>
        {sales.length === 0 ? (
          <p className="muted">Rien pour l'instant.</p>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Date</th><th>Période</th><th>Produit</th><th>Qté</th><th>Prix</th><th>Promo</th><th />
                </tr>
              </thead>
              <tbody>
                {sales.map((s) => (
                  <tr key={s.id}>
                    <td>{s.date}</td>
                    <td>{s.phase === 'base' ? 'Base' : 'Test'}</td>
                    <td>{s.product}</td>
                    <td>{s.qty}</td>
                    <td>{eur(s.unitPrice)}</td>
                    <td>{s.promoPrice !== null ? `${eur(s.promoPrice)}${s.promoLabel ? ` · ${s.promoLabel}` : ''}` : '—'}</td>
                    <td>
                      <button className="link danger" onClick={() => confirm('Supprimer cet achat ?') && api.deleteSale(s.id).then(reload)}>
                        Suppr.
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p><a href="/api/export.csv">Télécharger tout en CSV</a></p>
      </div>
    </>
  )
}

/* ---------- Colis retirés par jour ---------- */
function Counts() {
  const [counts, reload, loadError] = useList(api.counts)
  const [f, setF] = useState({ date: today(), phase: 'test', parcels: '' })
  const [error, setError] = useState('')

  async function submit(e) {
    e.preventDefault()
    setError('')
    try {
      await api.saveCount({ date: f.date, phase: f.phase, parcels: Number(f.parcels) })
      setF({ ...f, parcels: '' })
      reload()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <>
      <form onSubmit={submit} className="card grid">
        <h2>Colis retirés ce jour-là</h2>
        <label>
          Date
          <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required />
        </label>
        <label>
          Période
          <select value={f.phase} onChange={(e) => setF({ ...f, phase: e.target.value })}>
            {Object.entries(PHASES).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </label>
        <label className="wide">
          Nombre de colis retirés
          <input type="number" min="0" step="1" value={f.parcels} onChange={(e) => setF({ ...f, parcels: e.target.value })} required />
        </label>
        {error && <p className="error wide">{error}</p>}
        <button className="wide">Enregistrer (remplace la valeur de ce jour)</button>
      </form>
      {loadError && <p className="error">{loadError}</p>}
      <div className="card">
        <h2>Historique</h2>
        {counts.length === 0 ? (
          <p className="muted">Rien pour l'instant.</p>
        ) : (
          <table>
            <thead><tr><th>Date</th><th>Période</th><th>Colis</th><th /></tr></thead>
            <tbody>
              {counts.map((c) => (
                <tr key={c.id}>
                  <td>{c.date}</td>
                  <td>{c.phase === 'base' ? 'Base' : 'Test'}</td>
                  <td>{c.parcels}</td>
                  <td><button className="link danger" onClick={() => api.deleteCount(c.id).then(reload)}>Suppr.</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  )
}

/* ---------- Pièces jointes (export de caisse, feuilles, photos) ---------- */
function Files() {
  const [files, reload, loadError] = useList(api.attachments)
  const [label, setLabel] = useState('')
  const [periodStart, setStart] = useState('')
  const [periodEnd, setEnd] = useState('')
  const [file, setFile] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    if (!file) return setError('Choisissez un fichier')
    if (file.size > 4 * 1024 * 1024)
      return setError('Fichier trop gros (4 Mo maximum). Réduisez la qualité de la photo ou exportez en CSV.')
    setBusy(true)
    setError('')
    try {
      const form = new FormData()
      form.append('label', label)
      form.append('periodStart', periodStart)
      form.append('periodEnd', periodEnd)
      form.append('file', file)
      await api.upload(form)
      setLabel(''); setStart(''); setEnd(''); setFile(null)
      e.target.reset()
      reload()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <form onSubmit={submit} className="card grid">
        <h2>Joindre un fichier</h2>
        <p className="muted wide">
          Export des ventes de la caisse (Excel, CSV ou PDF), photo du ticket Z, feuille de comptage signée. 4 Mo max.
          Ne modifiez pas le fichier d'origine.
        </p>
        <label className="wide">
          Description
          <input value={label} onChange={(e) => setLabel(e.target.value)} required placeholder="Export caisse, semaine du 15 au 21" />
        </label>
        <label>
          Période : début
          <input type="date" value={periodStart} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label>
          Période : fin
          <input type="date" value={periodEnd} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <label className="wide">
          Fichier
          <input type="file" accept=".csv,.xlsx,.xls,.pdf,.png,.jpg,.jpeg,.txt" onChange={(e) => setFile(e.target.files[0] || null)} required />
        </label>
        {error && <p className="error wide">{error}</p>}
        <button className="wide" disabled={busy}>{busy ? 'Envoi…' : 'Envoyer'}</button>
      </form>

      {loadError && <p className="error">{loadError}</p>}
      <div className="card">
        <h2>Fichiers joints ({files.length})</h2>
        {files.length === 0 ? (
          <p className="muted">Aucun fichier.</p>
        ) : (
          <ul className="files">
            {files.map((a) => (
              <li key={a.id}>
                <div>
                  <strong>{a.label}</strong>
                  <div className="muted small">
                    {a.name} · {(a.size / 1024).toFixed(0)} Ko · ajouté le {a.createdAt.slice(0, 10)}
                    {a.periodStart && ` · ${a.periodStart} → ${a.periodEnd || '…'}`}
                  </div>
                  <div className="muted small mono" title="Empreinte SHA-256 : change si le fichier est modifié">
                    SHA-256 {a.sha256.slice(0, 16)}…
                  </div>
                </div>
                <div className="row">
                  <a href={`/api/attachments/${a.id}/download`}>Télécharger</a>
                  <button className="link danger" onClick={() => confirm('Supprimer ce fichier ?') && api.deleteAttachment(a.id).then(reload)}>
                    Suppr.
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}

/* ---------- Synthèse base vs test ---------- */
function SummaryTable({ s }) {
  const rows = [
    ['Jours renseignés', (p) => p.days],
    ['Colis retirés', (p) => p.parcels],
    ['Achats enregistrés', (p) => p.purchases],
    ['Achats pour 100 colis', (p) => p.purchasesPer100Parcels ?? '—'],
    ['Ventes (€)', (p) => eur(p.revenue)],
    ['Ventes par colis (€)', (p) => eur(p.revenuePerParcel)],
    ['Achats avec promo', (p) => p.promoPurchases],
    ['Offre montrée sur téléphone', (p) => p.offerShown],
    ['Remises accordées (€)', (p) => eur(p.discountGiven)],
  ]
  const a = s.base.purchasesPer100Parcels
  const b = s.test.purchasesPer100Parcels
  return (
    <>
      <table>
        <thead><tr><th /><th>Base</th><th>Test</th></tr></thead>
        <tbody>
          {rows.map(([label, fn]) => (
            <tr key={label}><td>{label}</td><td>{fn(s.base)}</td><td>{fn(s.test)}</td></tr>
          ))}
        </tbody>
      </table>
      {a !== null && b !== null && (
        <p className="callout">
          Achats pour 100 colis : <strong>{a}</strong> → <strong>{b}</strong> (
          {b - a >= 0 ? '+' : ''}{(b - a).toFixed(1)} points).
        </p>
      )}
    </>
  )
}

function Summary() {
  const [s, setS] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api.summary().then(setS).catch((e) => setError(e.message))
  }, [])
  if (error) return <p className="error">{error}</p>
  if (!s) return <p className="muted">Chargement…</p>

  return (
    <div className="card">
      <h2>Avant le test / pendant le test</h2>
      <SummaryTable s={s} />
      <p className="muted small">
        Pour que la comparaison compte, renseignez au moins une semaine « base » avant de lancer l'offre, et notez les
        événements qui peuvent fausser les ventes (fête, autre promo, météo).
      </p>
    </div>
  )
}

/* ---------- Admin : tous les magasins, en lecture seule ---------- */
function Admin() {
  const [data, setData] = useState(null)
  const [storeId, setStoreId] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api.adminOverview().then(setData).catch((e) => setError(e.message))
  }, [])
  if (error) return <p className="error">{error}</p>
  if (!data) return <p className="muted">Chargement…</p>
  if (storeId) return <AdminStore id={storeId} onBack={() => setStoreId(null)} />

  const pct = (p) => (p.purchasesPer100Parcels === null ? '—' : p.purchasesPer100Parcels)
  return (
    <>
      <div className="card">
        <h2>Tous les magasins réunis</h2>
        <SummaryTable s={data.total} />
        <p><a href="/api/admin/export.csv">Télécharger tous les achats en CSV</a></p>
      </div>
      <div className="card">
        <h2>Magasins ({data.stores.length})</h2>
        {data.stores.length === 0 ? (
          <p className="muted">Aucun compte.</p>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Magasin</th><th>Inscrit le</th><th>Colis (test)</th>
                  <th>Achats/100 colis<br />base → test</th><th>Fichiers</th><th />
                </tr>
              </thead>
              <tbody>
                {data.stores.map((st) => (
                  <tr key={st.id}>
                    <td>
                      <strong>{st.storeName}</strong>
                      {st.isAdmin && <span className="muted small"> (admin)</span>}
                      <div className="muted small">{st.email}</div>
                    </td>
                    <td>{String(st.createdAt).slice(0, 10)}</td>
                    <td>{st.summary.test.parcels}</td>
                    <td>{pct(st.summary.base)} → {pct(st.summary.test)}</td>
                    <td>{st.attachments}</td>
                    <td><button className="link" onClick={() => setStoreId(st.id)}>Voir</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}

function AdminStore({ id, onBack }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api.adminStore(id).then(setD).catch((e) => setError(e.message))
  }, [id])
  if (error) return <p className="error">{error}</p>
  if (!d) return <p className="muted">Chargement…</p>

  return (
    <>
      <button className="link" onClick={onBack}>← Tous les magasins</button>
      <div className="card">
        <h2>{d.store.storeName}</h2>
        <p className="muted small">{d.store.email} · inscrit le {String(d.store.createdAt).slice(0, 10)}</p>
        <SummaryTable s={d.summary} />
      </div>

      <div className="card">
        <h2>Achats ({d.sales.length})</h2>
        {d.sales.length === 0 ? <p className="muted">Aucun.</p> : (
          <div className="scroll">
            <table>
              <thead><tr><th>Date</th><th>Période</th><th>Produit</th><th>Qté</th><th>Prix</th><th>Promo</th></tr></thead>
              <tbody>
                {d.sales.map((x) => (
                  <tr key={x.id}>
                    <td>{x.date}</td>
                    <td>{x.phase === 'base' ? 'Base' : 'Test'}</td>
                    <td>{x.product}</td>
                    <td>{x.qty}</td>
                    <td>{eur(x.unitPrice)}</td>
                    <td>{x.promoPrice !== null ? `${eur(x.promoPrice)}${x.promoLabel ? ` · ${x.promoLabel}` : ''}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Colis par jour ({d.counts.length})</h2>
        {d.counts.length === 0 ? <p className="muted">Aucun.</p> : (
          <table>
            <thead><tr><th>Date</th><th>Période</th><th>Colis</th></tr></thead>
            <tbody>
              {d.counts.map((c) => (
                <tr key={c.id}><td>{c.date}</td><td>{c.phase === 'base' ? 'Base' : 'Test'}</td><td>{c.parcels}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <h2>Pièces jointes ({d.attachments.length})</h2>
        {d.attachments.length === 0 ? <p className="muted">Aucune.</p> : (
          <ul className="files">
            {d.attachments.map((a) => (
              <li key={a.id}>
                <div>
                  <strong>{a.label}</strong>
                  <div className="muted small">
                    {a.name} · {(a.size / 1024).toFixed(0)} Ko · ajouté le {String(a.createdAt).slice(0, 10)}
                    {a.periodStart && ` · ${a.periodStart} → ${a.periodEnd || '…'}`}
                  </div>
                  <div className="muted small mono">SHA-256 {a.sha256}</div>
                </div>
                <a href={`/api/admin/attachments/${a.id}/download`}>Télécharger</a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}
