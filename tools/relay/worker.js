/* Landlord bug-report relay: a Cloudflare Worker (not part of the app).
   The app POSTs {code, note, ver, game, play}; this saves it as bug-reports/<date>-g<game>-p<play>-<rand>.txt in the repo.
   The GitHub key lives only here, as the Worker secret GITHUB_TOKEN (fine-grained: Contents read/write on chanmeister/landlord). */
const REPO = 'chanmeister/landlord';
const BRANCH = 'main';
const DIR = 'bug-reports';
const PER_DAY = 20; // most reports saved per day (UTC), for everyone together
const ORIGINS = ['https://chanmeister.github.io', 'https://sydneylandlords.com', 'https://www.sydneylandlords.com'];

const cors = origin => ({
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin',
});

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    if (!ORIGINS.includes(origin)) return new Response('Not allowed', { status: 403 });
    const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors(origin), 'Content-Type': 'application/json' } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (req.method !== 'POST') return reply(405, { error: 'POST only' });
    if (!env.GITHUB_TOKEN) return reply(500, { error: 'Relay has no GitHub key yet' });

    let r;
    try { r = JSON.parse(await req.text()); } catch (e) { return reply(400, { error: 'Bad request' }); }
    const code = String(r.code || '').trim();
    const note = String(r.note || '').trim();
    const ver = String(r.ver || '').slice(0, 12).replace(/[^0-9.]/g, '');
    const game = Math.max(0, Math.min(99999, parseInt(r.game, 10) || 0));
    const play = Math.max(0, Math.min(999, parseInt(r.play, 10) || 0));
    if (!/^LL3-[A-Za-z0-9\-.]{20,3000}$/.test(code)) return reply(400, { error: 'Not a game code' });
    if (note.length > 1000) return reply(400, { error: 'Note too long (1000 characters max)' });

    const gh = (path, opt = {}) => fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
      ...opt,
      headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'landlord-bug-relay', 'X-GitHub-Api-Version': '2022-11-28', ...(opt.headers || {}) },
    });

    // Daily cap, counted from the files already saved today (no extra storage needed)
    const day = new Date().toISOString().slice(0, 10);
    const list = await gh(`${DIR}?ref=${BRANCH}`);
    if (list.ok) {
      const files = await list.json();
      if (Array.isArray(files) && files.filter(f => f.name.startsWith(day)).length >= PER_DAY) return reply(429, { error: 'Too many reports today, try tomorrow' });
    } else if (list.status !== 404) return reply(502, { error: 'GitHub error ' + list.status });

    const text = `Landlord bug report (v${ver}, game ${game}, play ${play})\n` + (note ? note + '\n' : '') + code + '\n';
    const rand = Math.random().toString(36).slice(2, 7);
    const name = `${day}-g${game}-p${play}-${rand}.txt`;
    const bytes = new TextEncoder().encode(text);
    let bin = ''; for (const b of bytes) bin += String.fromCharCode(b);
    const put = await gh(`${DIR}/${name}`, {
      method: 'PUT',
      body: JSON.stringify({ message: `Bug report: game ${game}, play ${play}`, content: btoa(bin), branch: BRANCH }),
    });
    if (!put.ok) return reply(502, { error: 'GitHub error ' + put.status });
    return reply(200, { ok: true, file: name });
  },
};
