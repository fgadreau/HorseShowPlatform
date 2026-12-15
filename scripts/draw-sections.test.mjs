import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignDrawSections, findSectionSpacingConflicts, startedDrawSections, planLateSectionDraws } from '../src/services/drawSections.ts';

const sections = [
  { id: 'first', subtitle: 'A', classIds: ['a'] },
  { id: 'second', subtitle: 'B', classIds: ['b'] },
  { id: 'third', subtitle: 'C', classIds: ['c'] },
];

test('a physical run in multiple classes is assigned once using the first matching section', () => {
  const result = assignDrawSections(sections, [
    { id: 'team-1', classIds: ['c', 'b', 'a'] },
    { id: 'team-2', classIds: ['c', 'b'] },
    { id: 'team-3', classIds: ['c'] },
    { id: 'team-4', classIds: ['unmatched'] },
  ]);
  assert.deepEqual([...result.values()].map(value => value.sectionId), ['first', 'second', 'third', null]);
  assert.equal(result.get('team-4').source, 'unassigned');
});

test('manual overrides win and an explicit unassignment stays unassigned', () => {
  const result = assignDrawSections(sections, [
    { id: 'team-1', classIds: ['a'] },
    { id: 'team-2', classIds: ['a'] },
  ], { 'team-1': 'third', 'team-2': null });
  assert.deepEqual(result.get('team-1'), { sectionId: 'third', source: 'manual' });
  assert.deepEqual(result.get('team-2'), { sectionId: null, source: 'unassigned' });
});

test('reordering sections changes priority without depending on class names', () => {
  const result = assignDrawSections([sections[1], sections[0]], [{ id: 'team', classIds: ['a', 'b'] }]);
  assert.equal(result.get('team').sectionId, 'second');
});

test('invalid section references and duplicate IDs are rejected', () => {
  assert.throws(() => assignDrawSections([sections[0], sections[0]], []), /DRAW_SECTION_DUPLICATE_ID/);
  assert.throws(() => assignDrawSections(sections, [{ id: 'team', classIds: [] }], { team: 'missing' }), /DRAW_SECTION_INVALID_OVERRIDE/);
  assert.throws(() => assignDrawSections(sections, [{ id: 'same', classIds: [] }, { id: 'same', classIds: [] }]), /DRAW_SECTION_DUPLICATE_RUN/);
});

test('rider spacing is checked across the complete section boundary', () => {
  const runs = [
    { id: 'first-section-last', riderId: 'rider-a' },
    { id: 'second-section-first', riderId: 'rider-b' },
    { id: 'second-section-next', riderId: 'rider-a' },
  ];
  assert.deepEqual(findSectionSpacingConflicts(runs, 3), [
    { riderId: 'rider-a', previousRunId: 'first-section-last', runId: 'second-section-next', gap: 2 },
  ]);
  assert.deepEqual(findSectionSpacingConflicts(runs, 2), []);
});

test('a section remains closed once a run starts, including earlier sections', () => {
  const runs = [
    { id: 'one', sectionId: 'a' },
    { id: 'two', sectionId: 'b' },
    { id: 'three', sectionId: 'c' },
  ];
  assert.deepEqual([...startedDrawSections(runs, [], ['two'])], ['a', 'b']);
  assert.deepEqual([...startedDrawSections(runs, ['b'], [])], ['b', 'a']);
  assert.deepEqual([...startedDrawSections(runs, [], [])], []);
});

test('late runs are placed in their section without renumbering published runs', () => {
  const existing = [
    { id: 'one', sectionId: 'first', draw: 1 },
    { id: 'two', sectionId: 'second', draw: 2 },
    { id: 'three', sectionId: 'second', draw: 3 },
    { id: 'four', sectionId: 'third', draw: 4 },
  ];
  const result = planLateSectionDraws(sections, existing, [
    { id: 'late-before', sectionId: 'second', placement: 'negative' },
    { id: 'late-after', sectionId: 'second', placement: 'end' },
  ]);
  assert.deepEqual(result.map((run) => run.id), ['one', 'late-before', 'two', 'three', 'late-after', 'four']);
  for (const run of existing) assert.equal(result.find((item) => item.id === run.id).draw, run.draw);
});

test('a full numbering gap is reported instead of changing existing draw numbers', () => {
  assert.throws(() => planLateSectionDraws(sections, [
    { id: 'one', sectionId: 'first', draw: 1 },
    { id: 'two', sectionId: 'second', draw: 1.01 },
  ], [{ id: 'late', sectionId: 'second', placement: 'negative' }]), /DRAW_SECTION_NO_NUMBERING_SPACE/);
});
