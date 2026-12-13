import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildSingle } from '../ui/js/builder/engine/single.js';
import { expand, fromWorkout, newBlock, stats, variants, weeklyHours } from '../ui/js/builder/model.js';
import { isTestWorkout } from '../ui/js/tests.js';

const data = JSON.parse(readFileSync(new URL('../ui/js/builder/engine/data.json', import.meta.url)));

test('all categories fit each selectable duration, including short slots', () => {
  for (const category of ['auto','recovery','endurance','tempo','sweetspot','threshold','vo2max','anaerobic','sprint']) {
    for (let durMin = 30; durMin <= 180; durMin += 5) {
      const results = variants(buildSingle({ category, durMin, ftp: 280, weight: 72, seed: 1 }, data));
      assert.ok(results.length && results.length <= 3);
      for (const r of results) assert.equal(r.w.duration, durMin * 60, category + ' ' + durMin);
      if (category === 'recovery') assert.equal(results.length, 1);
    }
  }
});

test('one-level groups retain offsets and cues, invalid targets and repeats block saving', () => {
  const b = newBlock('intervals');
  b.steps[0].texts.push({ t: 12, msg: 'hold' });
  const w = expand([b]);
  assert.equal(w.duration, 900);
  assert.equal(w.segments[2].start, 300);
  assert.equal(w.segments[2].texts[0].t, 12);
  for (const repeat of [0, -1, 1.5, 1000, 1001]) assert.equal(expand([{ ...b, repeat }]), null);
  b.steps[0].p0 = 5.1;
  assert.equal(expand([b]), null);
  b.steps[0].p0 = b.steps[0].p1;
  b.steps[0].duration = 12;
  assert.equal(expand([b]), null);
});

test('existing intervals with distinct messages stay distinct when copied', () => {
  const segments = expand([newBlock('intervals')]).segments.map((s, i) =>
    ({ ...s, type: i % 2 ? 'off' : 'on', idx: 1, rep: 1 + Math.floor(i / 2), reps: 3, texts: [] }));
  assert.equal(fromWorkout({ segments }).length, 1);
  segments[4].texts.push({ t: 0, msg: 'Last!' });
  const copy = expand(fromWorkout({ segments }));
  assert.equal(copy.duration, 900);
  assert.deepEqual(copy.segments.map((s) => s.texts), segments.map((s) => s.texts));
});

test('power uses the current FTP and history counts actual seconds in six weeks', () => {
  const w = expand([newBlock('steady')]);
  assert.deepEqual(stats(w, 200), { avg: 150, peak: 150, np: 150, kj: 45, tss: 5, intensity: .75 });
  const now = Date.parse('2026-03-01T12:00Z');
  assert.equal(weeklyHours([], now), null);
  assert.equal(weeklyHours([{ at:'2026-02-25', doneDuration:21600, completed:false }, { at:'2025-03-01', doneDuration:36000 }], now), 1);
  assert.equal(isTestWorkout({ built: true, name: 'FTP Test', title: 'Ramp Test' }), false);
});
