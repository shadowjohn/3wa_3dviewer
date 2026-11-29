// Real stdio -> Electron -> FFmpeg smoke. Accepts a source or portable MCP entry.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {createInterface} from 'node:readline';

const toolName = 'record_model_camera_preset';
const entry = path.resolve(process.argv[2] ?? 'scripts/mcp-server.cjs');
const root = path.resolve(process.argv[3] ?? 'D:/mytools/3wa_3D_Assets');
const bin = path.join(root, 'props/iron-tc-facilities/glb/tc_large_lidded_bin.glb');
const van = path.join(root, 'vehicles/tw-daily-vans/glb/tw_van_short_shuttle_simple.glb');
const vanFull = path.join(root, 'vehicles/tw-daily-vans/glb/tw_van_short_shuttle_full.glb');

const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const sourceHashes = new Map(await Promise.all([bin, van, vanFull].map(async file => [file, await sha(file)])));
const p = spawn(process.execPath, [entry, root], {stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true});
const outstanding = new Map();
let id = 0;

function failOutstanding(error) {
    for (const {reject, timeout} of outstanding.values()) {
        clearTimeout(timeout);
        reject(error);
    }
    outstanding.clear();
}

p.on('error', failOutstanding);
p.on('exit', (code, signal) => failOutstanding(Error('MCP exited: ' + (signal ?? code))));
p.stdin.on('error', failOutstanding);
createInterface({input: p.stdout}).on('line', line => {
    try {
        const reply = JSON.parse(line);
        const request = outstanding.get(reply.id);
        if (!request) return;
        outstanding.delete(reply.id);
        clearTimeout(request.timeout);
        if (reply.error) request.reject(Error(JSON.stringify(reply.error)));
        else request.resolve(reply.result);
    } catch (error) {
        failOutstanding(error);
    }
});

function rpc(method, params, timeoutMs = 240000) {
    return new Promise((resolve, reject) => {
        const requestId = ++id;
        const timeout = setTimeout(() => {
            outstanding.delete(requestId);
            reject(Error('No response to ' + method + ' after ' + timeoutMs + ' ms'));
        }, timeoutMs);
        outstanding.set(requestId, {resolve, reject, timeout});
        p.stdin.write(JSON.stringify({jsonrpc: '2.0', id: requestId, method, params}) + '\n');
    });
}

const call = args => rpc('tools/call', {name: toolName, arguments: args});

function probe(file) {
    return JSON.parse(execFileSync('ffprobe', [
        '-v', 'error', '-show_streams', '-show_format', '-of', 'json', file
    ], {encoding: 'utf8', windowsHide: true}));
}

function frames(file, width, height, indexes) {
    const stride = width * height * 3;
    const select = indexes.map(index => 'eq(n\\,' + index + ')').join('+');
    const raw = execFileSync('ffmpeg', [
        '-v', 'error', '-threads', '1', '-i', file, '-vf', 'select=' + select, '-fps_mode', 'passthrough',
        '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-threads:v', '1', 'pipe:1'
    ], {maxBuffer: stride * indexes.length + 1024, windowsHide: true});
    assert.equal(raw.length, stride * indexes.length);
    return indexes.map((_, index) => raw.subarray(stride * index, stride * (index + 1)));
}

function outline(bytes, width, height, start, paneWidth) {
    // The existing Viewer renders against a solid, dark background. Ignore H.264 edge noise.
    const floor = (start + 4 * width) * 3;
    const rgb = bytes.subarray(floor, floor + 3);
    let count = 0;
    let minX = paneWidth;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < paneWidth; x++) {
            const i = (y * width + start + x) * 3;
            if (Math.max(Math.abs(bytes[i] - rgb[0]), Math.abs(bytes[i + 1] - rgb[1]), Math.abs(bytes[i + 2] - rgb[2])) < 16) continue;
            count++;
            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            maxX = Math.max(maxX, x);
            maxY = Math.max(maxY, y);
        }
    }
    assert.ok(count > paneWidth * height * 0.025, 'Rendered subject missing or too small');
    return [minX, minY, maxX, maxY];
}

