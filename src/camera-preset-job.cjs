const fs = require('node:fs/promises');
const {createReadStream} = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {stageRenderable} = require('./blend-snapshot.cjs');
const {presetPlan, presetRequest} = require('./camera-preset-policy.cjs');
const {glbStaticBounds} = require('./camera-preset-bounds.cjs');
const {directorJob} = require('./director-job.cjs');
const {encoder, run} = require('./turntable-job.cjs');

const MAX_GLB_BYTES = 96 * 1024 ** 2;
const MAX_MOVIE_BYTES = 200 * 1024 ** 2;

// Static bounds and render use the identical privately staged GLB bytes.
async function snapshot(file,target,{roots,blendOptions,signal}) {
    const {source,sha256,bytes,blend}=await stageRenderable(file,{target,roots,blendOptions,signal,maxBytes:MAX_GLB_BYTES});
    const bounds=glbStaticBounds(bytes);
    return {name:source.name,sha256,bytes:bytes.length,bounds,...(blend&&{blend})};
}

async function capture({stage, index, plan, point, electronPath, packaged, signal}) {
    const scenePath = path.join(stage, 'shot-' + index + '.json');
    const detailFrame = point && plan.detailStartFrame;
    const hasProbe = Number.isInteger(detailFrame);
    const scene = {
        version: 1, seconds: plan.seconds, shots: plan.shots, lighting: plan.lighting,
        objects: [{id: 'subject', file: 'model-' + index + '.glb'}],
        ...(hasProbe && {notes: [{object: 'subject', point, text: '指定細節', start: detailFrame / plan.fps}]})
    };
    await fs.writeFile(scenePath, JSON.stringify(scene), {flag: 'wx'});
    const movie = path.join(stage, 'pane-' + index + '.mp4');
    const result = await directorJob({scenePath, roots: [stage], electronPath, packaged, signal,
        probeFrame: hasProbe ? detailFrame : undefined});
    try {
        await fs.rename(result.file, movie);
    } finally {
        await fs.unlink(result.file).catch(() => {});
        await fs.rmdir(path.dirname(result.file)).catch(() => {});
    }
    return {movie, surfaceVisible: result.surfaceVisible};
}

async function presetJob({args, roots, electronPath, packaged = false, signal, blendOptions={}}) {
    const request = presetRequest(args);
    const inputs = request.secondModelPath ? [request.modelPath, request.secondModelPath] : [request.modelPath];
    signal?.throwIfAborted();
    const ffmpeg = await encoder();
    const stage = await fs.mkdtemp(path.join(os.tmpdir(), '3wa-viewer-preset-stage-'));
    let output;
    let keep = false;
    try {
        const models = [];
        for (let index = 0; index < inputs.length; index++) {
            const target=path.join(stage,'model-'+index+'.glb');
            if(index===1&&inputs[1]===inputs[0]){
                signal?.throwIfAborted();
                await fs.copyFile(path.join(stage,'model-0.glb'),target,require('node:fs').constants.COPYFILE_EXCL);
                models.push(models[0]);
            }else models.push(await snapshot(inputs[index], target, {roots,blendOptions,signal}));
        }
        const plan = presetPlan(request, models.map(model => model.bounds));
        const panes = [];
        for (let index = 0; index < models.length; index++) {
            signal?.throwIfAborted();
            panes.push(await capture({stage, index, plan, point: request.detail?.surfacePoint,
                electronPath, packaged, signal}));
        }
        let movie = panes[0].movie;
        if (panes.length === 2) {
            movie = path.join(stage, 'compare.mp4');
            await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n',
                '-i', panes[0].movie, '-i', panes[1].movie, '-filter_complex_threads', '1',
                '-filter_complex', '[0:v][1:v]hstack=inputs=2', '-frames:v', String(plan.frameCount),
                '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', movie], signal, 90000);
        }
        const stat = await fs.stat(movie);
        if (!stat.isFile() || stat.size < 32 || stat.size > MAX_MOVIE_BYTES) throw Error('Invalid preset MP4 output size.');
        const videoHash = createHash('sha256');
        for await (const chunk of createReadStream(movie, {signal})) videoHash.update(chunk);
        signal?.throwIfAborted();
        output = await fs.mkdtemp(path.join(os.tmpdir(), '3wa-viewer-camera-preset-'));
        const file = path.join(output, 'camera-preset.mp4');
        const manifestPath = path.join(output, 'manifest.json');
        const {surfaceVisible} = panes[0];
        const detailStatus = surfaceVisible === undefined ? plan.detailStatus :
            surfaceVisible ? 'anchor_visible' : 'anchor_not_visible';
        const result = {
            file, manifestPath, bytes: stat.size, sha256: videoHash.digest('hex'), width: plan.width * panes.length, height: plan.height,
            seconds: plan.seconds, fps: plan.fps, frameCount: plan.frameCount,
            codec: 'h264', format: 'mp4', audio: false, models: models.length,
            requestedPreset: plan.requestedPreset, usedPreset: plan.usedPreset,
            fallbackReason: plan.fallbackReason, directionSource: plan.directionSource, detailStatus
        };
        await fs.rename(movie, file);
        await fs.writeFile(manifestPath, JSON.stringify({
            ...plan, ...result, schema: '3wa-viewer-camera-preset/v1',
            models, paneOrder: panes.length === 2 ? ['before', 'after'] : ['model'],
            declaredForwardAxis: request.forwardAxis ?? null, paneWidth: plan.width, sharedCoordinates: panes.length === 2,
            detail: request.detail ?? null, cameraSpace: 'glb-root-local'
        }, null, 2) + '\n', {flag: 'wx'});
        signal?.throwIfAborted();
        keep = true;
        return result;
    } finally {
        const cleanup = dir => fs.rm(dir, {recursive: true, force: true, maxRetries: 3, retryDelay: 100}).catch(() => {});
        await cleanup(stage);
        if (output && !keep) await cleanup(output);
    }
}

module.exports = {presetJob};
