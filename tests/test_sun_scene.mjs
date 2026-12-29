import test from 'node:test';
import assert from 'node:assert/strict';
import {litShare, sceneRow, sunAt} from '../public/jamsilsari/js/sunScene.mjs';

const box = (h, x1, y1, x2, y2) => [h, [x1, y1, x2, y1, x2, y2, x1, y2]];
const target = box(9, -6, -4, 6, 4);
const south = {b: [target], wall: [-6, -4, 6, -4], z: [3, 6], dir: '남향'};
const winter = '12/22';
// Solar noon (~12:30 KST), not 12:00 KST, at longitude 127.10°E.
const noon = 750;

test('winter solar noon altitude and azimuth, plus morning and afternoon bearings', () => {
  const degrees = rad => rad * 180 / Math.PI;
  const {alt, azi} = sunAt(winter, noon);
  assert.ok(Math.abs(degrees(alt) - 29.06) < .15);
  assert.ok(Math.abs(degrees(azi) - 180) < 1);
  assert.ok(sunAt(winter, 600).azi < Math.PI);
  assert.ok(sunAt(winter, 900).azi > Math.PI);
  assert.equal(sunAt('2/30', noon), null);
  assert.equal(sunAt(winter, NaN), null);
});

test('open south face gets sun above 3°, north face stays shaded in winter', () => {
  assert.equal(litShare(south, winter, noon), 1);
  assert.equal(litShare(south, winter, 450), 0);
  const north = {...south, wall: [6, 4, -6, 4], dir: '북향'};
  for (let m = 0; m < 1440; m += 10) assert.equal(litShare(north, winter, m), 0);
  const [h, flat] = target;
  const clockwise = [...Array.from({length: 4}, (_, i) => flat.slice(i * 2, i * 2 + 2)).reverse().flat(), -6, 4];
  assert.equal(litShare({...south, b: [[h, clockwise]], wall: [6, -4, -6, -4]}, winter, noon), 1);
});

test('a tall building shades the wall, a low distant building does not', () => {
  const withBox = (...args) => ({...south, b: [target, box(...args)]});
  assert.equal(litShare(withBox(30, -8, -14, 8, -8), winter, noon), 0);
  assert.equal(litShare(withBox(5, -8, -32, 8, -28), winter, noon), 1);
  assert.equal(litShare(withBox(30, -8, -14, 0, -8), winter, noon), .5);
  assert.equal(litShare(withBox(30, -8, 8, 8, 14), winter, noon), 1);
});

test('sceneRow admits at most 60 buildings and rejects malformed or extra fields', () => {
  assert.equal(sceneRow(south), south);
  const sixty = {...south, b: Array.from({length: 60}, (_, i) => i ? box(6, 10 * i, 10, 10 * i + 4, 14) : target)};
  assert.equal(sceneRow(sixty), sixty);
  for (const bad of [null, [], {}, {...south, extra: 0}, {...south, dir: '북'}, {...south, dir: ['남향']},
    {...south, b: []}, {...south, b: [...sixty.b, target]}, {...south, b: [[NaN, target[1]]]},
    {...south, b: [['9', target[1]]]}, {...south, b: [[9, [0, 0, 1, 1, 2, 2]]]},
    {...south, b: [[9, [0, 0, 1, 1, Infinity, 2]]]}, {...south, b: [[9, new Array(8)]]},
    {...south, z: [3, 10]}, {...south, z: [3.1, 6]}, {...south, z: [3, '6']},
    {...south, wall: [-6, -4, 6, 4]}, {...south, wall: [NaN, -4, 6, -4]}, {...south, wall: [-6, -4, -6, -4]},
  ]) assert.equal(sceneRow(bad), null);
});
