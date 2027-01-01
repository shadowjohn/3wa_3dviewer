const {keyframes, poseAt} = require('./camera-path.cjs');

const FPS = 30, WIDTH = 640, HEIGHT = 480;
const ASPECT = WIDTH / HEIGHT;
const PROFILES = ['overview-orbit', 'front-side-back', 'anchored-detail', 'same-scale-before-after'];
const FORWARD = ['+Z', '-Z'];
const VECTOR_SCHEMA = {type: 'array', minItems: 3, maxItems: 3, items: {type: 'number'}};
const properties = {
    modelPath: {type: 'string', minLength: 1, description: 'Absolute local GLB or BLEND inside an allowed asset root.'},
    purpose: {type: 'string', enum: PROFILES},
    forwardAxis: {type: 'string', enum: FORWARD, description: 'Documented model forward. Required for matching; an unknown front can only be shown geometrically.'},
    detail: {
        type: 'object', additionalProperties: false, required: ['target', 'direction', 'radius'],
        properties: {
            target: {...VECTOR_SCHEMA, description: 'Framing target in model-root coordinates.'},
            direction: {...VECTOR_SCHEMA, description: 'Vector from target toward the preferred camera side.'},
            radius: {type: 'number', description: 'Positive framing radius in model units.'},
            surfacePoint: {...VECTOR_SCHEMA, description: 'Optional known surface anchor in the same coordinates, for visibility review.'}
        }
    },
    secondModelPath: {type: 'string', minLength: 1, description: 'Right-hand GLB or BLEND for the before/after comparison.'},
    sharedCoordinates: {type: 'boolean', description: 'Confirm both assets share units, origin, forward and comparable static pose.'}
};
const presetTool = {
    name: 'record_model_camera_preset',
    description: 'Record a local MP4 from a versioned model camera preset. Direction and detail use supplied asset data. Comparison preserves the shared scene scale.',
    inputSchema: {type: 'object', additionalProperties: false, required: ['modelPath', 'purpose'], properties}
};

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const vector = value => Array.isArray(value) && value.length === 3 &&
    Number.isFinite(value[0]) && Number.isFinite(value[1]) && Number.isFinite(value[2]);
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const add = (a, b) => a.map((n, i) => n + b[i]);
const sub = (a, b) => a.map((n, i) => n - b[i]);
const scale = (a, factor) => a.map(n => n * factor);
const unit = a => scale(a, 1 / Math.hypot(...a));
const radians = degrees => degrees * Math.PI / 180;
const lighting = () => ({direction: [3, 5, -2], intensity: 1.35, color: '#fff8ee', shadows: false});

function presetRequest(args) {
    if (!record(args) || Object.keys(args).some(key => !Object.hasOwn(properties, key)) ||
        typeof args.modelPath !== 'string' || !args.modelPath.trim() || !PROFILES.includes(args.purpose)) {
        throw Error('Provide a modelPath and one supported camera preset purpose.');
    }
    const {modelPath, purpose, forwardAxis, detail, secondModelPath, sharedCoordinates} = args;
    if (forwardAxis !== undefined && !FORWARD.includes(forwardAxis)) throw Error('forwardAxis must be +Z or -Z.');
    if (detail !== undefined) {
        if (purpose !== 'anchored-detail') throw Error('A detail anchor is only valid for anchored-detail.');
        if (!record(detail) || Object.keys(detail).some(key => !Object.hasOwn(properties.detail.properties, key)) ||
            !vector(detail.target) || !vector(detail.direction) || !Number.isFinite(detail.radius) ||
            (detail.surfacePoint !== undefined && !vector(detail.surfacePoint))) {
            throw Error('detail requires finite target and direction vectors and a framing radius.');
        }
    }
    if (purpose === 'same-scale-before-after') {
        if (typeof secondModelPath !== 'string' || !secondModelPath.trim() || !forwardAxis || sharedCoordinates !== true) {
            throw Error('Same-scale comparison requires secondModelPath, an explicit forwardAxis and sharedCoordinates:true.');
        }
    } else if (secondModelPath !== undefined || sharedCoordinates !== undefined) {
        throw Error('A second model and shared coordinates are only valid for same-scale-before-after.');
    }
    return {
        modelPath, purpose,
        ...(forwardAxis === undefined ? {} : {forwardAxis}),
        ...(secondModelPath === undefined ? {} : {secondModelPath, sharedCoordinates}),
        ...(detail === undefined ? {} : {detail: {
            target: detail.target.slice(), direction: detail.direction.slice(), radius: detail.radius,
            ...(detail.surfacePoint === undefined ? {} : {surfacePoint: detail.surfacePoint.slice()})
        }})
    };
}

