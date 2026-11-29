const {test} = require('node:test');
const assert = require('node:assert/strict');
const {presetTool, presetRequest, presetPlan} = require('../src/camera-preset-policy.cjs');
const {director, directorCamera} = require('../src/director-policy.cjs');

const bin = {min: [-0.345, 0, -0.422], max: [0.345, 1.075, 0.365]};
const van = {min: [-1, 0, -2.126], max: [1, 1.995, 2.126]};
const binRequest = {modelPath: 'bin.glb'};
const detail = {target: [0, 0.994, 0.05], direction: [0.37, 0.85, 0.80], radius: 0.37,
    surfacePoint: [0, 1.075, -0.02]};
const plan = (request, bounds = [bin]) => presetPlan(presetRequest({...binRequest, ...request}), bounds);
const directorPlan = p => director({version: 1, seconds: p.seconds, shots: p.shots, lighting: p.lighting,
    objects: [{id: 'subject', file: 'fixture.glb'}]});

test('overview is deterministic, fills the projected bounds and holds both ends', () => {
    assert.equal(presetTool.name, 'record_model_camera_preset');
    assert.deepEqual(presetTool.inputSchema.required, ['modelPath', 'purpose']);
    const request = {purpose: 'overview-orbit'};
    const p = plan(request);
    assert.deepEqual(p, plan(request));
    assert.equal(p.requestedPreset, 'overview-orbit@1');
    assert.equal(p.usedPreset, 'overview-orbit@1');
    assert.equal(p.directionSource, 'geometric_default');
    assert.equal(p.seconds, 3.6);
    assert.equal(p.frameCount, 108);
    assert.deepEqual(p.timeline[0].sampleFrames, [0, 53, 107]);
    const render = directorPlan(p);
    assert.deepEqual(directorCamera(render, 0), directorCamera(render, 24));
    assert.notDeepEqual(directorCamera(render, 24), directorCamera(render, 84));
    assert.deepEqual(directorCamera(render, 84), directorCamera(render, 107));
});

test('front side back freezes a common distance and respects opposite vehicle forward', () => {
    const p = plan({purpose: 'front-side-back', forwardAxis: '-Z'}, [van]);
    assert.equal(p.directionSource, 'explicit');
    assert.equal(p.frameCount, 108);
    const render = directorPlan(p);
    const front = directorCamera(render, 0), side = directorCamera(render, 36), back = directorCamera(render, 72);
    assert.deepEqual(directorCamera(render, 35), front);
    assert.deepEqual(directorCamera(render, 71), side);
    assert.ok(front.position[2] < front.lookAt[2] && back.position[2] > back.lookAt[2]);
    assert.ok(side.position[0] > side.lookAt[0]);
    const distances = [front, side, back].map(pose => Math.hypot(...pose.position.map((n, i) => n - pose.lookAt[i])));
    assert.ok(distances.every(d => Math.abs(d - distances[0]) < 1e-12));
    assert.deepEqual(directorCamera(render, 0).lookAt, directorCamera(render, 107).lookAt);

    const unknown = plan({purpose: 'front-side-back'});
    assert.equal(unknown.usedPreset, 'overview-orbit@1');
    assert.equal(unknown.fallbackReason, 'missing_forward_axis');
});

test('detail establishes context, holds the requested view and remains pending visibility review', () => {
    const p = plan({purpose: 'anchored-detail', detail, forwardAxis: '+Z'});
    assert.equal(p.usedPreset, 'anchored-detail@1');
    assert.equal(p.detailStatus, 'needs_visual_visibility_review');
    assert.equal(p.detailStartFrame, 108);
    assert.equal(p.frameCount, 168);
    const render = directorPlan(p);
    assert.deepEqual(directorCamera(render, 108).lookAt, detail.target);
    assert.deepEqual(directorCamera(render, 108), directorCamera(render, 167));
    assert.equal(directorCamera(render, 108).fov, 42);
    const parsed = presetRequest({...binRequest, purpose: 'anchored-detail', detail});
    assert.deepEqual(parsed.detail.surfacePoint, detail.surfacePoint);
    assert.notEqual(parsed.detail.surfacePoint, detail.surfacePoint);
});

