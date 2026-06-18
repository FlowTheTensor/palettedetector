// PaletteDetector – app.js
// SPDX-FileCopyrightText: Copyright (C) Arduino s.r.l. and/or its affiliated companies
// SPDX-License-Identifier: MPL-2.0

// ─── State ────────────────────────────────────────────────────────────────────
let lineA = 256;   // pixel-space (0–1280)
let lineB = 768;

let timingState   = 'idle';  // idle | armed | timing | done
let timeAtLineA   = null;
let timingResultMs = null;
let timingMsg     = 'Warte auf Linie A\u2026';

const POS_BUFFER_SIZE = 8;
const posBuffer = [];

const TRAJ_MAX = 60;
const DIRECTION_FLIP_THRESHOLD = 0.04;
let trajectoryPoints = [];
let trajLastDx = 0;

let fpsTimestamps = [];
let currentFps = 0;

let lastDetection  = null;
let draggingLine   = null;
let hoverLine      = null;
let particles      = [];

const MAX_SCANS = 5;
let scans = [];

// ─── DOM refs ─────────────────────────────────────────────────────────────────
const errorBox      = document.getElementById('errorBox');
const detectionList = document.getElementById('detectionList');

// ─── SSE connection ───────────────────────────────────────────────────────────
function initSSE() {
    const es = new EventSource('/events');
    es.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        console.log('[det]', JSON.stringify(msg));
        lastDetection = msg;
        checkTriggerLines(msg);
        addToDetectionList(msg);
        renderCanvas();
    };
    es.onerror = () => {
        if (errorBox) {
            errorBox.textContent = 'Verbindung unterbrochen – reconnecting…';
            errorBox.style.display = 'block';
        }
    };
    es.onopen = () => {
        if (errorBox) { errorBox.style.display = 'none'; errorBox.textContent = ''; }
    };
}

// ─── Detection list ───────────────────────────────────────────────────────────
function addToDetectionList(det) {
    scans.unshift(det);
    if (scans.length > MAX_SCANS) scans.pop();
    renderDetections();
}

function renderDetections() {
    if (!detectionList) return;
    detectionList.innerHTML = '';
    if (scans.length === 0) {
        const li = document.createElement('li');
        li.textContent = 'Noch keine Detektion.';
        li.style.color = '#aaa';
        detectionList.appendChild(li);
        return;
    }
    scans.forEach(s => {
        const li = document.createElement('li');
        const pct = Math.round(s.confidence * 1000) / 10;
        const time = new Date(s.timestamp).toLocaleTimeString('de-DE');
        const coords = (s.x != null) ? ` (${s.x},${s.y} ${s.width}×${s.height})` : '';
        li.innerHTML = `<span class="det-label">${pct}% – ${s.content}<small style="color:#999;font-weight:normal">${coords}</small></span><span class="det-time">${time}</span>`;
        detectionList.appendChild(li);
    });
}

// ─── Confidence slider ────────────────────────────────────────────────────────
function initializeConfidenceSlider() {
    const slider = document.getElementById('confSlider');
    const input  = document.getElementById('confInput');
    if (!slider || !input) return;

    function sync(fromSlider) {
        const val = parseFloat(fromSlider ? slider.value : input.value);
        const clamped = isNaN(val) ? 0.5 : Math.min(1, Math.max(0, val));
        slider.value = clamped;
        input.value  = clamped.toFixed(2);
        const pct = clamped * 100;
        const fill = document.getElementById('sliderFill');
        const label = document.getElementById('sliderVal');
        if (fill)  fill.style.width = pct + '%';
        if (label) { label.textContent = clamped.toFixed(2); label.style.left = pct + '%'; }
        fetch('/threshold', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ value: clamped })
        }).catch(() => {});
    }

    slider.addEventListener('input', () => { slider.dataset.changed = '1'; sync(true); });
    input.addEventListener('change', () => { sync(false); });
    sync(true);
}

