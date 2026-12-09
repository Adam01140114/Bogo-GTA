/**
 * SQUIRREL HEIST - GAME SERVER
 * ============================
 *
 * Serves the game and its two-player rooms. One page makes a room (it gets a 4-letter
 * code), the other joins it with the code, and this server passes their messages back
 * and forth. The page that made the room runs the world (index.html: "online").
 *
 * Run: npm start  (PORT, default 7070, for this computer and its Wi-Fi).
 */

const express = require('express');
const http = require('http');
const os = require('os');
const path = require('path');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 7070;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';   // no I or O: easy to read out loud

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 64 * 1024 });

app.get(['/', '/index.html'], (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(__dirname, 'index.html'));
});
// the game's modules (js/art.js, js/city.js...) and nothing else from this folder
app.use('/js', express.static(path.join(__dirname, 'js'), { maxAge: 0 }));
app.get('/health', (req, res) => res.send('ok'));

/** room code -> [socket id of the room's maker, socket id of the one who joined] */
const rooms = new Map();

function newCode() {
    for (;;) {
        let code = '';
        for (let i = 0; i < 4; i++) code += LETTERS[Math.floor(Math.random() * LETTERS.length)];
        if (!rooms.has(code)) return code;
    }
}

function leave(socket) {
    const code = socket.data.code;
    if (!code) return;
    socket.data.code = null;
    socket.leave(code);
    const room = rooms.get(code);
    if (!room) return;
    const i = room.indexOf(socket.id);
    if (i >= 0) room[i] = null;
    if (room.every(id => !id)) rooms.delete(code);
    else socket.to(code).emit('peer', { here: false });
}

io.on('connection', (socket) => {
    // Make a room; the answer is its code
    socket.on('create', (_, ack) => {
        if (typeof ack !== 'function') return;
        leave(socket);
        const code = newCode();
        rooms.set(code, [socket.id, null]);
        socket.data.code = code;
        socket.join(code);
        ack({ code, slot: 0 });
    });

    // Join a room by its code; the one already there hears about it
    socket.on('join', (payload, ack) => {
        if (typeof ack !== 'function') return;
        const code = String((payload && payload.code) || '').toUpperCase();
        const room = rooms.get(code);
        if (!room) return ack({ err: 'none' });
        const slot = room.indexOf(null);
        if (slot < 0) return ack({ err: 'full' });
        leave(socket);
        room[slot] = socket.id;
        socket.data.code = code;
        socket.join(code);
        socket.to(code).emit('peer', { here: true });
        ack({ ok: true, slot });
    });

    // Anything a page sends goes to the other page in its room
    socket.on('msg', (m) => {
        const code = socket.data.code;
        if (!code || !m || typeof m !== 'object') return;
        socket.to(code).emit('msg', m);
    });

    socket.on('leave', () => leave(socket));
    socket.on('disconnect', () => leave(socket));
});

// Addresses a phone on the same Wi-Fi can reach this computer at
function lanUrls() {
    const urls = [];
    for (const list of Object.values(os.networkInterfaces())) {
        for (const a of list || []) {
            const family = typeof a.family === 'string' ? a.family : `IPv${a.family}`;
            if (family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) urls.push(`http://${a.address}:${PORT}`);
        }
    }
    return urls;
}

server.listen(PORT, () => {
    console.log(`Squirrel Heist running on http://localhost:${PORT}`);
    for (const url of lanUrls()) console.log(`  on your Wi-Fi: ${url}`);
});
