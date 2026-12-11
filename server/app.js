import express from 'express'
import cookieParser from 'cookie-parser'
import multer from 'multer'
import crypto from 'node:crypto'
import path from 'node:path'
import { query } from './db.js'

const PROD = process.env.NODE_ENV === 'production'
const INVITE_CODE = process.env.INVITE_CODE || ''
// Emails des administrateurs (séparés par des virgules). Ils voient les données de tous les magasins.
const ADMIN_EMAILS = new Set(
  (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
)
const isAdminEmail = (email) => ADMIN_EMAILS.has(String(email).toLowerCase())
// Vercel refuse les requêtes de plus de 4,5 Mo : on s'arrête à 4 Mo.
const MAX_FILE = 4 * 1024 * 1024

// Diagnostic : indique si la base répond (sans rien révéler de secret).
export const healthHandler = async (_req, res) => {
  const configured = Boolean(process.env.DATABASE_URL || process.env.POSTGRES_URL)
  try {
    await query('SELECT 1')
    res.json({ ok: true, database: configured })
  } catch (e) {
    res.status(500).json({ ok: false, database: configured, error: String(e.code || e.message).slice(0, 120) })
  }
}

// ---------- Utilitaires ----------
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const isDate = (s) => typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(Date.parse(s))
const isPhase = (p) => p === 'base' || p === 'test'
const bad = (res, msg) => res.status(400).json({ error: msg })
const idParam = (req) => {
  const n = Number(req.params.id)
  return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : null
}
// Express 4 n'attrape pas les erreurs des fonctions async : on les relaie.
const ah = (fn) => (req, res, next) => fn(req, res, next).catch(next)

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') }
}
function verifyPassword(password, salt, hash) {
  const a = Buffer.from(crypto.scryptSync(password, salt, 64).toString('hex'))
  const b = Buffer.from(hash)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}
function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest()
  const y = crypto.createHash('sha256').update(String(b)).digest()
  return crypto.timingSafeEqual(x, y)
}

// Adresse du visiteur : l'en-tête posé par Vercel ne peut pas être falsifié par le client.
const clientIp = (req) =>
  req.headers['x-vercel-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress || 'unknown'

const SESSION_DAYS = 14
async function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex')
  await query(
    `INSERT INTO sessions (token, user_id, expires_at) VALUES ($1,$2, now() + make_interval(days => $3))`,
    [token, userId, SESSION_DAYS],
  )
  res.cookie('sid', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: PROD,
    maxAge: SESSION_DAYS * 24 * 3600 * 1000,
  })
}

function adminOnly(req, res, next) {
  if (!req.user?.isAdmin) return res.status(403).json({ error: 'Réservé aux administrateurs' })
  next()
}

async function auth(req, res, next) {
  try {
    const token = req.cookies.sid
    if (!token) return res.status(401).json({ error: 'Non connecté' })
    const { rows } = await query(
      `SELECT u.id, u.email, u.store_name FROM sessions s
       JOIN users u ON u.id = s.user_id WHERE s.token = $1 AND s.expires_at > now()`,
      [token],
    )
    if (!rows[0]) return res.status(401).json({ error: 'Session expirée' })
    req.user = {
      id: rows[0].id,
      email: rows[0].email,
      storeName: rows[0].store_name,
      isAdmin: isAdminEmail(rows[0].email),
    }
    next()
  } catch (e) {
    next(e)
  }
}

// ---------- App ----------
const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '100kb' }))
app.use(cookieParser())
app.get("/api/health", healthHandler)

app.get('/api/config', (_req, res) => res.json({ inviteRequired: Boolean(INVITE_CODE) }))

