/**
 * api.js — REST API routes
 * 
 * GET  /api/match          — current match state
 * GET  /api/markets        — all market prices
 * GET  /api/markets/:id    — single market
 * GET  /api/trades         — recent trades
 * GET  /api/stats          — server stats
 * POST /api/trade          — place a trade (REST fallback if WS unavailable)
 */

const express       = require('express');
const rateLimit     = require('express-rate-limit');
const router        = express.Router();

const limiter = rateLimit({
  windowMs: 60 * 1000,
  max:      60,
  message:  { error: 'Too many requests' }
});

module.exports = (matchEngine, marketEngine, wsServer) => {

  // GET /api/match
  router.get('/match', (req, res) => {
    res.json({
      ok:   true,
      data: matchEngine.getPublicState()
    });
  });

  // GET /api/markets
  router.get('/markets', (req, res) => {
    res.json({
      ok:   true,
      data: marketEngine.getAllMarkets()
    });
  });

  // GET /api/markets/:id
  router.get('/markets/:id', (req, res) => {
    const markets = marketEngine.getAllMarkets();
    const market  = markets[req.params.id];
    if (!market) return res.status(404).json({ ok: false, error: 'Market not found' });
    res.json({ ok: true, data: market });
  });

  // GET /api/trades
  router.get('/trades', (req, res) => {
    res.json({
      ok:   true,
      data: marketEngine.getRecentTrades(50)
    });
  });

  // GET /api/stats
  router.get('/stats', (req, res) => {
    const wsStats  = wsServer ? wsServer.getStats() : {};
    const markets  = marketEngine.getAllMarkets();
    const totalVol = Object.values(markets).reduce((s, m) => s + m.totalVolume, 0);
    res.json({
      ok:   true,
      data: {
        ...wsStats,
        totalVolume:  parseFloat(totalVol.toFixed(2)),
        totalTrades:  marketEngine.trades.length,
        matchStatus:  matchEngine.state.status,
        matchMinute:  matchEngine.state.minute
      }
    });
  });

  // POST /api/trade (REST fallback)
  router.post('/trade', limiter, (req, res) => {
    const { userId, marketId, outcomeIndex, amount } = req.body;
    if (!userId || !marketId || outcomeIndex === undefined || !amount) {
      return res.status(400).json({ ok: false, error: 'Missing fields' });
    }
    const result = marketEngine.placeTrade(userId, marketId, parseInt(outcomeIndex), parseFloat(amount));
    if (result.ok) {
      res.json({ ok: true, data: result });
    } else {
      res.status(400).json({ ok: false, error: result.error });
    }
  });

  return router;
};
