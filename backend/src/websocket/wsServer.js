/**
 * wsServer.js
 * 
 * WebSocket server that broadcasts:
 * - match state updates every second
 * - market price updates
 * - match events (goals, cards, etc.)
 * - trade confirmations back to user
 */

const WebSocket = require('ws');
const { v4: uuidv4 } = require('uuid');

class WSServer {
  constructor(server, matchEngine, marketEngine) {
    this.wss           = new WebSocket.Server({ server, path: '/ws' });
    this.matchEngine   = matchEngine;
    this.marketEngine  = marketEngine;
    this.clients       = new Map(); // clientId -> { ws, userId }
    this._setup();
  }

  _setup() {
    this.wss.on('connection', (ws, req) => {
      const clientId = uuidv4();
      const userId   = `user_${clientId.slice(0, 8)}`;
      this.clients.set(clientId, { ws, userId });

      console.log(`[WS] Client connected: ${userId} (${this.clients.size} total)`);

      // Send initial state immediately on connect
      this._sendToClient(ws, {
        type: 'init',
        data: {
          userId,
          matchState: this.matchEngine.getPublicState(),
          markets:    this.marketEngine.getAllMarkets(),
          positions:  this.marketEngine.getUserPositions(userId),
          recentTrades: this.marketEngine.getRecentTrades(10)
        }
      });

      // Handle incoming messages from client
      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          this._handleMessage(clientId, userId, ws, msg);
        } catch (e) {
          this._sendToClient(ws, { type: 'error', data: { message: 'Invalid JSON' } });
        }
      });

      ws.on('close', () => {
        this.clients.delete(clientId);
        console.log(`[WS] Client disconnected: ${userId} (${this.clients.size} remaining)`);
      });

      ws.on('error', (err) => {
        console.error(`[WS] Error for ${userId}:`, err.message);
        this.clients.delete(clientId);
      });
    });

    // Listen to match engine events → broadcast to all clients
    this.matchEngine.on((msg) => {
      switch (msg.type) {
        case 'state_update':
          // Sync market prices with model every tick
          this.marketEngine.syncWithModel(msg.data.markets);
          // Broadcast combined update
          this.broadcast({
            type: 'state_update',
            data: {
              match:   msg.data,
              markets: this.marketEngine.getAllMarkets()
            }
          });
          break;

        case 'match_event':
          this.broadcast({ type: 'match_event', data: msg.data });
          // If goal, also suspend markets briefly then reopen
          if (msg.data.type === 'GOAL') {
            this.broadcast({ type: 'markets_suspended', data: { reason: 'GOAL — repricing' } });
            setTimeout(() => {
              this.broadcast({
                type: 'markets_reopened',
                data: { markets: this.marketEngine.getAllMarkets() }
              });
            }, 2000);
          }
          break;

        case 'half_time':
          this.broadcast({ type: 'half_time', data: msg.data });
          break;

        case 'full_time':
          const settlement = this.marketEngine.settle(this.matchEngine.state);
          this.broadcast({ type: 'full_time', data: { ...msg.data, settlement } });
          break;

        case 'match_start':
          this.broadcast({ type: 'match_start', data: msg.data });
          break;
      }
    });
  }

  _handleMessage(clientId, userId, ws, msg) {
    const { type, data } = msg;

    switch (type) {

      case 'place_trade': {
        const { marketId, outcomeIndex, amount } = data;
        if (!marketId || outcomeIndex === undefined || !amount) {
          return this._sendToClient(ws, {
            type: 'trade_error',
            data: { message: 'Missing marketId, outcomeIndex, or amount' }
          });
        }
        const result = this.marketEngine.placeTrade(
          userId, marketId, parseInt(outcomeIndex), parseFloat(amount)
        );
        if (result.ok) {
          // Confirm to this client
          this._sendToClient(ws, {
            type: 'trade_confirmed',
            data: {
              trade:      result.trade,
              newPrices:  result.newPrices,
              positions:  this.marketEngine.getUserPositions(userId)
            }
          });
          // Broadcast trade to all (anonymised)
          this.broadcast({
            type: 'trade_broadcast',
            data: {
              marketId,
              marketName: result.trade.marketName,
              outcome:    result.trade.outcome,
              amount:     result.trade.amount,
              price:      result.trade.price,
              timestamp:  result.trade.timestamp
            }
          });
          // Broadcast updated market prices
          this.broadcast({
            type: 'prices_update',
            data: { marketId, prices: result.newPrices }
          });
        } else {
          this._sendToClient(ws, { type: 'trade_error', data: { message: result.error } });
        }
        break;
      }

      case 'get_positions': {
        this._sendToClient(ws, {
          type: 'positions',
          data: this.marketEngine.getUserPositions(userId)
        });
        break;
      }

      case 'get_trades': {
        this._sendToClient(ws, {
          type: 'recent_trades',
          data: this.marketEngine.getRecentTrades(20)
        });
        break;
      }

      case 'ping': {
        this._sendToClient(ws, { type: 'pong', data: { ts: Date.now() } });
        break;
      }

      default:
        this._sendToClient(ws, { type: 'error', data: { message: `Unknown type: ${type}` } });
    }
  }

  _sendToClient(ws, msg) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  broadcast(msg) {
    const str = JSON.stringify(msg);
    this.clients.forEach(({ ws }) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(str);
    });
  }

  getStats() {
    return {
      connectedClients: this.clients.size,
      totalTrades:      this.marketEngine.trades.length
    };
  }
}

module.exports = { WSServer };
