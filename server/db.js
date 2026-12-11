import pg from 'pg'

// Sur Vercel, la base est une Postgres hébergée (Neon, via le Marketplace Vercel).
// L'adresse de connexion arrive par une variable d'environnement.
const url = process.env.DATABASE_URL || process.env.POSTGRES_URL

let pool
let ready

function getPool() {
  if (!url) {
    throw new Error(
      "DATABASE_URL manquante : ajoutez une base Postgres au projet Vercel (ou un fichier .env en local).",
    )
  }
  if (!pool) {
    pool = new pg.Pool({
      connectionString: url,
      // Chaque exécution Vercel est courte : peu de connexions, fermées vite.
      max: 3,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
    })
  }
  return pool
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    store_name TEXT NOT NULL,
    salt TEXT NOT NULL,
    hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
  );
  -- Colis retirés par jour (base = avant le test, test = pendant)
  CREATE TABLE IF NOT EXISTS daily_counts (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    phase TEXT NOT NULL CHECK (phase IN ('base','test')),
    parcels INTEGER NOT NULL CHECK (parcels >= 0),
    UNIQUE (user_id, date)
  );
  -- Un achat fait par un client venu chercher un colis
  CREATE TABLE IF NOT EXISTS sales (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    phase TEXT NOT NULL CHECK (phase IN ('base','test')),
    product TEXT NOT NULL,
    qty INTEGER NOT NULL CHECK (qty > 0),
    unit_price DOUBLE PRECISION NOT NULL CHECK (unit_price >= 0),
    promo_price DOUBLE PRECISION CHECK (promo_price IS NULL OR promo_price >= 0),
    promo_label TEXT,
    offer_shown BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  -- Les fichiers sont stockés dans la base (colonne content) : Vercel n'a pas de disque durable.
  CREATE TABLE IF NOT EXISTS attachments (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    period_start TEXT,
    period_end TEXT,
    original_name TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    content BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS login_failures (
    ip TEXT NOT NULL,
    at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_sales_user ON sales(user_id, date);
  CREATE INDEX IF NOT EXISTS idx_counts_user ON daily_counts(user_id, date);
  CREATE INDEX IF NOT EXISTS idx_att_user ON attachments(user_id);
  CREATE INDEX IF NOT EXISTS idx_fail_ip ON login_failures(ip, at);
`

// Crée les tables au premier appel de chaque instance (sans effet si elles existent).
function init() {
  if (!ready) {
    ready = getPool()
      .query(SCHEMA)
      .catch((e) => {
        ready = undefined // on réessaiera au prochain appel
        throw e
      })
  }
  return ready
}

export async function query(text, params) {
  await init()
  return getPool().query(text, params)
}
