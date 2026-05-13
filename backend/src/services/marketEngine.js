/**
 * marketEngine.js
 * 
 * Manages the prediction market order book:
 * - Automated Market Maker (AMM) pricing using LMSR
 * - Order placement and matching
 * - Position tracking per user
 * - Market settlement at FT
 */

const { v4: uuidv4 } = require('uuid');

// ── LMSR (Logarithmic Market Scoring Rule) ───────────────────
// Used by Augur, Polymarket etc. for automated liquidity
const LMSR_B = 100; // liquidity parameter

function lmsrCost(quantities) {
  const sum = quantities.reduce((a, b) => a + Math.exp(b / LMSR_B), 0);
  return LMSR_B * Math.log(sum);
}

function lmsrPrice(quantities, outcomeIndex) {
  const expQ = quantities.map(q => Math.exp(q / LMSR_B));
  const sumExp = expQ.reduce((a, b) => a + b, 0);
  return expQ[outcomeIndex] / sumExp;
}

function lmsrCostOfTrade(quantities, outcomeIndex, shares) {
  const before = lmsrCost(quantities);
  const after_q = [...quantities];
  after_q[outcomeIndex] += shares;
  const after = lmsrCost(after_q);
  return after - before;
}

// ── Market definitions ───────────────────────────────────────
const MARKET_DEFS = {
  over25: {
    id:       'over25',
    name:     'Over 2.5 Goals',
    outcomes: ['Yes', 'No'],
    category: 'goals'
  },
  over35: {
    id:       'over35',
    name:     'Over 3.5 Goals',
    outcomes: ['Yes', 'No'],
    category: 'goals'
  },
  btts: {
    id:       'btts',
    name:     'Both Teams To Score',
    outcomes: ['Yes', 'No'],
    category: 'goals'
  },
  result: {
    id:       'result',
    name:     'Match Result',
    outcomes: ['Barcelona', 'Draw', 'Real Madrid'],
    category: 'result'
  },
  firstGoal: {
    id:       'firstGoal',
    name:     'First Goal Scorer Team',
    outcomes: ['Barcelona', 'Real Madrid', 'No Goal'],
    category: 'goals'
  }
};

class MarketEngine {
  constructor() {
    this.markets    = {};
    this.orders     = [];
    this.positions  = {}; // userId -> { marketId -> { outcomeIndex -> shares } }
    this.trades     = [];
    this.settled    = false;
    this._initMarkets();
  }

  _initMarkets() {
    Object.keys(MARKET_DEFS).forEach(key => {
      const def = MARKET_DEFS[key];
      const n   = def.outcomes.length;
      // Start with equal quantities so price = 1/n for each outcome
      const q   = new Array(n).fill(0);
      this.markets[key] = {
        ...def,
        quantities:  q,
        totalVolume: 0,
        status:      'open',   // open | suspended | settled
        result:      null
      };
    });
  }

  // Get current prices for all outcomes in a market
  getPrices(marketId) {
    const market = this.markets[marketId];
    if (!market) return null;
    return market.outcomes.map((_, i) =>
      parseFloat(lmsrPrice(market.quantities, i).toFixed(4))
    );
  }

  // Get all market snapshots for broadcast
  getAllMarkets() {
    const result = {};
    Object.keys(this.markets).forEach(id => {
      const m      = this.markets[id];
      const prices = this.getPrices(id);
      result[id]   = {
        id:          m.id,
        name:        m.name,
        category:    m.category,
        outcomes:    m.outcomes,
        prices,
        totalVolume: m.totalVolume,
        status:      m.status,
        result:      m.result
      };
    });
    return result;
  }

  // Update market prices based on model probabilities
  syncWithModel(modelProbs) {
    // Adjust LMSR quantities to reflect model probabilities
    // This simulates liquidity providers / oracle updating the book
    const sync = (marketId, probs) => {
      const m = this.markets[marketId];
      if (!m || m.status !== 'open') return;
      // Nudge quantities toward model probabilities
      const currentPrices = this.getPrices(marketId);
      probs.forEach((targetP, i) => {
        const currentP = currentPrices[i];
        const diff     = targetP - currentP;
        // Gentle push — don't override trader positions
        m.quantities[i] += diff * LMSR_B * 0.3;
      });
    };

    sync('over25',    [modelProbs.over25,   1 - modelProbs.over25]);
    sync('over35',    [modelProbs.over35,   1 - modelProbs.over35]);
    sync('btts',      [modelProbs.btts,     1 - modelProbs.btts]);
    sync('result',    [modelProbs.homeWin,  modelProbs.draw, modelProbs.awayWin]);
  }

