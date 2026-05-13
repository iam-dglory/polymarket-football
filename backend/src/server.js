/**
 * server.js — Main entry point
 * 
 * Boots:
 *  1. Express HTTP server
 *  2. Match engine (Poisson + xG model)
 *  3. Market engine (LMSR AMM)
 *  4. WebSocket server (real-time feed)
 *  5. REST API
 *  6. Static file serving (frontend)
 */

const express      = require('express');
const http         = require('http');
const path         = require('path');
const cors         = require('cors');
const helmet       = require('helmet');

const { MatchEngine }  = require('./services/matchEngine');
const { MarketEngine } = require('./services/marketEngine');
const { WSServer }     = require('./websocket/wsServer');
const apiRoutes        = require('./routes/api');

const PORT = process.env.PORT || 3000;

// ── Boot engines ─────────────────────────────────────────────
const matchEngine  = new MatchEngine();
const marketEngine = new MarketEngine();

// ── Express setup ─────────────────────────────────────────────
const app = express();

app.use(helmet({
  contentSecurityPolicy: false // allow CDN scripts
}));
app.use(cors());
app.use(express.json());

// Serve frontend static files
app.use(express.static(path.join(__dirname, '../../frontend/public')));

// ── HTTP server ───────────────────────────────────────────────
const server = http.createServer(app);

// ── WebSocket server ──────────────────────────────────────────
const wsServer = new WSServer(server, matchEngine, marketEngine);

// ── REST API ──────────────────────────────────────────────────
app.use('/api', apiRoutes(matchEngine, marketEngine, wsServer));

// ── Health check ──────────────────────────────────────────────
app.get('/health', (req, res) => res.json({ ok: true, uptime: process.uptime() }));

// ── SPA fallback ──────────────────────────────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../../frontend/public/index.html'));
});

// ── Start ─────────────────────────────────────────────────────
server.listen(PORT, () => {
  console.log(`\n⚽  Football Polymarket`);
  console.log(`   HTTP  → http://localhost:${PORT}`);
  console.log(`   WS    → ws://localhost:${PORT}/ws`);
  console.log(`   API   → http://localhost:${PORT}/api/markets\n`);

  // Start match with a 2s delay
  setTimeout(() => {
    matchEngine.start();
    console.log(`[ENGINE] Match started — Barcelona vs Real Madrid`);
  }, 2000);
});

module.exports = { app, server };