function corners({min, max}) {
    return [min[0], max[0]].flatMap(x => [min[1], max[1]].flatMap(y => [min[2], max[2]].map(z => [x, y, z])));
}

function cameraDirection(forward, azimuth, elevation) {
    const heading = radians(azimuth + (forward === '-Z' ? 180 : 0));
    const tilt = radians(elevation);
    return [Math.cos(tilt) * Math.sin(heading), Math.sin(tilt), Math.cos(tilt) * Math.cos(heading)];
}

function cameraAxes(back) {
    const right = unit(cross([0, 1, 0], back));
    return {right, up: cross(back, right)};
}

function shotDistance(relativeCorners, directions, fov) {
    const halfHeight = 0.76 * Math.tan(radians(fov) / 2);
    const halfWidth = halfHeight * ASPECT;
    let distance = 0;
    for (const back of directions) {
        const {right, up} = cameraAxes(back);
        for (const offset of relativeCorners) {
            distance = Math.max(distance, dot(offset, back) + Math.max(
                Math.abs(dot(offset, right)) / halfWidth, Math.abs(dot(offset, up)) / halfHeight, 0.002
            ));
        }
    }
    return distance * 1.02;
}

function key(frame, position, target, fov) {
    return {time: frame / FPS, position, lookAt: target.slice(), fov};
}

function still(label, frames, position, target, fov, framing) {
    return {label, frames, camera: [key(0, position, target, fov), key(frames, position.slice(), target, fov)], framing};
}

function overview(forward, framing) {
    const frames = 108, fov = 45;
    const points = [[0, -32], [24, -32]];
    for (let frame = 27; frame <= 84; frame += 3) {
        const t = (frame - 24) / 60;
        points.push([frame, -32 + 66 * t * t * (3 - 2 * t)]);
    }
    points.push([frames, 34]);
    const directions = points.map(([, heading]) => cameraDirection(forward, heading, 17));
    const dist = shotDistance(framing.offsets, directions, fov);
    return {frames, label: 'overview', framing, camera: points.map(([frame], i) =>
        key(frame, add(framing.target, scale(directions[i], dist)), framing.target, fov))};
}

function fixedAngles(forward, framing, angles, frames) {
    const fov = 45;
    const directions = angles.map(([, azimuth, elevation]) => cameraDirection(forward, azimuth, elevation));
    const dist = shotDistance(framing.offsets, directions, fov);
    return angles.map(([label], i) =>
        still(label, frames, add(framing.target, scale(directions[i], dist)), framing.target, fov, framing));
}

function contains({min, max}, point, padding = 0) {
    return point.every((value, i) => value >= min[i] - padding && value <= max[i] + padding);
}

function closeup(bounds, detail) {
    if (!detail) return {reason: 'missing_detail_anchor'};
    const {target, direction, radius, surfacePoint} = detail;
    const length = Math.hypot(...direction);
    const tolerance = Math.hypot(...sub(bounds.max, bounds.min)) * 1e-6;
    if (!contains(bounds, target, tolerance) || !(length >= 0.1 && Number.isFinite(length)) || radius <= 0) {
        return {reason: 'unusable_detail_anchor'};
    }
    if (surfacePoint && !contains(bounds, surfacePoint, tolerance)) {
        return {reason: 'surface_point_outside_bounds'};
    }
    const fov = 42;
    const distance = radius / Math.sin(Math.atan(0.82 * Math.tan(radians(fov) / 2)));
    const position = add(target, scale(unit(direction), distance));
    if (contains(bounds, position)) return {reason: 'detail_camera_inside_bounds'};
    if (distance <= 0.001 || position.some(n => !Number.isFinite(n) || Math.abs(n) > 12)) {
        return {reason: 'detail_outside_director_range'};
    }
    return {shot: still('detail', 60, position, target, fov)};
}