async function checkClip(args, expected, panes = 1) {
    const r = await call(args);
    assert.ok(!r.isError, r.content[0]?.text);
    const out = JSON.parse(r.content[0].text);
    assert.equal(out.requestedPreset, args.purpose + '@1');
    assert.equal(out.usedPreset, expected + '@1');
    assert.ok(path.isAbsolute(out.file));
    assert.ok(path.isAbsolute(out.manifestPath));

    const inspection = probe(out.file);
    assert.equal(inspection.streams.length, 1);
    const [video] = inspection.streams;
    assert.equal(video.codec_name, 'h264');
    assert.equal(video.pix_fmt, 'yuv420p');
    assert.equal(video.avg_frame_rate, '30/1');
    assert.equal(video.width, 640 * panes);
    assert.equal(video.height, 480);
    assert.equal(video.width, out.width);
    assert.equal(video.height, out.height);
    assert.equal(Number(video.nb_frames), out.frameCount);
    assert.ok(Math.abs(Number(inspection.format.duration) - out.frameCount / 30) < 0.002);
    assert.ok(Math.abs(out.seconds - out.frameCount / 30) < 0.002);

    const manifest = JSON.parse(await readFile(out.manifestPath, 'utf8'));
    assert.equal(manifest.schema, '3wa-viewer-camera-preset/v1');
    assert.equal(manifest.cameraSpace, 'glb-root-local');
    assert.equal(manifest.forwardAxis, args.forwardAxis ?? '+Z');
    assert.equal(manifest.declaredForwardAxis, args.forwardAxis ?? null);
    assert.equal(manifest.sharedCoordinates, panes === 2);
    assert.deepEqual(manifest.models.map(model => model.sha256),
        [args.modelPath, args.secondModelPath].filter(Boolean).map(file => sourceHashes.get(file)));
    assert.deepEqual(manifest.paneOrder, panes === 2 ? ['before', 'after'] : ['model']);
    assert.ok(manifest.shots.every(shot => !shot.dissolveInFrames), 'Presets must use hard cuts');
    assert.ok(manifest.lighting.direction.length === 3);
    const indexes = manifest.timeline.flatMap(shot => shot.sampleFrames);
    const images = frames(out.file, out.width, out.height, indexes);
    const silhouettes = images.map((image, i) => Array.from({length: panes}, (_, index) => {
        const bounds = outline(image, out.width, out.height, index * 640, 640);
        const isCloseup = manifest.detailStartFrame !== null && indexes[i] >= manifest.detailStartFrame;
        if (!isCloseup) {
            assert.ok(bounds[0] > 8 && bounds[1] > 8 && bounds[2] < 631 && bounds[3] < 471,
                'Subject reaches the viewport edge: ' + bounds.join(','));
        }
        return bounds;
    }));
    assert.ok(indexes.length >= 3 && !images[0].equals(images.at(-1)), 'Opening and final poses are identical');
    if (panes === 2) {
        for (const [before, after] of silhouettes) {
            const width = bounds => bounds[2] - bounds[0];
            assert.ok(Math.abs(width(before) - width(after)) <= 12, 'Known same-scale van variants have different rendered scales');
        }
    }
    console.log(JSON.stringify({
        requestedPreset: out.requestedPreset, usedPreset: out.usedPreset, width: out.width, height: out.height,
        seconds: out.seconds, frames: out.frameCount, file: out.file, manifestPath: out.manifestPath,
        sha256: await sha(out.file), sampleFrames: indexes, silhouettes
    }));
    return out;
}

try {
    const init = await rpc('initialize', {
        protocolVersion: '2024-11-05', capabilities: {}, clientInfo: {name: 'viewer-preset-smoke', version: '1'}
    }, 15000);
    assert.ok(init.capabilities.tools);
    const {tools} = await rpc('tools/list', {}, 15000);
    for (const name of [toolName, 'record_model_turntable', 'record_model_camera_path', 'record_director_scene']) {
        assert.ok(tools.some(tool => tool.name === name), name + ' absent from tools/list');
    }

    for (const args of [
        {modelPath: bin, purpose: 'unknown'},
        {modelPath: vanFull, secondModelPath: van, purpose: 'same-scale-before-after'},
        {modelPath: 'https://example.invalid/example.glb', purpose: 'overview-orbit'}
    ]) {
        const result = await call(args);
        assert.ok(result.isError, 'Expected MCP rejection: ' + JSON.stringify(args));
    }
    const overview = await checkClip({modelPath: bin, purpose: 'overview-orbit'}, 'overview-orbit');
    await checkClip({modelPath: van, purpose: 'front-side-back', forwardAxis: '-Z'}, 'front-side-back');
    const surfacePoint = [0, 1.075, -0.02];
    const detailArgs = {modelPath: bin, purpose: 'anchored-detail', forwardAxis: '+Z'};
    const clear = await checkClip({...detailArgs, detail: {
        target: surfacePoint, direction: [0.35, 0.75, 1], radius: 0.32, surfacePoint
    }}, 'anchored-detail');
    assert.equal(clear.detailStatus, 'anchor_visible');
    const occluded = await checkClip({...detailArgs, detail: {
        target: surfacePoint, direction: [0.35, -0.3, 1], radius: 0.32, surfacePoint
    }}, 'anchored-detail');
    assert.equal(occluded.detailStatus, 'anchor_not_visible');
    await checkClip({
        modelPath: vanFull, secondModelPath: van, purpose: 'same-scale-before-after',
        forwardAxis: '-Z', sharedCoordinates: true
    }, 'same-scale-before-after', 2);
    const fallback = await checkClip({modelPath: bin, purpose: 'anchored-detail'}, 'overview-orbit');
    assert.equal(fallback.fallbackReason, 'missing_detail_anchor');
    const manifests = await Promise.all([overview, fallback].map(async clip =>
        JSON.parse(await readFile(clip.manifestPath, 'utf8'))));
    assert.deepEqual(manifests[0].shots, manifests[1].shots);

    for (const [file, hash] of sourceHashes) assert.equal(await sha(file), hash, file);
    console.log('MCP presets passed, source GLBs unchanged.');
} finally {
    p.stdin.end();
}