// --- Comptes ---
app.post(
  '/api/register',
  ah(async (req, res) => {
    const { email, password, storeName, inviteCode } = req.body || {}
    if (INVITE_CODE && !safeEqual(inviteCode ?? '', INVITE_CODE)) {
      return res.status(403).json({ error: "Code d'invitation incorrect" })
    }
    if (typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email)) return bad(res, 'Email invalide')
    if (typeof password !== 'string' || password.length < 8)
      return bad(res, 'Mot de passe : 8 caractères minimum')
    if (typeof storeName !== 'string' || !storeName.trim()) return bad(res, 'Nom du magasin requis')

    const { salt, hash } = hashPassword(password)
    const mail = email.trim().toLowerCase()
    const name = storeName.trim().slice(0, 100)
    try {
      const { rows } = await query(
        'INSERT INTO users (email, store_name, salt, hash) VALUES ($1,$2,$3,$4) RETURNING id',
        [mail, name, salt, hash],
      )
      await startSession(res, rows[0].id)
      res.json({ email: mail, storeName: name, isAdmin: isAdminEmail(mail) })
    } catch (e) {
      if (e.code === '23505') return bad(res, 'Cet email a déjà un compte')
      throw e
    }
  }),
)

app.post(
  '/api/login',
  ah(async (req, res) => {
    const ip = clientIp(req)
    const { rows: fails } = await query(
      `SELECT count(*)::int AS n FROM login_failures WHERE ip = $1 AND at > now() - interval '15 minutes'`,
      [ip],
    )
    if (fails[0].n >= 10) {
      return res.status(429).json({ error: 'Trop de tentatives, réessayez dans 15 minutes' })
    }
    const { email, password } = req.body || {}
    const { rows } =
      typeof email === 'string'
        ? await query('SELECT * FROM users WHERE email = $1', [email.trim().toLowerCase()])
        : { rows: [] }
    const u = rows[0]
    if (!u || typeof password !== 'string' || !verifyPassword(password, u.salt, u.hash)) {
      await query('INSERT INTO login_failures (ip) VALUES ($1)', [ip])
      await query(`DELETE FROM login_failures WHERE at < now() - interval '1 day'`)
      return res.status(401).json({ error: 'Email ou mot de passe incorrect' })
    }
    await query('DELETE FROM sessions WHERE expires_at < now()')
    await startSession(res, u.id)
    res.json({ email: u.email, storeName: u.store_name, isAdmin: isAdminEmail(u.email) })
  }),
)

app.post(
  '/api/logout',
  ah(async (req, res) => {
    if (req.cookies.sid) await query('DELETE FROM sessions WHERE token = $1', [req.cookies.sid])
    res.clearCookie('sid')
    res.json({ ok: true })
  }),
)

app.get('/api/me', auth, (req, res) => res.json(req.user))

// --- Colis retirés par jour ---
app.get(
  '/api/counts',
  auth,
  ah(async (req, res) => {
    const { rows } = await query(
      'SELECT id, date, phase, parcels FROM daily_counts WHERE user_id = $1 ORDER BY date DESC',
      [req.user.id],
    )
    res.json(rows)
  }),
)

app.put(
  '/api/counts',
  auth,
  ah(async (req, res) => {
    const { date, phase, parcels } = req.body || {}
    if (!isDate(date)) return bad(res, 'Date invalide')
    if (!isPhase(phase)) return bad(res, 'Phase invalide')
    if (!Number.isInteger(parcels) || parcels < 0 || parcels > 1_000_000)
      return bad(res, 'Nombre de colis invalide')
    await query(
      `INSERT INTO daily_counts (user_id, date, phase, parcels) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, date) DO UPDATE SET phase = EXCLUDED.phase, parcels = EXCLUDED.parcels`,
      [req.user.id, date, phase, parcels],
    )
    res.json({ ok: true })
  }),
)

app.delete(
  '/api/counts/:id',
  auth,
  ah(async (req, res) => {
    const id = idParam(req)
    if (id) await query('DELETE FROM daily_counts WHERE id = $1 AND user_id = $2', [id, req.user.id])
    res.json({ ok: true })
  }),
)

