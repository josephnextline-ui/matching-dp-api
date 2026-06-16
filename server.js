// PFP Pairs API — JSON files stored in a GitHub repo.
// owner_messages.json: owner edits directly on github.com (triggers Render redeploy).
// user_messages.json:  API writes via GitHub Contents API with [skip render] in the commit.

const express = require('express');
const path = require('path');
const fs = require('fs');

// ---------- Config ----------
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';
const TOTAL_PAIRS = 36;

const PUBLIC_BASE = (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');

const GH_OWNER  = process.env.GITHUB_OWNER;
const GH_REPO   = process.env.GITHUB_REPO;
const GH_BRANCH = process.env.GITHUB_BRANCH || 'main';
const GH_TOKEN  = process.env.GITHUB_TOKEN;

const OWNER_PATH = 'data/owner_messages.json';
const USER_PATH  = 'data/user_messages.json';

const REFRESH_MS = parseInt(process.env.REFRESH_MS || '60000', 10); // re-fetch from GitHub every 60s

// ---------- App ----------
const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '32kb' }));

// CORS — open
// CORS — credentialed, echoes Origin
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// Static images
app.use('/images', express.static(path.join(__dirname, 'public', 'images'), {
  maxAge: '7d',
  setHeaders: (res) => res.setHeader('Cache-Control', 'public, max-age=604800')
}));

// ---------- State ----------
let ownerMessages = {};
let userMessages  = {};
let userFileSha   = null;     // GitHub file sha (needed to PUT updates)
let lastRefresh   = 0;

// ---------- GitHub helpers ----------
const GH_API = 'https://api.github.com';

function ghHeaders() {
  const h = {
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'pfp-pairs-api'
  };
  if (GH_TOKEN) h['Authorization'] = `Bearer ${GH_TOKEN}`;
  return h;
}

