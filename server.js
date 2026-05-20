require('dotenv').config();
const express = require('express');
const path = require('path');
const http = require('http');
const { WebSocketServer } = require('ws');
const app = express();
const server = http.createServer(app);

// WebSocket server for Playwright worker
const wss = new WebSocketServer({ server, path: '/ws' });
let workerSocket = null;
const pendingRequests = {};
let reqIdCounter = 0;

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const token = url.searchParams.get('token');
  if (token !== process.env.WORKER_SECRET) {
    ws.close(4001, 'Unauthorized');
    return;
  }
  console.log('[WS] Worker connected');
  workerSocket = ws;

  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data);
      if (msg.reqId && pendingRequests[msg.reqId]) {
        pendingRequests[msg.reqId](msg);
        delete pendingRequests[msg.reqId];
      }
    } catch (e) {}
  });

  ws.on('close', () => {
    console.log('[WS] Worker disconnected');
    workerSocket = null;
  });

  ws.on('error', () => { workerSocket = null; });
});

// Helper: send command to worker and wait for response
function sendToWorker(action, payload, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    if (!workerSocket || workerSocket.readyState !== 1) {
      return reject(new Error('Worker not connected'));
    }
    const reqId = String(++reqIdCounter);
    const timer = setTimeout(() => {
      delete pendingRequests[reqId];
      reject(new Error('Worker timeout'));
    }, timeoutMs);
    pendingRequests[reqId] = (msg) => {
      clearTimeout(timer);
      resolve(msg);
    };
    workerSocket.send(JSON.stringify({ reqId, action, ...payload }));
  });
}

// Make sendToWorker available to controllers
app.locals.sendToWorker = sendToWorker;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Static assets
app.use(express.static(path.join(__dirname, 'public')));

// Session for dblogin
const session = require('express-session');
app.use(session({
  secret: process.env.SESSION_SECRET || 'fallback-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 4 * 60 * 1000 }
}));

// Routes
app.use('/', require('./routes/auth'));

const PORT = process.env.PORT || 3007;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
