// Mantiene widgets/forgejo-snapshot.json al día leyendo la API de Forgejo (XCL ya no está en GitHub).
// Lo corre la Action antes de generar los SVG. Sin FORGEJO_TOKEN no toca nada y se usa el snapshot versionado.
// Cuenta PRs y stars del repo (por cuenta) y commits por email desde la migración: los anteriores ya los cuenta GitHub.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SNAPSHOT = path.join(here, '..', 'forgejo-snapshot.json');
// Antes de esta fecha los commits se hicieron en GitHub y ya están en el contador de GitHub.
export const SINCE = '2026-11-27T00:00:00Z';

const isCount = (n) => Number.isInteger(n) && n >= 0;

export async function collectForgejo({ base, apiBase, owner, name, user, emails = [], since = SINCE, token, fetchImpl = fetch, log = () => {} }) {
  const api = `${String(apiBase || base).replace(/\/+$/, '')}/api/v1`;
  const get = async (p) => {
    const res = await fetchImpl(`${api}${p}`, { headers: { accept: 'application/json', authorization: `token ${token}` } });
    if (!res.ok) throw new Error(`${p}: HTTP ${res.status}`);
    return res;
  };
  const repo = await (await get(`/repos/${owner}/${name}`)).json();
  if (!isCount(repo?.stars_count)) throw new Error('stars_count ausente');

  const prs = [];
  for (let page = 1; page <= 10; page++) {
    const res = await get(`/repos/${owner}/${name}/issues?state=all&type=pullrequests&created_by=${encodeURIComponent(user)}&limit=50&page=${page}`);
    const list = await res.json();
    if (!Array.isArray(list)) throw new Error('lista de PRs inesperada');
    for (const it of list) {
      if (!it?.pull_request) continue;
      if (String(it.user?.login || '').toLowerCase() !== String(user).toLowerCase()) continue;
      prs.push({ number: it.number, title: String(it.title || '').slice(0, 200), merged: it.pull_request.merged === true, at: it.created_at });
    }
    if (list.length < 50) break;
  }
  const merged = prs.filter((p) => p.merged).length;
  const recent = prs.filter((p) => p.merged).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 3)
    .map((p) => ({ n: p.number, title: p.title, state: 'merged', at: p.at }));

  const listEmails = (emails || []).map((e) => String(e).toLowerCase());
  const wanted = new Set(listEmails);
  const byEmail = Object.fromEntries(listEmails.map((e) => [e, 0]));
  const byDay = new Map();
  for (let page = 1; page <= 20; page++) {
    const res = await get(`/repos/${owner}/${name}/commits?since=${encodeURIComponent(since)}&limit=50&page=${page}`);
    const list = await res.json();
    if (!Array.isArray(list)) throw new Error('lista de commits inesperada');
    for (const c of list) {
      const email = String(c?.commit?.author?.email || '').toLowerCase();
      if (!wanted.has(email) || byEmail[email] === undefined) continue;
      byEmail[email] += 1;
      const date = String(c?.commit?.author?.date || c?.commit?.committer?.date || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) byDay.set(date, (byDay.get(date) || 0) + 1);
    }
    const oldest = list.at(-1)?.commit?.author?.date;
    if (list.length < 50 || (oldest && oldest < since)) break;
  }
  log(`[forgejo] ${owner}/${name}: ${repo.stars_count} stars, ${prs.length} PRs (${merged} merged), commits ${Object.values(byEmail).reduce((a, b) => a + b, 0)}`);

  return {
    source: `${String(base).replace(/\/+$/, '')}/${owner}/${name}`,
    fetchedAt: new Date().toISOString(),
    emails,
    commits: { window: `desde ${since.slice(0, 10)}`, byEmail, fetchedAt: new Date().toISOString() },
    days: [...byDay].sort(([a], [b]) => a.localeCompare(b)),
    repos: [{ owner, name, url: `${String(base).replace(/\/+$/, '')}/${owner}/${name}`, stars: repo.stars_count, total: prs.length, merged, open: prs.length - merged, closed: 0, recent }]
  };
}

// XCL vive en dos lugares: lo que quedó en GitHub (repo bloqueado, HTTP 451) y lo nuevo en Forgejo. Lo de GitHub es un
// valor congelado (`github`, versionado en el snapshot) y a eso se SUMA lo que lee la API de Forgejo; así leer Forgejo
// nunca pisa las PRs y estrellas de la etapa GitHub. También se conservan el avatar y los últimos títulos.
export function fusionarConBase(prev, live) {
  if (!prev) return live;
  const base = prev.github || { stars: prev.stars || 0, total: prev.total || 0, merged: prev.merged || 0, open: prev.open || 0, closed: prev.closed || 0 };
  const recent = [...(live.recent || []), ...(prev.recent || [])]
    .filter((p, i, all) => all.findIndex((q) => q.n === p.n) === i)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, 3);
  return {
    ...live,
    stars: base.stars + live.stars,
    total: base.total + live.total,
    merged: base.merged + live.merged,
    open: base.open + (live.open || 0),
    closed: base.closed + (live.closed || 0),
    github: base,
    recent,
    avatarDataUri: prev.avatarDataUri ?? live.avatarDataUri
  };
}

export async function main({ env = process.env, log = console.log, fetchImpl = fetch } = {}) {
  const token = env.FORGEJO_TOKEN;
  if (!token) return log('[forgejo] sin FORGEJO_TOKEN: se usa el snapshot versionado');
  let prev = {};
  try {
    prev = JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8'));
  } catch {}
  const base = env.FORGEJO_BASE || 'https://git.xcl.st';
  const apiBase = env.FORGEJO_API || base;
  const [owner, name] = String(env.FORGEJO_REPO || 'xcl/xcl').split('/');
  try {
    const snap = await collectForgejo({ base, apiBase, owner, name, user: env.FORGEJO_USER || 'gefydev', emails: prev.emails || [], since: prev.since || SINCE, token, fetchImpl, log });
    const repos = (snap.repos || []).map((r) => fusionarConBase((prev.repos || []).find((p) => p.owner === r.owner && p.name === r.name), r));
    fs.writeFileSync(SNAPSHOT, `${JSON.stringify({ ...prev, ...snap, repos }, null, 2)}\n`);
  } catch (error) {
    log(`[forgejo] no se pudo actualizar (${error.message}): se usa el snapshot versionado`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main();
