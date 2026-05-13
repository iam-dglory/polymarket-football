/**
 * matchEngine.js
 * 
 * Simulates a realistic football match using:
 * - Poisson distribution for goal probability
 * - xG (expected goals) model based on shot positions
 * - Real match events: goals, cards, corners, shots
 * - Market repricing after each event using Bayesian updates
 */

const { v4: uuidv4 } = require('uuid');

// ── Poisson probability ──────────────────────────────────────
function poisson(lambda, k) {
  let e = Math.exp(-lambda);
  let result = e;
  for (let i = 1; i <= k; i++) result *= lambda / i;
  return result;
}

// ── xG model: shot quality based on distance + angle ────────
function calcXG(distanceM, angleDeg, isHeader, isCounter) {
  let xg = 0.12;
  // Distance penalty (linear decay)
  xg *= Math.max(0.1, 1 - distanceM / 35);
  // Angle bonus (central shots are better)
  xg *= Math.max(0.2, Math.cos((angleDeg * Math.PI) / 180));
  if (isHeader)  xg *= 0.6;
  if (isCounter) xg *= 1.3;
  return Math.min(0.95, Math.max(0.01, xg));
}

// ── Market probability model (Dixon-Coles simplified) ────────
function calcMarketProbs(state) {
  const { minute, scoreHome, scoreAway, xgHome, xgAway } = state;
  const remaining = Math.max(0, 90 - minute) / 90;

  // Expected additional goals in remaining time
  const lambdaHome = (xgHome / Math.max(minute, 1)) * (90 - minute);
  const lambdaAway = (xgAway / Math.max(minute, 1)) * (90 - minute);

  // Current total goals
  const totalGoals = scoreHome + scoreAway;

  // P(over 2.5) = P(total > 2.5 at FT)
  let pOver25 = 0;
  let pOver35 = 0;
  for (let i = 0; i <= 8; i++) {
    for (let j = 0; j <= 8; j++) {
      const p = poisson(lambdaHome, i) * poisson(lambdaAway, j);
      if (totalGoals + i + j > 2.5) pOver25 += p;
      if (totalGoals + i + j > 3.5) pOver35 += p;
    }
  }

  // P(BTTS)
  const pBttsH = scoreHome > 0 ? 1 : (1 - poisson(lambdaHome, 0));
  const pBttsA = scoreAway > 0 ? 1 : (1 - poisson(lambdaAway, 0));
  const pBtts  = pBttsH * pBttsA;

  // P(home win / draw / away win) — simulate all score combos
  let pHomeWin = 0, pDraw = 0, pAwayWin = 0;
  for (let i = 0; i <= 8; i++) {
    for (let j = 0; j <= 8; j++) {
      const p = poisson(lambdaHome, i) * poisson(lambdaAway, j);
      const fh = scoreHome + i, fa = scoreAway + j;
      if (fh > fa)       pHomeWin += p;
      else if (fh === fa) pDraw   += p;
      else               pAwayWin += p;
    }
  }

  // Normalise (current score already determines some outcomes)
  if (scoreHome > scoreAway) {
    // Home already winning — adjust
    pHomeWin = Math.min(0.97, pHomeWin + 0.1);
  } else if (scoreAway > scoreHome) {
    pAwayWin = Math.min(0.97, pAwayWin + 0.1);
  }

  return {
    over25:  Math.min(0.97, Math.max(0.03, pOver25)),
    over35:  Math.min(0.97, Math.max(0.03, pOver35)),
    btts:    Math.min(0.97, Math.max(0.03, pBtts)),
    homeWin: Math.min(0.97, Math.max(0.03, pHomeWin)),
    draw:    Math.min(0.97, Math.max(0.03, pDraw)),
    awayWin: Math.min(0.97, Math.max(0.03, pAwayWin))
  };
}

