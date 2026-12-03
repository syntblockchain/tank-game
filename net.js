// Peer-to-peer networking for Tank Battle using PeerJS (WebRTC).
// Host runs the authoritative game loop and streams state to connected players.
// Joiners send their input (WASD, aim angle, fire) to the host.
(function () {
  const PEER_PREFIX = 'tankgame-v1-';
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const PLAYER_COLORS = ['#4caf50', '#2196f3', '#ff9800', '#ab47bc'];
  const MAX_PLAYERS = 4;

  function generateRoomCode() {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    return code;
  }

  function peerOptions() {
    return {
      debug: 0,
      config: {
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
      }
    };
  }

  class TankNet {
    constructor() {
      this.peer = null;
      this.role = null; // 'host' | 'client' | null
      this.roomCode = null;
      this.localId = null;
      this.connections = new Map(); // host: peerId -> { conn, playerId, name, color }
      this.hostConn = null; // client: DataConnection to host
      this.callbacks = {};
    }

    hostRoom(playerName, callbacks = {}) {
      this.disconnect();
      this.role = 'host';
      this.roomCode = generateRoomCode();
      this.localId = 'p1';
      this.callbacks = callbacks;

      const peerId = PEER_PREFIX + this.roomCode;
      this.peer = new Peer(peerId, peerOptions());

      this.peer.on('open', () => {
        if (this.callbacks.onOpen) this.callbacks.onOpen(this.roomCode, this.localId);
      });

      this.peer.on('connection', (conn) => {
        if (this.connections.size >= MAX_PLAYERS - 1) {
          conn.on('open', () => {
            conn.send({ type: 'error', message: 'Room is full (max 4 players).' });
            setTimeout(() => conn.close(), 200);
          });
          return;
        }

        const slotIndex = this._nextSlotIndex();
        const assignedId = 'p' + (slotIndex + 1);
        const color = PLAYER_COLORS[slotIndex % PLAYER_COLORS.length];

        conn.on('data', (data) => {
          if (!data || typeof data !== 'object') return;
          if (data.type === 'join') {
            const name = String(data.name || 'Player ' + (slotIndex + 1)).slice(0, 14);
            this.connections.set(conn.peer, { conn, playerId: assignedId, name, color });
            if (this.callbacks.onPlayerJoin) {
              this.callbacks.onPlayerJoin({ id: assignedId, name, color, conn });
            }
          } else if (data.type === 'input') {
            const entry = this.connections.get(conn.peer);
            if (entry && this.callbacks.onPlayerInput) {
              this.callbacks.onPlayerInput(entry.playerId, data.input);
            }
          }
        });

        conn.on('close', () => {
          const entry = this.connections.get(conn.peer);
          if (entry) {
            this.connections.delete(conn.peer);
            if (this.callbacks.onPlayerLeave) {
              this.callbacks.onPlayerLeave(entry.playerId);
            }
          }
        });
      });

      this.peer.on('error', (err) => {
        if (this.callbacks.onError) {
          this.callbacks.onError(err.message || 'PeerJS host error');
        }
      });
    }

    _nextSlotIndex() {
      const used = new Set(['p1']);
      for (const entry of this.connections.values()) {
        used.add(entry.playerId);
      }
      for (let i = 1; i < MAX_PLAYERS; i++) {
        if (!used.has('p' + (i + 1))) return i;
      }
      return 1;
    }

    joinRoom(code, playerName, callbacks = {}) {
      this.disconnect();
      this.role = 'client';
      this.roomCode = String(code || '').trim().toUpperCase();
      this.callbacks = callbacks;

      this.peer = new Peer(peerOptions());

      this.peer.on('open', () => {
        const conn = this.peer.connect(PEER_PREFIX + this.roomCode, { reliable: false });
        this.hostConn = conn;

        const timeout = setTimeout(() => {
          if (!this.localId && this.callbacks.onError) {
            this.callbacks.onError('Could not connect to room ' + this.roomCode + '. Check the code and try again.');
          }
        }, 10000);

        conn.on('open', () => {
          conn.send({ type: 'join', name: playerName || 'Player' });
        });

        conn.on('data', (data) => {
          if (!data || typeof data !== 'object') return;
          if (data.type === 'welcome') {
            clearTimeout(timeout);
            this.localId = data.playerId;
            if (this.callbacks.onWelcome) this.callbacks.onWelcome(data);
          } else if (data.type === 'state') {
            if (this.callbacks.onState) this.callbacks.onState(data.state);
          } else if (data.type === 'start') {
            if (this.callbacks.onStart) this.callbacks.onStart(data);
          } else if (data.type === 'error') {
            clearTimeout(timeout);
            if (this.callbacks.onError) this.callbacks.onError(data.message);
          }
        });

        conn.on('close', () => {
          clearTimeout(timeout);
          if (this.callbacks.onHostDisconnect) this.callbacks.onHostDisconnect();
        });
      });

      this.peer.on('error', (err) => {
        if (this.callbacks.onError) {
          this.callbacks.onError(err.message || 'PeerJS connection error');
        }
      });
    }

    sendTo(conn, msg) {
      if (conn && conn.open) {
        conn.send(msg);
      }
    }

    broadcast(msg) {
      for (const entry of this.connections.values()) {
        if (entry.conn && entry.conn.open) {
          entry.conn.send(msg);
        }
      }
    }

    sendInput(input) {
      if (this.hostConn && this.hostConn.open) {
        this.hostConn.send({ type: 'input', input });
      }
    }

    disconnect() {
      if (this.hostConn) {
        try { this.hostConn.close(); } catch (_) {}
        this.hostConn = null;
      }
      for (const entry of this.connections.values()) {
        try { entry.conn.close(); } catch (_) {}
      }
      this.connections.clear();
      if (this.peer) {
        try { this.peer.destroy(); } catch (_) {}
        this.peer = null;
      }
      this.role = null;
      this.roomCode = null;
      this.localId = null;
    }
  }

  window.TankNet = new TankNet();
  window.PLAYER_COLORS = PLAYER_COLORS;
})();
