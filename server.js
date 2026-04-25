const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.static(path.join(__dirname)));

app.get('/', (req, res) => res.redirect('/lobby.html'));
app.get('/lobby', (req, res) => res.redirect('/lobby.html'));
app.get('/map', (req, res) => res.redirect('/map.html'));
app.get('/challenge', (req, res) => res.redirect('/challenge.html'));

// lobby players: id -> { id, name, x, y, z, rotY }
const players = new Map();
// map players: id -> { id, name, x, y, z, rotY }
const mapPlayers = new Map();
// world stakes active in the current match
let worldStakes = [];

// server-authoritative match timers
const CHALLENGE_INTERVAL = 45;
let serverChallengeTimer = CHALLENGE_INTERVAL;
let serverMatchElapsed   = 0;
let serverTimerActive    = false;

setInterval(() => {
  if (!serverTimerActive || mapPlayers.size === 0) return;
  serverMatchElapsed   += 1;
  serverChallengeTimer -= 1;
  io.emit('map_timer_sync', {
    challengeTimer: Math.max(0, serverChallengeTimer),
    matchElapsed:   serverMatchElapsed,
  });
  if (serverChallengeTimer <= 0) {
    io.emit('map_challenge_go');
    serverChallengeTimer = CHALLENGE_INTERVAL;
  }
}, 1000);

io.on('connection', socket => {
  console.log('connect:', socket.id);

  // ── LOBBY ──
  socket.on('join', ({ name }) => {
    const player = { id: socket.id, name, x: 0, y: 0, z: 6, rotY: 0 };
    players.set(socket.id, player);
    socket.emit('player_list', [...players.values()].filter(p => p.id !== socket.id));
    socket.broadcast.emit('player_joined', player);
    io.emit('chat_sys', `${name} joined the lobby`);
  });

  socket.on('move', ({ x, y, z, rotY }) => {
    const p = players.get(socket.id);
    if (!p) return;
    Object.assign(p, { x, y, z, rotY });
    socket.broadcast.emit('player_moved', { id: socket.id, x, y, z, rotY });
  });

  socket.on('chat', ({ text }) => {
    const p = players.get(socket.id);
    if (!p) return;
    io.emit('chat_msg', { id: socket.id, name: p.name, text });
  });

  socket.on('invite', ({ targetId }) => {
    const from = players.get(socket.id);
    if (!from) return;
    io.to(targetId).emit('invite_received', { fromId: socket.id, fromName: from.name });
  });

  socket.on('invite_response', ({ inviterId, accepted }) => {
    const p = players.get(socket.id);
    if (!p) return;
    const ev = accepted ? 'invite_accepted' : 'invite_declined';
    io.to(inviterId).emit(ev, { byId: socket.id, byName: p.name });
    if (accepted) {
      io.to(inviterId).emit('chat_sys', `${p.name} accepted your invite`);
    }
  });

  socket.on('start_game', () => {
    worldStakes          = [];
    serverChallengeTimer = CHALLENGE_INTERVAL;
    serverMatchElapsed   = 0;
    serverTimerActive    = true;
    const p = players.get(socket.id);
    const name = p ? p.name : 'Someone';
    io.emit('chat_sys', `${name} started the game!`);
    io.emit('game_start');
  });

  // ── MAP ──
  socket.on('map_join', ({ name, x, y, z, rotY }) => {
    const p = { id: socket.id, name, x: x||0, y: y||0, z: z||0, rotY: rotY||0 };
    mapPlayers.set(socket.id, p);
    socket.emit('map_player_list', [...mapPlayers.values()].filter(q => q.id !== socket.id));
    socket.broadcast.emit('map_player_joined', p);
    if (worldStakes.length) socket.emit('map_world_stakes', worldStakes);
    socket.emit('map_timer_sync', {
      challengeTimer: Math.max(0, serverChallengeTimer),
      matchElapsed:   serverMatchElapsed,
    });
  });

  socket.on('map_activate_stake', ({ text }) => {
    if (text && !worldStakes.includes(text)) worldStakes.push(text);
    io.emit('map_stake_activated', { text });
  });

  socket.on('map_move', ({ x, y, z, rotY }) => {
    const p = mapPlayers.get(socket.id);
    if (!p) return;
    Object.assign(p, { x, y, z, rotY });
    socket.broadcast.emit('map_player_moved', { id: socket.id, x, y, z, rotY });
  });

  socket.on('map_leave', () => {
    if (mapPlayers.has(socket.id)) {
      mapPlayers.delete(socket.id);
      io.emit('map_player_left', { id: socket.id });
    }
  });

  // ── DISCONNECT ──
  socket.on('disconnect', () => {
    const p = players.get(socket.id);
    if (p) io.emit('chat_sys', `${p.name} left the lobby`);
    players.delete(socket.id);
    io.emit('player_left', { id: socket.id });

    if (mapPlayers.has(socket.id)) {
      mapPlayers.delete(socket.id);
      io.emit('map_player_left', { id: socket.id });
    }

    console.log('disconnect:', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Compound server → http://localhost:${PORT}`));