// --- Achats liés à un colis ---
app.get(
  '/api/sales',
  auth,
  ah(async (req, res) => {
    const { rows } = await query(
      `SELECT id, date, phase, product, qty, unit_price AS "unitPrice", promo_price AS "promoPrice",
              promo_label AS "promoLabel", offer_shown AS "offerShown"
       FROM sales WHERE user_id = $1 ORDER BY date DESC, id DESC`,
      [req.user.id],
    )
    res.json(rows)
  }),
)

app.post(
  '/api/sales',
  auth,
  ah(async (req, res) => {
    const { date, phase, product, qty, unitPrice, promoPrice, promoLabel, offerShown } = req.body || {}
    if (!isDate(date)) return bad(res, 'Date invalide')
    if (!isPhase(phase)) return bad(res, 'Phase invalide')
    if (typeof product !== 'string' || !product.trim()) return bad(res, 'Produit requis')
    if (!Number.isInteger(qty) || qty < 1 || qty > 100_000) return bad(res, 'Quantité invalide')
    if (typeof unitPrice !== 'number' || !Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 1e6)
      return bad(res, 'Prix invalide')
    const promo = promoPrice === null || promoPrice === undefined ? null : promoPrice
    if (promo !== null && (typeof promo !== 'number' || !Number.isFinite(promo) || promo < 0 || promo > 1e6))
      return bad(res, 'Prix promo invalide')
    const { rows } = await query(
      `INSERT INTO sales (user_id, date, phase, product, qty, unit_price, promo_price, promo_label, offer_shown)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [
        req.user.id,
        date,
        phase,
        product.trim().slice(0, 120),
        qty,
        unitPrice,
        promo,
        typeof promoLabel === 'string' && promoLabel.trim() ? promoLabel.trim().slice(0, 120) : null,
        Boolean(offerShown),
      ],
    )
    res.json({ id: rows[0].id })
  }),
)

app.delete(
  '/api/sales/:id',
  auth,
  ah(async (req, res) => {
    const id = idParam(req)
    if (id) await query('DELETE FROM sales WHERE id = $1 AND user_id = $2', [id, req.user.id])
    res.json({ ok: true })
  }),
)

// --- Pièces jointes (export de caisse, feuilles signées, photos) ---
const ALLOWED_EXT = new Set(['.csv', '.xlsx', '.xls', '.pdf', '.png', '.jpg', '.jpeg', '.txt'])
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok = ALLOWED_EXT.has(path.extname(file.originalname).toLowerCase())
    cb(ok ? null : new Error('Type de fichier non autorisé'), ok)
  },
})

app.get(
  '/api/attachments',
  auth,
  ah(async (req, res) => {
    const { rows } = await query(
      `SELECT id, label, period_start AS "periodStart", period_end AS "periodEnd",
              original_name AS name, size, sha256, created_at AS "createdAt"
       FROM attachments WHERE user_id = $1 ORDER BY id DESC`,
      [req.user.id],
    )
    res.json(rows)
  }),
)

app.post('/api/attachments', auth, (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      return bad(res, err.code === 'LIMIT_FILE_SIZE' ? 'Fichier trop gros (4 Mo maximum)' : err.message)
    }
    ;(async () => {
      if (!req.file) return bad(res, 'Aucun fichier reçu')
      const { label, periodStart, periodEnd } = req.body
      if (typeof label !== 'string' || !label.trim()) return bad(res, 'Description requise')
      if ((periodStart && !isDate(periodStart)) || (periodEnd && !isDate(periodEnd)))
        return bad(res, 'Dates invalides')
      // Empreinte du fichier : prouve qu'il n'a pas été modifié après dépôt
      const sha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex')
      const { rows } = await query(
        `INSERT INTO attachments (user_id, label, period_start, period_end, original_name, size, sha256, content)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [
          req.user.id,
          label.trim().slice(0, 200),
          periodStart || null,
          periodEnd || null,
          path.basename(req.file.originalname).slice(0, 200),
          req.file.size,
          sha256,
          req.file.buffer,
        ],
      )
      res.json({ id: rows[0].id, sha256 })
    })().catch(next)
  })
})