function assertFraming(shot, camera) {
    if (!shot.framing) return;
    // Test each actual linear-interpolation sample against the same frustum used for capture.
    for (let frame = 0; frame < shot.frames; frame++) {
        const {position, lookAt, fov} = poseAt(camera, frame / FPS);
        const offset = sub(position, lookAt);
        const back = unit(offset);
        const {right, up} = cameraAxes(back);
        const halfHeight = Math.tan(radians(fov) / 2);
        for (const point of shot.framing.offsets) {
            const depth = dot(sub(offset, point), back);
            const half = depth * halfHeight;
            if (!(depth >= 0.001 && depth <= 1000 && Math.abs(dot(point, up)) <= 0.86 * half &&
                Math.abs(dot(point, right)) <= 0.86 * half * ASPECT)) {
                throw Error('Model does not fit within the preset camera limits.');
            }
        }
    }
}

function presetPlan(request, bounds) {
    const comparison = request.purpose === 'same-scale-before-after';
    if (!Array.isArray(bounds) || bounds.length !== (comparison ? 2 : 1) || bounds.some(bound => {
        if (!record(bound) || !vector(bound.min) || !vector(bound.max) || bound.min.some((n, i) => n > bound.max[i])) return true;
        const size = Math.hypot(...sub(bound.max, bound.min));
        return !Number.isFinite(size) || size <= 0;
    })) throw Error('Camera presets require valid finite static model bounds.');

    const [first, second] = bounds;
    const merged = second ? {min: first.min.map((n, i) => Math.min(n, second.min[i])),
        max: first.max.map((n, i) => Math.max(n, second.max[i]))} : first;
    const target = add(merged.min, scale(sub(merged.max, merged.min), 0.5));
    const framing = {target, offsets: corners(merged).map(point => sub(point, target))};
    const forward = request.forwardAxis ?? '+Z';
    let sourceShots, fallbackReason = null, detailStatus = null, detailStartFrame = null;
    if (comparison) {
        sourceShots = fixedAngles(forward, framing, [['front-quarter', -34, 14], ['side', -90, 0], ['rear-quarter', 145, 14]], 39);
    } else if (request.purpose === 'front-side-back' && request.forwardAxis) {
        sourceShots = fixedAngles(forward, framing, [['front', 0, 0], ['side', -90, 0], ['back', 180, 0]], 36);
    } else {
        sourceShots = [overview(forward, framing)];
        if (request.purpose === 'front-side-back') fallbackReason = 'missing_forward_axis';
        if (request.purpose === 'anchored-detail') {
            const result = closeup(first, request.detail);
            if (result.shot) {
                detailStartFrame = sourceShots[0].frames;
                sourceShots.push(result.shot);
                detailStatus = 'needs_visual_visibility_review';
            } else {
                fallbackReason = result.reason;
                detailStatus = request.detail ? 'unusable_anchor' : 'missing_anchor';
            }
        }
    }

    const timeline = [];
    let frameCount = 0;
    const shots = sourceShots.map(shot => {
        const startFrame = frameCount;
        frameCount += shot.frames;
        let camera;
        try { camera = keyframes(shot.camera); }
        catch (error) { throw Error('Model or camera exceeds Director coordinates. Try a model camera path normalized to its bounds.', {cause: error}); }
        assertFraming(shot, camera);
        timeline.push({label: shot.label, startFrame, endFrameExclusive: frameCount,
            sampleFrames: [startFrame, Math.floor((startFrame + frameCount - 1) / 2), frameCount - 1]});
        return {end: frameCount / FPS, camera};
    });
    return {
        version: 1, requestedPreset: request.purpose + '@1', usedPreset: (fallbackReason ? 'overview-orbit' : request.purpose) + '@1',
        fallbackReason, forwardAxis: forward, directionSource: request.forwardAxis ? 'explicit' : 'geometric_default', detailStatus, detailStartFrame,
        shots, lighting: lighting(), timeline, seconds: frameCount / FPS, frameCount, fps: FPS, width: WIDTH, height: HEIGHT
    };
}

module.exports = {presetTool, presetRequest, presetPlan};