// ─── Trigger logic ────────────────────────────────────────────────────────────
function getCenter(msg) {
    if (msg.bounding_boxes && msg.bounding_boxes.length > 0) {
        const bb = msg.bounding_boxes[0];
        if (bb.x != null) return bb.x + bb.width / 2;
    }
    if (msg.x != null) return (msg.x + msg.width / 2) / (msg.src_w || 1280);
    return null;
}

function checkTriggerLines(msg) {
    const rawCx = getCenter(msg);
    if (rawCx === null) return;

    // getCenter now always returns normalized 0–1
    const cx = rawCx;
    const la = lineA / 1280;
    const lb = lineB / 1280;

    posBuffer.push({ cx, ts: Date.now() });
    if (posBuffer.length > POS_BUFFER_SIZE) posBuffer.shift();

    _updateTrajectory(cx, msg);
    _updateFps();

    const sorted = posBuffer.map(p => p.cx).sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];

    if (timingState === 'idle') {
        if (med < la) { timingState = 'armed'; }
    } else if (timingState === 'armed') {
        if (med >= la) {
            timeAtLineA = Date.now();
            timingState = 'timing';
            timingMsg   = 'Linie A \u00fcberfahren \u2013 warte auf Linie B\u2026';
            timingResultMs = null;
            triggerFireworks('A');
        }
    } else if (timingState === 'timing') {
        if (med >= lb) {
            timingResultMs = Date.now() - timeAtLineA;
            timingMsg      = (timingResultMs / 1000).toFixed(3) + ' s';
            timingState    = 'done';
            triggerFireworks('B');
        }
    }

    _syncTimingDOM();
}

function _syncTimingDOM() {
    const resEl  = document.getElementById('timingResult');
    const statEl = document.getElementById('timingStatus');
    if (resEl)  resEl.textContent  = timingResultMs !== null ? (timingResultMs / 1000).toFixed(3) + ' s' : '\u2013';
    if (statEl) statEl.textContent = timingMsg;
}

function resetTiming() {
    timeAtLineA    = null;
    timingState    = 'idle';
    timingResultMs = null;
    timingMsg      = 'Warte auf Linie A\u2026';
    posBuffer.length = 0;
    trajectoryPoints = [];
    trajLastDx = 0;
    _syncTimingDOM();
    renderCanvas();
}

// ─── Trajectory ───────────────────────────────────────────────────────────────
function _updateTrajectory(cx, msg) {
    const srcH = msg.src_h || 960;
    let cy = 0.5;
    if (msg.y != null && msg.height != null) {
        cy = (msg.y + msg.height / 2) / srcH;
    }

    if (trajectoryPoints.length > 0) {
        const dx = cx - trajectoryPoints[trajectoryPoints.length - 1].cx;
        if (Math.abs(dx) > DIRECTION_FLIP_THRESHOLD && trajLastDx !== 0 && Math.sign(dx) !== Math.sign(trajLastDx)) {
            trajectoryPoints = [];
        }
        if (Math.abs(dx) > 0.001) trajLastDx = dx;
    }

    trajectoryPoints.push({ cx, cy });
    if (trajectoryPoints.length > TRAJ_MAX) trajectoryPoints.shift();
}

// ─── FPS ──────────────────────────────────────────────────────────────────────
function _updateFps() {
    const now = Date.now();
    fpsTimestamps.push(now);
    fpsTimestamps = fpsTimestamps.filter(t => now - t < 2000);
    currentFps = fpsTimestamps.length / 2;
}

// ─── Canvas rendering ─────────────────────────────────────────────────────────
function renderCanvas() {
    const canvas = document.getElementById('triggerCanvas');
    if (!canvas) return;
    const container = document.getElementById('videoFeedContainer');
    canvas.width  = container.offsetWidth  || 740;
    canvas.height = container.offsetHeight || 560;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    _drawLine(ctx, lineA, '#8b1a1a', 'Linie A', hoverLine === 'A' || draggingLine === 'A');
    _drawLine(ctx, lineB, '#E05A2B', 'Linie B', hoverLine === 'B' || draggingLine === 'B');
    _drawTrajectory(ctx);
    _drawBoundingBox(ctx);
    _drawTimingOverlay(ctx);
    _drawFps(ctx);
    _drawParticles(ctx);
}