app.get(
  '/api/attachments/:id/download',
  auth,
  ah(async (req, res) => {
    const id = idParam(req)
    const { rows } = id
      ? await query('SELECT original_name, content FROM attachments WHERE id = $1 AND user_id = $2', [
          id,
          req.user.id,
        ])
      : { rows: [] }
    if (!rows[0]) return res.status(404).json({ error: 'Introuvable' })
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Type', 'application/octet-stream')
    res.attachment(rows[0].original_name)
    res.send(rows[0].content)
  }),
)

app.delete(
  '/api/attachments/:id',
  auth,
  ah(async (req, res) => {
    const id = idParam(req)
    if (id) await query('DELETE FROM attachments WHERE id = $1 AND user_id = $2', [id, req.user.id])
    res.json({ ok: true })
  }),
)

// --- Synthèse base vs test ---
const round = (n) => Math.round(n * 100) / 100
const effective = (s) => (s.promo_price ?? s.unit_price) * s.qty

function computeSummary(counts, sales) {
  const out = {}
  for (const phase of ['base', 'test']) {
    const c = counts.filter((x) => x.phase === phase)
    const s = sales.filter((x) => x.phase === phase)
    const parcels = c.reduce((a, x) => a + x.parcels, 0)
    const revenue = s.reduce((a, x) => a + effective(x), 0)
    out[phase] = {
      days: c.length,
      parcels,
      purchases: s.length,
      revenue: round(revenue),
      promoPurchases: s.filter((x) => x.promo_price !== null).length,
      offerShown: s.filter((x) => x.offer_shown).length,
      discountGiven: round(
        s.reduce((a, x) => a + (x.promo_price !== null ? (x.unit_price - x.promo_price) * x.qty : 0), 0),
      ),
      purchasesPer100Parcels: parcels ? round((s.length / parcels) * 100) : null,
      revenuePerParcel: parcels ? round(revenue / parcels) : null,
    }
  }
  return out
}

const SALES_FOR_SUMMARY = 'user_id, phase, qty, unit_price, promo_price, offer_shown'

app.get(
  '/api/summary',
  auth,
  ah(async (req, res) => {
    const [{ rows: counts }, { rows: sales }] = await Promise.all([
      query('SELECT phase, parcels FROM daily_counts WHERE user_id = $1', [req.user.id]),
      query(`SELECT ${SALES_FOR_SUMMARY} FROM sales WHERE user_id = $1`, [req.user.id]),
    ])
    res.json(computeSummary(counts, sales))
  }),
)

// ---------- Espace admin (lecture seule, tous les magasins) ----------
app.get(
  '/api/admin/overview',
  auth,
  adminOnly,
  ah(async (_req, res) => {
    const [{ rows: users0 }, { rows: counts0 }, { rows: sales0 }, { rows: files }] = await Promise.all([
      query('SELECT id, email, store_name, created_at FROM users ORDER BY id'),
      query('SELECT user_id, phase, parcels FROM daily_counts'),
      query(`SELECT ${SALES_FOR_SUMMARY} FROM sales`),
      query('SELECT user_id, count(*)::int AS n FROM attachments GROUP BY user_id'),
    ])
    let users = users0, counts = counts0, sales = sales0
    const adminIds = new Set(users.filter((u) => isAdminEmail(u.email)).map((u) => u.id))
    users = users.filter((u) => !adminIds.has(u.id))
    counts = counts.filter((c) => !adminIds.has(c.user_id))
    sales = sales.filter((x) => !adminIds.has(x.user_id))
    const filesBy = new Map(files.map((f) => [f.user_id, f.n]))
    res.json({
      total: computeSummary(counts, sales),
      stores: users.map((u) => ({
        id: u.id,
        email: u.email,
        storeName: u.store_name,
        createdAt: u.created_at,
        isAdmin: isAdminEmail(u.email),
        attachments: filesBy.get(u.id) || 0,
        summary: computeSummary(
          counts.filter((c) => c.user_id === u.id),
          sales.filter((x) => x.user_id === u.id),
        ),
      })),
    })
  }),
)

