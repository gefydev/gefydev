import test from 'node:test';
import assert from 'node:assert/strict';
import { collectForgejo } from '../scripts/forgejo.mjs';

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const args = { base: 'https://git.xcl.st', owner: 'xcl', name: 'xcl', user: 'gefydev', token: 't' };

test('forgejo: stars, PRs del usuario y commits por email desde la migracion', async () => {
  const emails = ['hi@gefy.dev', '71671650+gefydev@users.noreply.github.com'];
  const fetchImpl = async (url) => {
    if (url.endsWith('/repos/xcl/xcl')) return reply({ stars_count: 8625 });
    if (url.includes('/issues?')) return reply([
      { number: 1, title: 'uno', user: { login: 'gefydev' }, pull_request: { merged: true }, created_at: '2026-12-02T00:00:00Z' },
      { number: 2, title: 'dos', user: { login: 'gefydev' }, pull_request: { merged: false }, created_at: '2026-12-01T00:00:00Z' },
      { number: 3, title: 'ajeno', user: { login: 'otro' }, pull_request: { merged: true }, created_at: '2026-12-01T00:00:00Z' }
    ]);
    if (url.includes('/commits')) return reply([
      { commit: { author: { email: 'hi@gefy.dev', date: '2026-12-02T00:00:00Z' } } },
      { commit: { author: { email: 'HI@GEFY.DEV', date: '2026-12-01T00:00:00Z' } } },
      { commit: { author: { email: 'otro@example.com', date: '2026-12-01T00:00:00Z' } } }
    ]);
    throw new Error(`inesperada ${url}`);
  };
  const s = await collectForgejo({ ...args, emails, fetchImpl });
  assert.equal(s.repos[0].stars, 8625);
  assert.equal(s.repos[0].total, 2);
  assert.equal(s.repos[0].merged, 1);
  assert.deepEqual(s.commits.byEmail, { 'hi@gefy.dev': 2, '71671650+gefydev@users.noreply.github.com': 0 });
  assert.equal(s.repos[0].recent.length, 1);
  assert.deepEqual(s.days, [['2026-12-01', 1], ['2026-12-02', 1]]);
});

test('forgejo: un error de la API corta y no inventa numeros', async () => {
  await assert.rejects(() => collectForgejo({ ...args, emails: [], fetchImpl: async () => reply({ message: 'x' }, 401) }), /401/);
});

test('collectForgejo lee la API desde apiBase y deja base para los links', async () => {
  const urls = [];
  const fetchImpl = async (u) => {
    urls.push(u);
    const body = u.includes('/issues') || u.includes('/commits') ? [] : { stars_count: 1 };
    return { ok: true, status: 200, json: async () => body };
  };
  const snap = await collectForgejo({ ...args, apiBase: 'https://datos.gefy.dev', fetchImpl });
  assert.ok(urls.every((u) => u.startsWith('https://datos.gefy.dev/api/v1/')));
  assert.equal(snap.repos[0].url, 'https://git.xcl.st/xcl/xcl');
});

test('fusionarConBase suma lo de Forgejo a lo congelado de GitHub y conserva avatar y titulos', async () => {
  const { fusionarConBase } = await import('../scripts/forgejo.mjs');
  const prev = { stars: 8625, total: 48, merged: 39, open: 0, closed: 8, avatarDataUri: 'data:x', recent: [{ n: 1, title: 'a', at: '2026-11-25T00:00:00Z' }] };
  const live = { stars: 3, total: 0, merged: 0, open: 0, closed: 0, recent: [] };
  const a = fusionarConBase(prev, live);
  assert.deepEqual([a.stars, a.total, a.merged, a.closed], [8628, 48, 39, 8]);
  assert.equal(a.avatarDataUri, 'data:x');
  assert.equal(a.recent.length, 1);
  // idempotente: correrlo de nuevo sobre el resultado no duplica la base
  const b = fusionarConBase(a, { ...live, stars: 4 });
  assert.deepEqual([b.stars, b.total], [8629, 48]);
  // una PR nueva en Forgejo se suma y aparece primera
  const c = fusionarConBase(prev, { stars: 3, total: 1, merged: 1, open: 0, closed: 0, recent: [{ n: 9, title: 'nueva', at: '2026-12-10T00:00:00Z' }] });
  assert.deepEqual([c.total, c.merged, c.recent[0].n], [49, 40, 9]);
});