// ── Player positions (formation 4-3-3) ──────────────────────
function initPlayers() {
  const barcelona = [
    { id: 'barca-gk', name: 'Ter Stegen', role: 'GK',  x: 0.05, y: 0.50, team: 'barcelona' },
    { id: 'barca-rb', name: 'Cancelo',    role: 'RB',  x: 0.18, y: 0.15, team: 'barcelona' },
    { id: 'barca-cb1',name: 'Araujo',     role: 'CB',  x: 0.18, y: 0.38, team: 'barcelona' },
    { id: 'barca-cb2',name: 'Christensen',role: 'CB',  x: 0.18, y: 0.62, team: 'barcelona' },
    { id: 'barca-lb', name: 'Baldé',      role: 'LB',  x: 0.18, y: 0.85, team: 'barcelona' },
    { id: 'barca-cm1',name: 'Gavi',       role: 'CM',  x: 0.35, y: 0.28, team: 'barcelona' },
    { id: 'barca-cdm',name: 'Busquets',   role: 'CDM', x: 0.32, y: 0.50, team: 'barcelona' },
    { id: 'barca-cm2',name: 'Pedri',      role: 'CM',  x: 0.35, y: 0.72, team: 'barcelona' },
    { id: 'barca-rw', name: 'Raphinha',   role: 'RW',  x: 0.52, y: 0.15, team: 'barcelona' },
    { id: 'barca-st', name: 'Lewandowski',role: 'ST',  x: 0.55, y: 0.50, team: 'barcelona' },
    { id: 'barca-lw', name: 'Yamal',      role: 'LW',  x: 0.52, y: 0.85, team: 'barcelona' }
  ];

  const realMadrid = [
    { id: 'real-gk', name: 'Courtois',  role: 'GK',  x: 0.95, y: 0.50, team: 'real_madrid' },
    { id: 'real-rb', name: 'Carvajal',  role: 'RB',  x: 0.82, y: 0.15, team: 'real_madrid' },
    { id: 'real-cb1',name: 'Militão',   role: 'CB',  x: 0.82, y: 0.38, team: 'real_madrid' },
    { id: 'real-cb2',name: 'Rüdiger',   role: 'CB',  x: 0.82, y: 0.62, team: 'real_madrid' },
    { id: 'real-lb', name: 'Mendy',     role: 'LB',  x: 0.82, y: 0.85, team: 'real_madrid' },
    { id: 'real-cm1',name: 'Valverde',  role: 'CM',  x: 0.65, y: 0.28, team: 'real_madrid' },
    { id: 'real-cdm',name: 'Tchouaméni',role: 'CDM', x: 0.68, y: 0.50, team: 'real_madrid' },
    { id: 'real-cm2',name: 'Bellingham',role: 'CM',  x: 0.65, y: 0.72, team: 'real_madrid' },
    { id: 'real-rw', name: 'Rodrygo',   role: 'RW',  x: 0.48, y: 0.15, team: 'real_madrid' },
    { id: 'real-st', name: 'Mbappé',    role: 'ST',  x: 0.45, y: 0.50, team: 'real_madrid' },
    { id: 'real-lw', name: 'Vinicius',  role: 'LW',  x: 0.48, y: 0.85, team: 'real_madrid' }
  ];

  return { barcelona, realMadrid };
}

// ── Event generators ─────────────────────────────────────────
const EVENTS = {
  GOAL:    'GOAL',
  SHOT:    'SHOT',
  SHOT_OT: 'SHOT_ON_TARGET',
  CORNER:  'CORNER',
  FOUL:    'FOUL',
  YELLOW:  'YELLOW_CARD',
  RED:     'RED_CARD',
  OFFSIDE: 'OFFSIDE',
  SAVE:    'SAVE',
  SUB:     'SUBSTITUTION'
};

