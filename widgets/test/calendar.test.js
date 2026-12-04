import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCalendar, mergeDays } from '../src/compute.js';
import { render } from '../src/glass.js';
import { assertWellFormed } from './helpers.js';

const NOW = new Date('2026-12-03T12:00:00Z');

test('calendario: suma GitHub y Forgejo, maximo por dia (sin duplicar)', () => {
  const github = [{ date: '2026-12-01', count: 2 }, { date: '2026-11-30', count: 1 }];
  const forgejo = [{ date: '2026-12-01', count: 5 }, { date: '2026-11-27', count: 3 }];
  assert.deepEqual(mergeDays(github, forgejo), [
    { date: '2026-11-27', count: 3 },
    { date: '2026-11-30', count: 1 },
    { date: '2026-12-01', count: 5 }
  ]);
  assert.deepEqual(mergeDays(undefined, [{ date: 'basura', count: 4 }, null]), []);
});

test('calendario: genera 12 meses en semanas y el total coincide', () => {
  const cal = computeCalendar([{ date: '2026-11-27', count: 3 }, { date: '2026-11-28', count: 1 }], { now: NOW });
  assert.equal(cal.total, 4);
  assert.equal(cal.to, '2026-12-03');
  assert.ok(cal.cells.length >= 52 && cal.cells.length <= 54);
  assert.ok(cal.cells.every((w) => w.length === 7));
  const day = cal.cells.flat().find((d) => d && d.date === '2026-11-27');
  assert.equal(day.count, 3);
  assert.ok(day.level > 0);
});

test('widget de calendario: pinta los cuadritos de XCL en escritorio y movil', () => {
  const cal = computeCalendar([{ date: '2026-11-27', count: 7 }], { now: NOW });
  const data = { now: NOW.toISOString(), calendar: { total: cal.total, from: cal.from, to: cal.to, weeks: cal.cells } };
  for (const theme of ['dark', 'light']) {
    const desk = render('calendar', data, theme);
    const mob = render('calendar', data, theme, { mobile: true });
    assertWellFormed(desk);
    assertWellFormed(mob);
    assert.match(desk, /Contribution Calendar/);
    assert.match(mob, /Contribution Calendar/);
    // el dia de XCL tiene su nivel y no queda como celda vacia
    assert.match(desk, new RegExp(`fill="${theme === 'dark' ? '#b49cff' : '#7a55e0'}"`));
    assert.match(mob, /contributions from GitHub and git\.xcl\.st/);
  }
});
