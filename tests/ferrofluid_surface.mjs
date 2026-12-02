import assert from 'node:assert/strict';
import {SurfaceFlow, flowCols, flowRows} from '../apps/ferrofluid/src/surface-flow.mjs';

const surface = new SurfaceFlow();
const rest = {life: 1, angle: 0, viscosity: .5, dance: []};
surface.step(rest, 1/60);
assert.equal(Math.max(...surface.height), 0);
surface.step({...rest, tap: 1}, 1/60);
const strong = Math.max(...surface.crest);
assert(strong > .3, 'A silent manual strike launches a crest');
function crestRadius() {
  const at = surface.crest.indexOf(Math.max(...surface.crest));
  const u = at % flowCols / (flowCols - 1);
  const v = Math.floor(at / flowCols) / (flowRows - 1);
  return Math.hypot(u - surface.origin, .75 * (v - surface.originY));
}
const initialRadius = crestRadius();
for (let i = 0; i < 9; i++) surface.step(rest, 1/60);
assert(crestRadius() > initialRadius + .10, 'Pressure travels away from the hit point');
assert(Math.max(...surface.height) > .003, 'The crest displaces the material');
for (let i = 0; i < 150; i++) surface.step(rest, 1/60);
assert.equal(Math.max(...surface.crest), 0, 'The strike dissipates');
assert(Math.max(...surface.height.map(Math.abs)) < .01, 'The raised oil drains back');