function generateEvent(state) {
  const { minute, scoreHome, scoreAway } = state;
  const pressure = minute > 75 ? 1.4 : 1.0; // more action late

  const roll = Math.random();

  if (roll < 0.06 * pressure) {
    // Shot
    const isHome   = Math.random() > 0.48;
    const team     = isHome ? 'barcelona' : 'real_madrid';
    const distance = 8 + Math.random() * 22;
    const angle    = Math.random() * 45;
    const xg       = calcXG(distance, angle, false, Math.random() < 0.2);
    const onTarget = Math.random() < 0.4;
    const isGoal   = onTarget && Math.random() < xg * 2.5;

    const players   = isHome
      ? ['Lewandowski', 'Raphinha', 'Yamal', 'Pedri', 'Gavi']
      : ['Mbappé', 'Vinicius', 'Bellingham', 'Rodrygo', 'Valverde'];
    const scorer = players[Math.floor(Math.random() * players.length)];

    if (isGoal) {
      return {
        type:    EVENTS.GOAL,
        team,
        player:  scorer,
        xg:      parseFloat(xg.toFixed(3)),
        minute,
        message: `⚽ GOAL! ${scorer} (${team === 'barcelona' ? 'Barcelona' : 'Real Madrid'}) ${minute}'`
      };
    } else if (onTarget) {
      const gk = isHome ? 'Courtois' : 'Ter Stegen';
      return {
        type:    EVENTS.SAVE,
        team:    isHome ? 'real_madrid' : 'barcelona',
        player:  gk,
        xg:      parseFloat(xg.toFixed(3)),
        minute,
        message: `🧤 SAVE — ${gk} denies ${scorer} (xG ${xg.toFixed(2)}) ${minute}'`
      };
    } else {
      return {
        type:    EVENTS.SHOT,
        team,
        player:  scorer,
        xg:      parseFloat(xg.toFixed(3)),
        minute,
        message: `🎯 Shot off target — ${scorer} | xG ${xg.toFixed(2)} ${minute}'`
      };
    }
  }

  if (roll < 0.10) {
    const isHome = Math.random() > 0.5;
    const team   = isHome ? 'barcelona' : 'real_madrid';
    return {
      type:    EVENTS.CORNER,
      team,
      minute,
      message: `📐 Corner — ${team === 'barcelona' ? 'Barcelona' : 'Real Madrid'} ${minute}'`
    };
  }

  if (roll < 0.14) {
    const teams   = ['barcelona', 'real_madrid'];
    const team    = teams[Math.floor(Math.random() * 2)];
    const players = team === 'barcelona'
      ? ['Gavi', 'Araujo', 'Busquets', 'Cancelo']
      : ['Tchouaméni', 'Carvajal', 'Militão', 'Valverde'];
    const player  = players[Math.floor(Math.random() * players.length)];
    const isRed   = Math.random() < 0.04;
    return {
      type:    isRed ? EVENTS.RED : EVENTS.YELLOW,
      team,
      player,
      minute,
      message: `${isRed ? '🟥' : '🟨'} ${isRed ? 'RED' : 'YELLOW'} CARD — ${player} (${team === 'barcelona' ? 'Barcelona' : 'Real Madrid'}) ${minute}'`
    };
  }

  return null;
}

// ── Main Match Engine class ──────────────────────────────────
class MatchEngine {
  constructor() {
    this.reset();
  }

  reset() {
    const { barcelona, realMadrid } = initPlayers();
    this.state = {
      matchId:    uuidv4(),
      minute:     0,
      second:     0,
      status:     'prematch', // prematch | live | ht | ft
      scoreHome:  0,
      scoreAway:  0,
      xgHome:     0,
      xgAway:     0,
      possession: { home: 52, away: 48 },
      shots:      { home: 0, away: 0 },
      shotsOT:    { home: 0, away: 0 },
      corners:    { home: 0, away: 0 },
      fouls:      { home: 0, away: 0 },
      cards:      { home: { yellow: 0, red: 0 }, away: { yellow: 0, red: 0 } },
      players:    { barcelona, realMadrid },
      ball:       { x: 0.50, y: 0.50, vx: 0, vy: 0 },
      events:     [],
      markets:    calcMarketProbs({ minute: 0, scoreHome: 0, scoreAway: 0, xgHome: 0, xgAway: 0 })
    };
    this.listeners = [];
    this._tickInterval = null;
  }

  start() {
    if (this._tickInterval) return;
    this.state.status = 'live';
    this._tickInterval = setInterval(() => this._tick(), 1000); // 1 real second = ~1 match minute (compressed)
    this._emit('match_start', { matchId: this.state.matchId });
  }

  stop() {
    if (this._tickInterval) {
      clearInterval(this._tickInterval);
      this._tickInterval = null;
    }
  }

  _tick() {
    const s = this.state;
    s.minute++;

    // Half time
    if (s.minute === 45) {
      s.status = 'ht';
      this._emit('half_time', { score: `${s.scoreHome}:${s.scoreAway}` });
      setTimeout(() => {
        s.status = 'live';
        this._emit('second_half', {});
      }, 3000);
    }

    // Full time
    if (s.minute >= 90) {
      s.status = 'ft';
      this.stop();
      this._emit('full_time', {
        score:    `${s.scoreHome}:${s.scoreAway}`,
        xgHome:   s.xgHome.toFixed(2),
        xgAway:   s.xgAway.toFixed(2)
      });
      return;
    }

    // Move ball
    this._moveBall();

    // Move players
    this._movePlayers();

    // Possession drift
    s.possession.home = Math.max(30, Math.min(70,
      s.possession.home + (Math.random() - 0.5) * 3
    ));
    s.possession.away = 100 - s.possession.home;

    // Generate match event
    const event = generateEvent(s);
    if (event) {
      s.events.unshift(event);
      if (s.events.length > 50) s.events.pop();
      this._applyEvent(event);
      this._emit('match_event', event);
    }

    // Recalculate markets every tick
    s.markets = calcMarketProbs(s);

    // Emit full state update
    this._emit('state_update', this.getPublicState());
  }