function _drawLine(ctx, x, color, label, highlighted) {
    const scaleX = ctx.canvas.width / 1280;
    const cx = x * scaleX;
    const h  = ctx.canvas.height;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = highlighted ? 3 : 2;
    ctx.setLineDash([8, 4]);
    if (highlighted) { ctx.shadowColor = color; ctx.shadowBlur = 10; }
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, h);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.shadowBlur = 0;
    ctx.font = `bold ${highlighted ? 14 : 13}px sans-serif`;
    ctx.textAlign = 'center';
    const tw = ctx.measureText(label).width + 12;
    ctx.fillStyle = color;
    ctx.fillRect(cx - tw / 2, 6, tw, 20);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, cx, 20);
    ctx.restore();
}

function _drawTrajectory(ctx) {
    if (trajectoryPoints.length < 2) return;
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const n = trajectoryPoints.length;
    const hue = timingState === 'timing' ? 45 : (timingState === 'done' ? 120 : 200);
    ctx.save();
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.lineCap  = 'round';
    for (let i = 1; i < n; i++) {
        const a = 0.15 + 0.85 * (i / n);
        ctx.strokeStyle = `hsla(${hue},100%,65%,${a})`;
        ctx.beginPath();
        ctx.moveTo(trajectoryPoints[i-1].cx * w, trajectoryPoints[i-1].cy * h);
        ctx.lineTo(trajectoryPoints[i].cx   * w, trajectoryPoints[i].cy   * h);
        ctx.stroke();
    }
    const last = trajectoryPoints[n - 1];
    const dot  = timingState === 'timing' ? '#FFD700' : (timingState === 'done' ? '#4DF0C0' : '#fff');
    ctx.fillStyle   = dot;
    ctx.shadowColor = dot;
    ctx.shadowBlur  = 8;
    ctx.beginPath();
    ctx.arc(last.cx * w, last.cy * h, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function _drawBoundingBox(ctx) {
    if (!lastDetection) return;
    const d = lastDetection;
    if (d.x == null || d.y == null || d.width == null || d.height == null) return;
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    // Use source dimensions sent by Python, fall back to 1280x960
    const srcW = d.src_w || 1280;
    const srcH = d.src_h || 960;
    const sx = w / srcW;
    const sy = h / srcH;
    const bx = d.x * sx, by = d.y * sy;
    const bw = d.width * sx, bh = d.height * sy;
    const label = `${d.content} (${(d.confidence * 100).toFixed(0)}%)`;
    ctx.save();
    // Semi-transparent fill
    ctx.fillStyle = 'rgba(139,26,26,0.15)';
    ctx.fillRect(bx, by, bw, bh);
    // Glowing stroke
    ctx.strokeStyle = '#ff4444';
    ctx.lineWidth   = 3;
    ctx.shadowColor = '#ff4444';
    ctx.shadowBlur  = 8;
    ctx.strokeRect(bx, by, bw, bh);
    ctx.shadowBlur  = 0;
    // Label
    ctx.font = 'bold 13px Arial,sans-serif';
    const tw = ctx.measureText(label).width + 10;
    ctx.fillStyle = '#ff4444';
    ctx.fillRect(bx, by - 22, tw, 20);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, bx + 5, by - 7);
    ctx.restore();
}

function _drawTimingOverlay(ctx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const barH = 38;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.52)';
    ctx.fillRect(0, h - barH, w, barH);
    ctx.textAlign = 'center';
    if (timingResultMs !== null) {
        ctx.fillStyle = '#4DF0C0';
        ctx.font = 'bold 22px monospace';
        ctx.fillText((timingResultMs / 1000).toFixed(3) + ' s', w / 2, h - barH / 2 + 8);
    } else {
        ctx.fillStyle = '#ddd';
        ctx.font = '13px sans-serif';
        ctx.fillText(timingMsg, w / 2, h - barH / 2 + 5);
    }
    ctx.restore();
}

