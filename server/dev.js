// Serveur local pour le développement (Vercel utilise api/index.js à la place).
import app from './app.js'

const PORT = process.env.PORT || 3001
app.listen(PORT, '127.0.0.1', () => console.log(`API sur http://127.0.0.1:${PORT}`))