  _applyEvent(event) {
    const s = this.state;
    const isHome = event.team === 'barcelona';

    switch (event.type) {
      case EVENTS.GOAL:
        if (isHome) s.scoreHome++; else s.scoreAway++;
        if (isHome) s.xgHome += event.xg; else s.xgAway += event.xg;
        if (isHome) s.shotsOT.home++; else s.shotsOT.away++;
        if (isHome) s.shots.home++; else s.shots.away++;
        break;
      case EVENTS.SAVE:
      case EVENTS.SHOT_OT:
        if (isHome) { s.shots.home++; s.shotsOT.home++; s.xgHome += event.xg; }
        else        { s.shots.away++; s.shotsOT.away++; s.xgAway += event.xg; }
        break;
      case EVENTS.SHOT:
        if (isHome) { s.shots.home++; s.xgHome += event.xg || 0; }
        else        { s.shots.away++; s.xgAway += event.xg || 0; }
        break;
      case EVENTS.CORNER:
        if (isHome) s.corners.home++; else s.corners.away++;
        break;
      case EVENTS.YELLOW:
        if (isHome) s.cards.home.yellow++; else s.cards.away.yellow++;
        break;
      case EVENTS.RED:
        if (isHome) s.cards.home.red++; else s.cards.away.red++;
        break;
    }
  }

  _moveBall() {
    const b = this.state.ball;
    const allPlayers = [
      ...this.state.players.barcelona,
      ...this.state.players.realMadrid
    ];
    // Pick random outfield player as target every ~20 ticks
    if (Math.random() < 0.05) {
      const outfield = allPlayers.filter(p => p.role !== 'GK');
      const target   = outfield[Math.floor(Math.random() * outfield.length)];
      b._tx = target.x + (Math.random() - 0.5) * 0.05;
      b._ty = target.y + (Math.random() - 0.5) * 0.05;
    }
    if (b._tx !== undefined) {
      b.vx = (b._tx - b.x) * 0.08 + (Math.random() - 0.5) * 0.01;
      b.vy = (b._ty - b.y) * 0.08 + (Math.random() - 0.5) * 0.01;
    }
    b.x = Math.max(0.02, Math.min(0.98, b.x + b.vx));
    b.y = Math.max(0.03, Math.min(0.97, b.y + b.vy));
  }

  _movePlayers() {
    const move = (players, minX, maxX) => {
      players.forEach((p, i) => {
        if (p.role === 'GK') return;
        if (Math.random() < 0.08) {
          p._tx = p.x + (Math.random() - 0.5) * 0.08;
          p._ty = p.y + (Math.random() - 0.5) * 0.08;
          p._tx = Math.max(minX, Math.min(maxX, p._tx));
          p._ty = Math.max(0.05, Math.min(0.95, p._ty));
        }
        if (p._tx !== undefined) {
          p.x += (p._tx - p.x) * 0.15;
          p.y += (p._ty - p.y) * 0.15;
        }
      });
    };
    move(this.state.players.barcelona, 0.03, 0.75);
    move(this.state.players.realMadrid, 0.25, 0.97);
  }

  on(listener) { this.listeners.push(listener); }

  _emit(type, data) {
    const msg = { type, data, timestamp: Date.now() };
    this.listeners.forEach(fn => fn(msg));
  }

  getPublicState() {
    const s = this.state;
    return {
      matchId:    s.matchId,
      minute:     s.minute,
      status:     s.status,
      scoreHome:  s.scoreHome,
      scoreAway:  s.scoreAway,
      xgHome:     parseFloat(s.xgHome.toFixed(2)),
      xgAway:     parseFloat(s.xgAway.toFixed(2)),
      possession: s.possession,
      shots:      s.shots,
      shotsOT:    s.shotsOT,
      corners:    s.corners,
      cards:      s.cards,
      ball:       { x: parseFloat(s.ball.x.toFixed(4)), y: parseFloat(s.ball.y.toFixed(4)) },
      players: {
        barcelona:  s.players.barcelona.map(p => ({ id: p.id, name: p.name, role: p.role, x: parseFloat(p.x.toFixed(4)), y: parseFloat(p.y.toFixed(4)), team: p.team })),
        realMadrid: s.players.realMadrid.map(p => ({ id: p.id, name: p.name, role: p.role, x: parseFloat(p.x.toFixed(4)), y: parseFloat(p.y.toFixed(4)), team: p.team }))
      },
      markets:    s.markets,
      recentEvents: s.events.slice(0, 10)
    };
  }
}

module.exports = { MatchEngine, calcMarketProbs, calcXG };
