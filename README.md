# ⚽ Football Polymarket — Real-Time Prediction Market

Full-stack real-time prediction market for live football matches. Barcelona vs Real Madrid.

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                     BROWSER (Client)                     │
│  Canvas Pitch  │  Market UI  │  Trade Modal  │  Log Feed │
│                    WebSocket Client                       │
└────────────────────────┬────────────────────────────────┘
                         │ ws://
┌────────────────────────▼────────────────────────────────┐
│              Node.js / Express Server                     │
│                                                           │
│  ┌─────────────────┐   ┌──────────────────────────────┐ │
│  │   Match Engine   │   │       Market Engine          │ │
│  │                  │   │                              │ │
│  │ • Poisson xG     │──▶│ • LMSR Automated Market Maker│ │
│  │ • Shot model     │   │ • Order book                 │ │
│  │ • Event gen      │   │ • Position tracking          │ │
│  │ • Player physics │   │ • Settlement at FT           │ │
│  └─────────────────┘   └──────────────────────────────┘ │
│                                                           │
│              WebSocket Server (ws.js)                     │
│     Broadcasts state_update every second to all clients   │
│                                                           │
│              REST API (/api/*)                            │
└─────────────────────────────────────────────────────────┘
```

## Tech Stack

| Layer | Tech |
|---|---|
| Runtime | Node.js 18+ |
| HTTP Server | Express 4 |
| WebSockets | ws library |
| Market Model | LMSR (Logarithmic Market Scoring Rule) |
| Goal Model | Poisson distribution + xG |
| Frontend | Vanilla JS + HTML5 Canvas |
| Charts | Chart.js |

## How the Models Work

### xG (Expected Goals) Model
Each shot is assigned an xG value based on:
- Distance to goal (linear decay beyond 35m)
- Shot angle (cosine function — central shots worth more)
- Header flag (×0.6 multiplier)
- Counter-attack flag (×1.3 multiplier)

### Poisson Goal Model
Remaining probability distributions are calculated using the Poisson distribution. Given the current xG rate, we estimate λ (expected additional goals) for the remaining minutes and compute P(over 2.5), P(BTTS), P(home win) etc. across all score combinations.

### LMSR Market Maker
Markets use the Logarithmic Market Scoring Rule with liquidity parameter b=100. This ensures:
- Infinite liquidity (you can always trade)
- Prices reflect the probability distribution
- The market maker takes no directional risk
- Large trades move prices more than small trades

Price of outcome i = exp(qi/b) / Σ exp(qj/b)

### Market Sync
Every second, the model reprices all outcomes and gently nudges the LMSR quantities toward the model's fair value, simulating liquidity provider activity.

## Setup & Run

```bash
git clone https://github.com/iam-dglory/polymarket-football.git
cd polymarket-football
npm run install   # installs backend deps
npm run dev       # starts with nodemon
```

Open http://localhost:3000

## API Reference

| Endpoint | Description |
|---|---|
| GET /api/match | Current match state |
| GET /api/markets | All market prices |
| GET /api/markets/:id | Single market |
| GET /api/trades | Recent trades |
| GET /api/stats | Server stats |
| POST /api/trade | Place trade (REST fallback) |

## WebSocket Events

### Server → Client
| Type | Description |
|---|---|
| `init` | Initial state on connect |
| `state_update` | Full match + market state (every second) |
| `match_event` | Goal, card, shot, corner |
| `markets_suspended` | Markets paused (e.g. after goal) |
| `markets_reopened` | Markets reopened with new prices |
| `trade_confirmed` | Your trade was filled |
| `trade_broadcast` | Someone else traded |
| `half_time` / `full_time` | Match milestones |

### Client → Server
| Type | Payload | Description |
|---|---|---|
| `place_trade` | `{marketId, outcomeIndex, amount}` | Place a trade |
| `get_positions` | — | Fetch your positions |
| `ping` | — | Keepalive |

## Deploy to Railway

1. Push to GitHub
2. Connect repo at railway.app
3. Set start command: `cd backend && npm install && npm start`
4. Deploy — Railway auto-detects Node.js

## License
MIT