app.get(
  '/api/admin/stores/:id',
  auth,
  adminOnly,
  ah(async (req, res) => {
    const id = idParam(req)
    const { rows: u } = id
      ? await query('SELECT id, email, store_name, created_at FROM users WHERE id = $1', [id])
      : { rows: [] }
    if (!u[0]) return res.status(404).json({ error: 'Magasin introuvable' })
    const [{ rows: counts }, { rows: sales }, { rows: attachments }] = await Promise.all([
      query('SELECT id, date, phase, parcels FROM daily_counts WHERE user_id = $1 ORDER BY date DESC', [id]),
      query(
        `SELECT id, date, phase, product, qty, unit_price AS "unitPrice", promo_price AS "promoPrice",
                promo_label AS "promoLabel", offer_shown AS "offerShown"
         FROM sales WHERE user_id = $1 ORDER BY date DESC, id DESC`,
        [id],
      ),
      query(
        `SELECT id, label, period_start AS "periodStart", period_end AS "periodEnd",
                original_name AS name, size, sha256, created_at AS "createdAt"
         FROM attachments WHERE user_id = $1 ORDER BY id DESC`,
        [id],
      ),
    ])
    const summary = computeSummary(
      counts,
      sales.map((x) => ({
        phase: x.phase,
        qty: x.qty,
        unit_price: x.unitPrice,
        promo_price: x.promoPrice,
        offer_shown: x.offerShown,
      })),
    )
    res.json({
      store: { id: u[0].id, email: u[0].email, storeName: u[0].store_name, createdAt: u[0].created_at },
      summary,
      counts,
      sales,
      attachments,
    })
  }),
)

app.get(
  '/api/admin/attachments/:id/download',
  auth,
  adminOnly,
  ah(async (req, res) => {
    const id = idParam(req)
    const { rows } = id
      ? await query('SELECT original_name, content FROM attachments WHERE id = $1', [id])
      : { rows: [] }
    if (!rows[0]) return res.status(404).json({ error: 'Introuvable' })
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Type', 'application/octet-stream')
    res.attachment(rows[0].original_name)
    res.send(rows[0].content)
  }),
)

// --- Export CSV de tous les achats ---
const esc = (v) => {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s // évite l'injection de formules dans Excel
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

app.get(
  '/api/admin/export.csv',
  auth,
  adminOnly,
  ah(async (_req, res) => {
    const { rows } = await query(
      `SELECT u.store_name, u.email, s.date, s.phase, s.product, s.qty, s.unit_price, s.promo_price,
              s.promo_label, s.offer_shown
       FROM sales s JOIN users u ON u.id = s.user_id ORDER BY s.date, s.id`,
    )
    const head = 'magasin,email,date,phase,produit,quantite,prix,prix_promo,promo,offre_montree'
    const lines = rows.map((r) =>
      [r.store_name, r.email, r.date, r.phase, r.product, r.qty, r.unit_price, r.promo_price, r.promo_label, r.offer_shown ? 1 : 0]
        .map(esc)
        .join(','),
    )
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="tous-les-achats.csv"')
    res.send('\ufeff' + [head, ...lines].join('\n'))
  }),
)

app.get(
  '/api/export.csv',
  auth,
  ah(async (req, res) => {
    const { rows } = await query(
      `SELECT date, phase, product, qty, unit_price, promo_price, promo_label, offer_shown
       FROM sales WHERE user_id = $1 ORDER BY date, id`,
      [req.user.id],
    )
    const head = 'date,phase,produit,quantite,prix,prix_promo,promo,offre_montree'
    const lines = rows.map((r) =>
      [r.date, r.phase, r.product, r.qty, r.unit_price, r.promo_price, r.promo_label, r.offer_shown ? 1 : 0]
        .map(esc)
        .join(','),
    )
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="ventes.csv"')
    res.send('﻿' + [head, ...lines].join('\n'))
  }),
)

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error(err)
  res.status(500).json({ error: 'Erreur serveur' })
})

export default app