async function ghGetFile(filePath) {
  if (!GH_OWNER || !GH_REPO) return { content: null, sha: null };
  const url = `${GH_API}/repos/${GH_OWNER}/${GH_REPO}/contents/${encodeURIComponent(filePath)}?ref=${encodeURIComponent(GH_BRANCH)}`;
  const res = await fetch(url, { headers: ghHeaders() });
  if (res.status === 404) return { content: null, sha: null };
  if (!res.ok) throw new Error(`GitHub GET ${filePath} failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  const content = Buffer.from(data.content || '', data.encoding || 'base64').toString('utf-8');
  return { content, sha: data.sha };
}

async function ghPutFile(filePath, contentString, sha, message) {
  if (!GH_TOKEN) throw new Error('GITHUB_TOKEN not set — writes disabled');
  const url = `${GH_API}/repos/${GH_OWNER}/${GH_REPO}/contents/${encodeURIComponent(filePath)}`;
  const body = {
    message: `${message} [skip render] [skip ci]`,
    content: Buffer.from(contentString, 'utf-8').toString('base64'),
    branch: GH_BRANCH
  };
  if (sha) body.sha = sha;
  const res = await fetch(url, {
    method: 'PUT',
    headers: { ...ghHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`GitHub PUT ${filePath} failed: ${res.status} ${await res.text()}`);
  return (await res.json()).content;
}

// ---------- Loaders ----------
function readLocalJson(relPath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, relPath), 'utf-8'));
  } catch {
    return fallback;
  }
}

async function loadAll(force = false) {
  const now = Date.now();
  if (!force && now - lastRefresh < REFRESH_MS) return;
  lastRefresh = now;

  // Owner messages: prefer GitHub (so manual edits show without redeploy too),
  // fall back to the local bundled file.
  try {
    const { content } = await ghGetFile(OWNER_PATH);
    ownerMessages = content ? JSON.parse(content) : readLocalJson(OWNER_PATH, {});
  } catch (e) {
    console.warn('owner load via GitHub failed, using local file:', e.message);
    ownerMessages = readLocalJson(OWNER_PATH, {});
  }

  // User messages: GitHub is the source of truth.
  try {
    const { content, sha } = await ghGetFile(USER_PATH);
    userMessages = content ? JSON.parse(content) : {};
    userFileSha  = sha;
  } catch (e) {
    console.warn('user load via GitHub failed, starting empty:', e.message);
    userMessages = {};
    userFileSha  = null;
  }
}

async function saveUserMessages(commitMsg) {
  const json = JSON.stringify(userMessages, null, 2) + '\n';
  const result = await ghPutFile(USER_PATH, json, userFileSha, commitMsg);
  userFileSha = result.sha;
}

// ---------- Routes ----------
function publicBase(req) {
  if (PUBLIC_BASE) return PUBLIC_BASE;
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
  const host  = (req.get('x-forwarded-host')  || req.get('host')).split(',')[0].trim();
  return `${proto}://${host}`;
}

function validId(raw) {
  const id = parseInt(raw, 10);
  return Number.isInteger(id) && id >= 1 && id <= TOTAL_PAIRS ? id : null;
}

function buildPair(id, req) {
  const base = publicBase(req);
  const u = userMessages[String(id)] || null;
  return {
    id,
    owner_message: ownerMessages[String(id)] || null,
    user_message: u ? u.message : null,
    user_message_updated_at: u ? u.updated_at : null,
    female: { url: `${base}/images/pair${id}_f.jpg`, role: 'female' },
    male:   { url: `${base}/images/pair${id}_m.jpg`, role: 'male' }
  };
}

async function ensureFresh(req, res, next) {
  try { await loadAll(false); next(); }
  catch (e) { next(e); }
}

app.get('/pair', ensureFresh, (req, res) => {
  const id = validId(req.query.id);
  if (!id) return res.status(400).json({ error: `id must be 1..${TOTAL_PAIRS}` });
  res.json(buildPair(id, req));
});

app.get('/pairs', ensureFresh, (req, res) => {
  const out = [];
  for (let i = 1; i <= TOTAL_PAIRS; i++) out.push(buildPair(i, req));
  res.json({ total: TOTAL_PAIRS, pairs: out });
});

app.get('/random', ensureFresh, (req, res) => {
  const id = Math.floor(Math.random() * TOTAL_PAIRS) + 1;
  res.json(buildPair(id, req));
});

async function handleWrite(req, res, next) {
  try {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({ error: `id must be 1..${TOTAL_PAIRS}` });
    const message = (req.body && typeof req.body.message === 'string') ? req.body.message.trim() : '';
    if (!message)                  return res.status(400).json({ error: 'message (string) is required' });
    if (message.length > 2000)     return res.status(400).json({ error: 'message too long (max 2000 chars)' });

    await loadAll(true); // make sure we have the freshest sha
    userMessages[String(id)] = { message, updated_at: new Date().toISOString() };
    await saveUserMessages(`user_message: pair ${id} updated`);

    res.json(buildPair(id, req));
  } catch (e) { next(e); }
}
app.post('/pair/:id/message', handleWrite);
app.put('/pair/:id/message',  handleWrite);

app.delete('/pair/:id/message', async (req, res, next) => {
  try {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({ error: `id must be 1..${TOTAL_PAIRS}` });
    await loadAll(true);
    delete userMessages[String(id)];
    await saveUserMessages(`user_message: pair ${id} cleared`);
    res.json(buildPair(id, req));
  } catch (e) { next(e); }
});

// Force refresh from GitHub (handy after editing owner_messages.json on github.com)
app.post('/admin/refresh', async (req, res, next) => {
  try { await loadAll(true); res.json({ ok: true, refreshed_at: new Date().toISOString() }); }
  catch (e) { next(e); }
});

app.get('/health', (req, res) => {
  res.json({
    ok: true,
    github_configured: !!(GH_OWNER && GH_REPO && GH_TOKEN),
    cache_age_ms: Date.now() - lastRefresh
  });
});

app.get('/', (req, res) => {
  const base = publicBase(req);
  res.type('html').send(`<!doctype html>
<html><head><meta charset="utf-8"><title>Matching PFP Pairs API</title>
<style>
  body{font-family:ui-sans-serif,system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#222;line-height:1.55}
  code{background:#f3f3f3;padding:2px 6px;border-radius:4px}
  pre{background:#0e1116;color:#e6edf3;padding:16px;border-radius:8px;overflow:auto}
  .pill{display:inline-block;background:#ffe1ec;color:#b30059;padding:2px 10px;border-radius:999px;font-size:12px;margin-left:6px}
  h3{margin-top:28px}
  a{color:#b30059}
</style></head>
<body>
<h1>Matching PFP Pairs API <span class="pill">${TOTAL_PAIRS} pairs</span></h1>
<p>Two message blocks per pair:</p>
<ul>
  <li><b>owner_message</b> — edited by you directly in <code>data/owner_messages.json</code> on GitHub.</li>
  <li><b>user_message</b> — written by your frontend via <code>POST /pair/:id/message</code>; persisted in <code>data/user_messages.json</code>.</li>
</ul>

<h3>Read</h3>
<pre>GET /pair?id=1..${TOTAL_PAIRS}
GET /random
GET /pairs
GET /health</pre>

<h3>Write</h3>
<pre>POST /pair/:id/message
Content-Type: application/json

{ "message": "your text here" }</pre>
<p>Also: <code>PUT /pair/:id/message</code>, <code>DELETE /pair/:id/message</code>, <code>POST /admin/refresh</code>.</p>

<h3>fetch() snippet</h3>
<pre>// read
const r = await fetch('${base}/pair?id=7').then(r => r.json());

// write
await fetch('${base}/pair/7/message', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ message: 'hello world' })
});</pre>

<p>Try: <a href="/pair?id=1">/pair?id=1</a> &middot; <a href="/random">/random</a> &middot; <a href="/pairs">/pairs</a></p>
</body></html>`);
});

// Error handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'internal_error', detail: err.message });
});

// ---------- Boot ----------
(async () => {
  try { await loadAll(true); }
  catch (e) { console.warn('initial load failed (continuing):', e.message); }

  app.listen(PORT, HOST, () => {
    console.log(`pfp-pairs-api on http://${HOST}:${PORT}`);
    console.log('GitHub configured:', !!(GH_OWNER && GH_REPO && GH_TOKEN));
  });
})();