test('a surface target tolerates FLOAT accessor rounding at the edge of the model bounds', () => {
    const target = [0, 1.075, -0.02];
    const bounds = {min: [-0.345, 0, -0.422], max: [0.345, Math.fround(1.075 - 6e-8), 0.365]};
    assert.ok(target[1] > bounds.max[1]);
    const p = plan({purpose: 'anchored-detail', detail: {...detail, target, surfacePoint: target}}, [bounds]);
    assert.equal(p.usedPreset, 'anchored-detail@1');
    assert.equal(p.detailStartFrame, 108);
});

test('missing and unusable detail each fall back with a reason', () => {
    for (const [anchor, reason] of [
        [undefined, 'missing_detail_anchor'],
        [{...detail, target: [0, 7, 0]}, 'unusable_detail_anchor'],
        [{...detail, direction: [0, 0, 0]}, 'unusable_detail_anchor'],
        [{...detail, radius: -1}, 'unusable_detail_anchor'],
        [{...detail, target: [0, 0.5, 0], radius: 0.001}, 'detail_camera_inside_bounds'],
        [{...detail, radius: 50}, 'detail_outside_director_range'],
        [{...detail, surfacePoint: [0, 2, 0]}, 'surface_point_outside_bounds']
    ]) {
        const p = plan({purpose: 'anchored-detail', detail: anchor});
        assert.equal(p.requestedPreset, 'anchored-detail@1');
        assert.equal(p.usedPreset, 'overview-orbit@1');
        assert.equal(p.fallbackReason, reason);
        assert.equal(p.detailStartFrame, null);
    }
});

test('comparison locks shared union bounds, light, lens and hard-cut timeline', () => {
    const request = {purpose: 'same-scale-before-after', secondModelPath: 'other.glb', forwardAxis: '-Z', sharedCoordinates: true};
    const moved = {min: [-1.2, 0.1, -2.5], max: [1.6, 2, 2.1]};
    const p = plan(request, [van, moved]);
    assert.deepEqual(p, plan(request, [moved, van]));
    assert.equal(p.frameCount, 117);
    assert.equal(p.seconds, 3.9);
    assert.equal(p.lighting.shadows, false);
    assert.deepEqual(p.shots.map(shot => shot.end), [1.3, 2.6, 3.9]);
    assert.ok(p.shots.every(({camera}) => camera.every(k => k.fov === 45)));
    const render = directorPlan(p);
    assert.ok(render.shots.every(shot => shot.dissolve === 0));
    assert.deepEqual(directorCamera(render, 0).lookAt, directorCamera(render, 116).lookAt);
    assert.ok(Math.abs(directorCamera(render, 0).lookAt[0] - 0.2) < 1e-12);

    for (const missing of [
        {secondModelPath: undefined}, {forwardAxis: undefined}, {sharedCoordinates: false}
    ]) assert.throws(() => plan({...request, ...missing}, [van, moved]), /requires secondModelPath/);
});

test('request and plan reject invalid schema and unsupported bounds', () => {
    assert.throws(() => plan({purpose: 'not-a-purpose'}), /supported camera preset/);
    assert.throws(() => plan({purpose: 'overview-orbit', script: 'unexpected'}), /supported camera preset/);
    assert.throws(() => plan({purpose: 'overview-orbit', forwardAxis: '+X'}), /forwardAxis/);
    assert.throws(() => plan({purpose: 'overview-orbit', secondModelPath: 'other.glb'}), /only valid/);
    assert.throws(() => plan({purpose: 'anchored-detail', detail: {...detail, radius: NaN}}), /finite target/);
    assert.throws(() => plan({purpose: 'overview-orbit'}, [{min: [0, 0, 0], max: [0, 0, 0]}]), /finite static model bounds/);
    assert.throws(() => plan({purpose: 'overview-orbit'}, [{min: [15, 15, 15], max: [16, 16, 16]}]), /Director coordinates/);
});