  // Place a trade
  placeTrade(userId, marketId, outcomeIndex, usdAmount) {
    const market = this.markets[marketId];
    if (!market)                   return { ok: false, error: 'Market not found' };
    if (market.status !== 'open')  return { ok: false, error: 'Market not open' };
    if (usdAmount < 1)             return { ok: false, error: 'Min trade $1' };
    if (usdAmount > 10000)         return { ok: false, error: 'Max trade $10,000' };
    if (outcomeIndex < 0 || outcomeIndex >= market.outcomes.length)
                                   return { ok: false, error: 'Invalid outcome' };

    // Calculate shares received via LMSR
    // Binary search for shares such that cost ≈ usdAmount
    let lo = 0, hi = usdAmount * 10, shares = 0;
    for (let iter = 0; iter < 50; iter++) {
      const mid  = (lo + hi) / 2;
      const cost = lmsrCostOfTrade(market.quantities, outcomeIndex, mid);
      if (cost < usdAmount) lo = mid;
      else                  hi = mid;
      shares = mid;
    }
    shares = parseFloat(shares.toFixed(4));

    const price      = usdAmount / shares;
    const tradeId    = uuidv4();
    const timestamp  = Date.now();

    // Update quantities
    market.quantities[outcomeIndex] += shares;
    market.totalVolume += usdAmount;

    // Record trade
    const trade = {
      id:           tradeId,
      userId,
      marketId,
      marketName:   market.name,
      outcome:      market.outcomes[outcomeIndex],
      outcomeIndex,
      shares,
      amount:       usdAmount,
      price:        parseFloat(price.toFixed(4)),
      timestamp
    };
    this.trades.unshift(trade);
    if (this.trades.length > 500) this.trades.pop();

    // Update positions
    if (!this.positions[userId]) this.positions[userId] = {};
    if (!this.positions[userId][marketId]) this.positions[userId][marketId] = {};
    const pos = this.positions[userId][marketId];
    pos[outcomeIndex] = (pos[outcomeIndex] || 0) + shares;

    return { ok: true, trade, newPrices: this.getPrices(marketId) };
  }

  // Settle all markets at FT
  settle(finalState) {
    if (this.settled) return;
    this.settled = true;

    const { scoreHome, scoreAway } = finalState;
    const totalGoals = scoreHome + scoreAway;

    // Determine results
    const results = {
      over25:    totalGoals > 2.5 ? 0 : 1,  // 0 = Yes, 1 = No
      over35:    totalGoals > 3.5 ? 0 : 1,
      btts:      (scoreHome > 0 && scoreAway > 0) ? 0 : 1,
      result:    scoreHome > scoreAway ? 0 : scoreHome === scoreAway ? 1 : 2,
      firstGoal: null // skip for demo
    };

    Object.keys(results).forEach(marketId => {
      const market = this.markets[marketId];
      if (!market || results[marketId] === null) return;
      market.status = 'settled';
      market.result = results[marketId];
    });

    // Calculate payouts per user
    const payouts = {};
    Object.keys(this.positions).forEach(userId => {
      payouts[userId] = 0;
      Object.keys(this.positions[userId]).forEach(marketId => {
        const winningOutcome = results[marketId];
        if (winningOutcome === undefined || winningOutcome === null) return;
        const userPositions = this.positions[userId][marketId];
        const winShares = userPositions[winningOutcome] || 0;
        payouts[userId] += winShares; // each share pays $1
      });
    });

    return { results, payouts };
  }

  getUserPositions(userId) {
    if (!this.positions[userId]) return {};
    const result = {};
    Object.keys(this.positions[userId]).forEach(marketId => {
      const market = this.markets[marketId];
      if (!market) return;
      const pos    = this.positions[userId][marketId];
      const prices = this.getPrices(marketId);
      let value = 0;
      Object.keys(pos).forEach(i => {
        value += pos[i] * prices[i];
      });
      result[marketId] = {
        marketName: market.name,
        outcomes:   market.outcomes,
        shares:     pos,
        currentValue: parseFloat(value.toFixed(2))
      };
    });
    return result;
  }

  getRecentTrades(limit = 20) {
    return this.trades.slice(0, limit);
  }
}

module.exports = { MarketEngine, MARKET_DEFS };