function _drawFps(ctx) {
    if (currentFps <= 0) return;
    const w = ctx.canvas.width;
    const label = `${currentFps.toFixed(1)} fps`;
    ctx.save();
    ctx.font = 'bold 13px Arial,sans-serif';
    ctx.textAlign = 'right';
    const tw = ctx.measureText(label).width + 10;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(w - tw - 4, 4, tw + 4, 22);
    ctx.fillStyle = '#aef';
    ctx.fillText(label, w - 8, 20);
    ctx.restore();
}

function _drawParticles(ctx) {
    for (const p of particles) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }
}

// ─── Fireworks ────────────────────────────────────────────────────────────────
function triggerFireworks(line) {
    const canvas = document.getElementById('triggerCanvas');
    if (!canvas) return;
    const scaleX = canvas.width / 1280;
    const cx = (line === 'A' ? lineA : lineB) * scaleX;
    const cy = canvas.height * 0.5;
    const count = line === 'B' ? 110 : 65;
    for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 2 + Math.random() * (line === 'B' ? 8 : 5);
        particles.push({
            x: cx, y: cy,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 1.5,
            alpha: 1,
            color: `hsl(${Math.floor(Math.random() * 360)},90%,60%)`,
            size:  2 + Math.random() * (line === 'B' ? 5 : 3.5),
            decay: 0.012 + Math.random() * 0.016,
        });
    }
    _startAnimLoop();
}

function _startAnimLoop() {
    if (particles.length === 0) return;
    for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.15;
        p.alpha -= p.decay;
    }
    particles = particles.filter(p => p.alpha > 0);
    renderCanvas();
    if (particles.length > 0) requestAnimationFrame(_startAnimLoop);
}

// ─── Drag lines ───────────────────────────────────────────────────────────────
function _getCanvasX(e, canvas) {
    return e.clientX - canvas.getBoundingClientRect().left;
}

function _nearLine(canvasX, canvas) {
    const scaleX = canvas.width / 1280;
    const thr = Math.max(10, scaleX * 12);
    if (Math.abs(canvasX - lineA * scaleX) < thr) return 'A';
    if (Math.abs(canvasX - lineB * scaleX) < thr) return 'B';
    return null;
}

function initializeTriggerLines() {
    const canvas   = document.getElementById('triggerCanvas');
    const resetBtn = document.getElementById('resetBtn');

    canvas.addEventListener('mousedown', (e) => {
        const near = _nearLine(_getCanvasX(e, canvas), canvas);
        if (near) { draggingLine = near; canvas.style.cursor = 'ew-resize'; e.preventDefault(); }
    });

    canvas.addEventListener('mousemove', (e) => {
        const cx = _getCanvasX(e, canvas);
        if (draggingLine) {
            const val = Math.round(cx / (canvas.width / 1280));
            const clamped = Math.max(0, Math.min(1280, val));
            if (draggingLine === 'A') lineA = clamped; else lineB = clamped;
            renderCanvas();
        } else {
            const near = _nearLine(cx, canvas);
            if (near !== hoverLine) {
                hoverLine = near;
                canvas.style.cursor = near ? 'ew-resize' : 'default';
                renderCanvas();
            }
        }
    });

    canvas.addEventListener('mouseup',    () => { draggingLine = null; });
    canvas.addEventListener('mouseleave', () => {
        draggingLine = null;
        if (hoverLine !== null) { hoverLine = null; canvas.style.cursor = 'default'; renderCanvas(); }
    });

    if (resetBtn) resetBtn.addEventListener('click', resetTiming);

    document.getElementById('dynamicIframe').addEventListener('load', renderCanvas);
    window.addEventListener('resize', renderCanvas);
    new ResizeObserver(renderCanvas).observe(document.getElementById('videoFeedContainer'));

    renderCanvas();
}

// ─── Init ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    initSSE();
    initializeConfidenceSlider();
    initializeTriggerLines();
    _syncTimingDOM();
    renderDetections();
});
