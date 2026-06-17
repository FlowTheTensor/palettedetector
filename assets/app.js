// SPDX-FileCopyrightText: Copyright (C) Arduino s.r.l. and/or its affiliated companies
//
// SPDX-License-Identifier: MPL-2.0

const recentDetectionsElement = document.getElementById('recentDetections');
const MAX_RECENT_SCANS = 5;
let scans = [];
const socket = io(`http://${window.location.host}`); // Initialize socket.io connection
let errorContainer = document.getElementById('error-container');

// --- Zeitmessung ---
let lineA = 256;
let lineB = 768;
let timeAtLineA = null;
let timingStatus = 'Warte auf Linie A…';
let timingResultMs = null;

// --- Position buffer ---
// Stores last N normalized x-positions. Used to determine stable region.
const POS_BUFFER_SIZE = 8;
const posBuffer = [];   // { cx, ts }
// State: 'idle' | 'armed' (seen left-of-A) | 'timing' (crossed A) | 'done'
let timingState = 'idle';

// --- Drag state ---
let draggingLine = null;
let hoverLine = null;

// --- Fireworks ---
let particles = [];
let animFrameId = null;

// --- Last detection for canvas drawing ---
let lastDetection = null;

// --- Trajectory ---
// Stores normalized {cx, cy, ts} for drawing. Reset on direction reversal.
const TRAJ_MAX = 60;
const DIRECTION_FLIP_THRESHOLD = 0.04; // min delta to count as reversal
let trajectoryPoints = [];  // { cx, cy }
let trajLastDx = 0;         // last horizontal movement direction

// --- FPS ---
let fpsTimestamps = [];     // timestamps of recent detections
let currentFps = 0;

function getCenter(msg) {
    // Format 1: { bounding_boxes: [{x, y, width, height, ...}] }
    if (msg.bounding_boxes && msg.bounding_boxes.length > 0) {
        const bb = msg.bounding_boxes[0];
        if (bb.x != null && bb.width != null) return bb.x + bb.width / 2;
    }
    // Format 2: { x, y, width, height, ... } (from main.py)
    if (msg.x != null && msg.width != null) {
        return msg.x + msg.width / 2;
    }
    return null;
}

function checkTriggerLines(msg) {
    const rawCx = getCenter(msg);
    if (rawCx === null) {
        console.log('[Trigger] getCenter returned null, msg:', msg);
        return;
    }

    // Normalize to 0-1: coords > 1 are pixel-space (divide by 1280)
    const cx = rawCx > 1 ? rawCx / 1280 : rawCx;
    const la = lineA / 1280;
    const lb = lineB / 1280;

    // Push to rolling buffer
    posBuffer.push({ cx, ts: Date.now() });
    if (posBuffer.length > POS_BUFFER_SIZE) posBuffer.shift();

    // --- Trajectory & FPS ---
    _updateTrajectory(msg, cx);
    _updateFps();

    // Median of buffered x positions for noise resilience
    const sorted = posBuffer.map(p => p.cx).sort((a, b) => a - b);
    const medCx = sorted[Math.floor(sorted.length / 2)];

    console.log(`[Trigger] cx=${cx.toFixed(3)} med=${medCx.toFixed(3)} la=${la.toFixed(3)} lb=${lb.toFixed(3)} state=${timingState}`);

    if (timingState === 'idle') {
        // Arm when object is clearly left of line A
        if (medCx < la) {
            timingState = 'armed';
            console.log('[Trigger] Armed – Palette links von Linie A gesehen');
        }
    } else if (timingState === 'armed') {
        // Start timer when object crosses to the right of line A
        if (medCx >= la) {
            timeAtLineA = posBuffer[posBuffer.length - 1].ts;
            timingState = 'timing';
            timingStatus = 'Linie A überfahren – warte auf Linie B…';
            timingResultMs = null;
            triggerFireworks('A');
            console.log('[Trigger] Linie A überfahren! Timer gestartet.');
        }
    } else if (timingState === 'timing') {
        // Stop timer when object reaches line B
        if (medCx >= lb) {
            const elapsed = Date.now() - timeAtLineA;
            timingResultMs = elapsed;
            timingStatus = (elapsed / 1000).toFixed(3) + ' s';
            timingState = 'done';
            triggerFireworks('B');
            console.log('[Trigger] Linie B überfahren! Zeit:', timingStatus);
        }
    }
    // 'done' stays until reset

    _syncTimingDOM();
    renderCanvas();
}

function updateTimingStatus(status, elapsedMs) {
    timingStatus = status;
    timingResultMs = elapsedMs !== null ? elapsedMs : null;
    _syncTimingDOM();
    renderCanvas();
}

function _syncTimingDOM() {
    const resultEl = document.getElementById('timing-result-display');
    const statusEl = document.getElementById('timing-status-display');
    if (resultEl) resultEl.textContent = timingResultMs !== null ? (timingResultMs / 1000).toFixed(3) + ' s' : '–';
    if (statusEl) statusEl.textContent = timingStatus;
}

function resetTiming() {
    timeAtLineA = null;
    timingState = 'idle';
    posBuffer.length = 0;
    trajectoryPoints = [];
    trajLastDx = 0;
    timingStatus = 'Warte auf Linie A…';
    timingResultMs = null;
    _syncTimingDOM();
    renderCanvas();
}

function _updateTrajectory(msg, cx) {
    // Get normalized y center too
    let cy = 0.5;
    const d = lastDetection || msg;
    if (d) {
        const isPixel = d.y > 1 || d.height > 1;
        if (d.y != null && d.height != null) {
            cy = isPixel ? (d.y + d.height / 2) / 960 : d.y + d.height / 2;
        }
    }

    if (trajectoryPoints.length > 0) {
        const dx = cx - trajectoryPoints[trajectoryPoints.length - 1].cx;
        // Detect direction reversal: current dx opposes previous direction by threshold
        if (Math.abs(dx) > DIRECTION_FLIP_THRESHOLD &&
            trajLastDx !== 0 &&
            Math.sign(dx) !== Math.sign(trajLastDx)) {
            trajectoryPoints = [];
            console.log('[Traj] Richtungswechsel erkannt – Trajektorie zurückgesetzt');
        }
        if (Math.abs(dx) > 0.001) trajLastDx = dx;
    }

    trajectoryPoints.push({ cx, cy });
    if (trajectoryPoints.length > TRAJ_MAX) trajectoryPoints.shift();
}

function _updateFps() {
    const now = Date.now();
    fpsTimestamps.push(now);
    // Keep only timestamps within last 2 seconds
    fpsTimestamps = fpsTimestamps.filter(t => now - t < 2000);
    currentFps = fpsTimestamps.length / 2;
}

// Start the application
document.addEventListener('DOMContentLoaded', () => {
    initSocketIO();
    initializeConfidenceSlider();
    initializeTriggerLines();
    renderDetections();

    // Popover logic
    const confidencePopoverText = "Minimum confidence score for detected objects. Lower values show more results but may include false positives.";
    const feedbackPopoverText = "When the camera detects an object like cat, cell phone, clock, cup, dog or potted plant, a picture and a message will be shown here.";

    document.querySelectorAll('.info-btn.confidence').forEach(img => {
        const popover = img.nextElementSibling;
        img.addEventListener('mouseenter', () => {
            popover.textContent = confidencePopoverText;
            popover.style.display = 'block';
        });
        img.addEventListener('mouseleave', () => {
            popover.style.display = 'none';
        });
    });

    document.querySelectorAll('.info-btn.feedback').forEach(img => {
        const popover = img.nextElementSibling;
        img.addEventListener('mouseenter', () => {
            popover.textContent = feedbackPopoverText;
            popover.style.display = 'block';
        });
        img.addEventListener('mouseleave', () => {
            popover.style.display = 'none';
        });
    });
});

function initSocketIO() {
    socket.on('connect', () => {
        if (errorContainer) {
            errorContainer.style.display = 'none';
            errorContainer.textContent = '';
        }
    });

    socket.on('disconnect', () => {
        if (errorContainer) {
            errorContainer.textContent = 'Connection to the board lost. Please check the connection.';
            errorContainer.style.display = 'block';
        }
    });

    socket.on('detection', async (message) => {
        checkTriggerLines(message);
        lastDetection = message;
        printDetection(message);
        renderDetections();
        renderCanvas();
    });

}

function updateFeedback(detection) {
    const objectInfo = {
        "cat": { text: "Meow!", gif: "cat.webp" },
        "cell phone": { text: "Stay connected", gif: "phone.webp" },
        "clock": { text: "Time to go", gif: "clock.webp" },
        "cup": { text: "Need a break?", gif: "cup.webp" },
        "dog": { text: "Walkies?", gif: "dog.webp" },
        "potted plant": { text: "Glow your ideas!", gif: "plant.webp" }
    };

    if (detection && objectInfo[detection.content]) {
        const info = objectInfo[detection.content];
        const confidence = Math.floor(detection.confidence * 100);
        feedbackContentElement.innerHTML = `
            <div class="feedback-detection">
                <div class="percentage">${confidence}%</div>
                <img src="img/${info.gif}" alt="${detection.content}">
                <p>${info.text}</p>
            </div>
        `;
    } else {
        feedbackContentElement.innerHTML = `
            <img src="img/stars.svg" alt="Stars">
            <p class="feedback-text">System response will appear here</p>
        `;
    }
}

function printDetection(newDetection) {
    scans.unshift(newDetection);
    if (scans.length > MAX_RECENT_SCANS) { scans.pop(); }
}

// Function to render the list of scans
function renderDetections() {
    // Clear the list
    recentDetectionsElement.innerHTML = ``;

    if (scans.length === 0) {
        recentDetectionsElement.innerHTML = `
            <div class="no-recent-scans">
                <img src="./img/no-face.svg">
                No object detected yet
            </div>
        `;
        return;
    }

    scans.forEach((scan) => {
        const row = document.createElement('div');
        row.className = 'scan-container';

        // Create a container for content and time
        const cellContainer = document.createElement('span');
        cellContainer.className = 'scan-cell-container cell-border';

        // Content (text + icon)
        const contentText = document.createElement('span');
        contentText.className = 'scan-content';
		const value = scan.confidence;
		const result = Math.floor(value * 1000) / 10;
        contentText.innerHTML = `${result}% - ${scan.content}`;

        // Time
        const timeText = document.createElement('span');
        timeText.className = 'scan-content-time';
        timeText.textContent = new Date(scan.timestamp).toLocaleString('it-IT').replace(',', ' -');

        // Append content and time to the container
        cellContainer.appendChild(contentText);
        cellContainer.appendChild(timeText);

        row.appendChild(cellContainer);
        recentDetectionsElement.appendChild(row);
    });
}


function initializeConfidenceSlider() {
    const confidenceSlider = document.getElementById('confidenceSlider');
    const confidenceInput = document.getElementById('confidenceInput');
    const confidenceResetButton = document.getElementById('confidenceResetButton');

    confidenceSlider.addEventListener('input', updateConfidenceDisplay);
    confidenceSlider.addEventListener('input', () => { confidenceSlider.dataset.userChanged = 'true'; });
    confidenceInput.addEventListener('input', handleConfidenceInputChange);
    confidenceInput.addEventListener('blur', validateConfidenceInput);
    updateConfidenceDisplay();

    confidenceResetButton.addEventListener('click', (e) => {
        if (e.target.classList.contains('reset-icon') || e.target.closest('.reset-icon')) {
            resetConfidence();
        }
    });
}

function handleConfidenceInputChange() {
    const confidenceInput = document.getElementById('confidenceInput');
    const confidenceSlider = document.getElementById('confidenceSlider');

    let value = parseFloat(confidenceInput.value);

    if (isNaN(value)) value = 0.5;
    if (value < 0) value = 0;
    if (value > 1) value = 1;

    confidenceSlider.value = value;
    updateConfidenceDisplay();
}

function validateConfidenceInput() {
    const confidenceInput = document.getElementById('confidenceInput');
    let value = parseFloat(confidenceInput.value);

    if (isNaN(value)) value = 0.5;
    if (value < 0) value = 0;
    if (value > 1) value = 1;

    confidenceInput.value = value.toFixed(2);

    handleConfidenceInputChange();
}

function updateConfidenceDisplay() {
    const confidenceSlider = document.getElementById('confidenceSlider');
    const confidenceInput = document.getElementById('confidenceInput');
    const confidenceValueDisplay = document.getElementById('confidenceValueDisplay');
    const sliderProgress = document.getElementById('sliderProgress');

    const value = parseFloat(confidenceSlider.value);
    if (confidenceSlider.dataset.userChanged === 'true') {
        socket.emit('override_th', value); // nur bei Benutzerinteraktion senden
    }
    const percentage = (value - confidenceSlider.min) / (confidenceSlider.max - confidenceSlider.min) * 100;

    const displayValue = value.toFixed(2);
    confidenceValueDisplay.textContent = displayValue;

    if (document.activeElement !== confidenceInput) {
        confidenceInput.value = displayValue;
    }

    sliderProgress.style.width = percentage + '%';
    confidenceValueDisplay.style.left = percentage + '%';
}

function resetConfidence() {
    const confidenceSlider = document.getElementById('confidenceSlider');
    const confidenceInput = document.getElementById('confidenceInput');

    confidenceSlider.value = '0.5';
    confidenceSlider.dataset.userChanged = 'true';
    confidenceInput.value = '0.50';
    updateConfidenceDisplay();
}

function renderCanvas() {
    const canvas = document.getElementById('triggerCanvas');
    if (!canvas) return;
    const container = document.getElementById('videoFeedContainer');
    canvas.width  = container.offsetWidth  || 1024;
    canvas.height = container.offsetHeight || 768;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    _drawLine(ctx, lineA, '#8b1a1a', 'Linie A', hoverLine === 'A' || draggingLine === 'A', canvas.height);
    _drawLine(ctx, lineB, '#E05A2B', 'Linie B', hoverLine === 'B' || draggingLine === 'B', canvas.height);
    _drawTrajectory(ctx, canvas.width, canvas.height);
    _drawBoundingBox(ctx, canvas.width, canvas.height);
    _drawTimingOverlay(ctx, canvas.width, canvas.height);
    _drawFps(ctx, canvas.width);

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

function _drawLine(ctx, x, color, label, highlighted, canvasHeight) {
    const scaleX = ctx.canvas.width / 1280;
    const cx = x * scaleX;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = highlighted ? 3 : 2;
    ctx.setLineDash([8, 4]);
    if (highlighted) {
        ctx.shadowColor = color;
        ctx.shadowBlur = 10;
    }
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, canvasHeight);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.shadowBlur = 0;
    ctx.fillStyle = color;
    ctx.font = `bold ${highlighted ? 14 : 13}px sans-serif`;
    ctx.textAlign = 'center';
    const textW = ctx.measureText(label).width + 12;
    ctx.fillRect(cx - textW / 2, 6, textW, 20);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, cx, 20);
    ctx.restore();
}

function _drawTrajectory(ctx, w, h) {
    if (trajectoryPoints.length < 2) return;
    ctx.save();
    ctx.setLineDash([]);
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const n = trajectoryPoints.length;
    for (let i = 1; i < n; i++) {
        const alpha = 0.15 + 0.85 * (i / n);
        // Color: white -> yellow -> orange based on state
        const hue = timingState === 'timing' ? 45 : (timingState === 'done' ? 120 : 200);
        ctx.strokeStyle = `hsla(${hue}, 100%, 65%, ${alpha})`;
        ctx.beginPath();
        ctx.moveTo(trajectoryPoints[i - 1].cx * w, trajectoryPoints[i - 1].cy * h);
        ctx.lineTo(trajectoryPoints[i].cx * w, trajectoryPoints[i].cy * h);
        ctx.stroke();
    }
    // Draw dot at latest position
    const last = trajectoryPoints[n - 1];
    ctx.fillStyle = timingState === 'timing' ? '#FFD700' : (timingState === 'done' ? '#4DF0C0' : '#fff');
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(last.cx * w, last.cy * h, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function _drawFps(ctx, w) {
    if (currentFps <= 0) return;
    ctx.save();
    ctx.font = 'bold 13px Arial, sans-serif';
    ctx.textAlign = 'right';
    const label = `${currentFps.toFixed(1)} fps`;
    const textW = ctx.measureText(label).width + 10;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(w - textW - 4, 4, textW + 4, 22);
    ctx.fillStyle = '#aef';
    ctx.fillText(label, w - 8, 20);
    ctx.restore();
}

function _drawBoundingBox(ctx, w, h) {
    if (!lastDetection) return;
    const d = lastDetection;
    if (d.x == null || d.y == null || d.width == null || d.height == null) return;

    // Coords may be pixel-space (>1) or normalized (0-1).
    // Determine scale by checking if values look like pixels.
    const isPixel = d.x > 1 || d.y > 1 || d.width > 1 || d.height > 1;
    // The framework image is 1280x960 (4:3). Use canvas dimensions to scale.
    const scaleX = isPixel ? w / 1280 : w;
    const scaleY = isPixel ? h / 960  : h;

    const bx = d.x * scaleX;
    const by = d.y * scaleY;
    const bw = d.width  * scaleX;
    const bh = d.height * scaleY;

    const label = `${d.content} (${(d.confidence * 100).toFixed(0)}%)`;
    ctx.save();
    ctx.strokeStyle = '#8b1a1a';
    ctx.lineWidth = 2;
    ctx.setLineDash([]);
    ctx.strokeRect(bx, by, bw, bh);
    // Label background
    ctx.font = 'bold 13px Arial, sans-serif';
    const textW = ctx.measureText(label).width + 10;
    ctx.fillStyle = '#8b1a1a';
    ctx.fillRect(bx, by - 22, textW, 20);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, bx + 5, by - 7);
    ctx.restore();
}

function _drawTimingOverlay(ctx, w, h) {
    const barH = 38;
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
    ctx.fillRect(0, h - barH, w, barH);
    if (timingResultMs !== null) {
        ctx.fillStyle = '#4DF0C0';
        ctx.font = 'bold 22px "Roboto Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText((timingResultMs / 1000).toFixed(3) + ' s', w / 2, h - barH / 2 + 8);
    } else {
        ctx.fillStyle = '#ddd';
        ctx.font = '13px "Open Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(timingStatus, w / 2, h - barH / 2 + 5);
    }
    ctx.restore();
}

// --- Fireworks ---
function triggerFireworks(line) {
    const canvas = document.getElementById('triggerCanvas');
    if (!canvas) return;
    const scaleX = (canvas.width || 1024) / 1280;
    const cx = (line === 'A' ? lineA : lineB) * scaleX;
    const cy = (canvas.height || 768) * 0.5;
    const count = line === 'B' ? 110 : 65;
    for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 2 + Math.random() * (line === 'B' ? 8 : 5);
        particles.push({
            x: cx, y: cy,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 1.5,
            alpha: 1,
            color: `hsl(${Math.floor(Math.random() * 360)}, 90%, 60%)`,
            size: 2 + Math.random() * (line === 'B' ? 5 : 3.5),
            decay: 0.012 + Math.random() * 0.016,
        });
    }
    if (!animFrameId) _animateLoop();
}

function _animateLoop() {
    for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.18;
        p.alpha -= p.decay;
    }
    particles = particles.filter(p => p.alpha > 0.01);
    renderCanvas();
    if (particles.length > 0) {
        animFrameId = requestAnimationFrame(_animateLoop);
    } else {
        animFrameId = null;
    }
}

// --- Canvas drag handling ---
function _getCanvasX(e, canvas) {
    const rect = canvas.getBoundingClientRect();
    return (e.clientX - rect.left) * (canvas.width / rect.width);
}

function _nearLine(canvasX, canvas) {
    const scaleX = canvas.width / 1280;
    const threshold = Math.max(10, scaleX * 12);
    if (Math.abs(canvasX - lineA * scaleX) < threshold) return 'A';
    if (Math.abs(canvasX - lineB * scaleX) < threshold) return 'B';
    return null;
}

function initializeTriggerLines() {
    const canvas = document.getElementById('triggerCanvas');
    const resetBtn = document.getElementById('timingResetButton');

    canvas.addEventListener('mousedown', (e) => {
        const cx = _getCanvasX(e, canvas);
        const near = _nearLine(cx, canvas);
        if (near) {
            draggingLine = near;
            canvas.style.cursor = 'ew-resize';
            e.preventDefault();
        }
    });

    canvas.addEventListener('mousemove', (e) => {
        const cx = _getCanvasX(e, canvas);
        if (draggingLine) {
            const val = Math.round(cx / (canvas.width / 1280));
            const clamped = Math.max(0, Math.min(1280, val));
            if (draggingLine === 'A') lineA = clamped;
            else lineB = clamped;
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

    canvas.addEventListener('mouseup', () => {
        draggingLine = null;
    });

    canvas.addEventListener('mouseleave', () => {
        draggingLine = null;
        if (hoverLine !== null) {
            hoverLine = null;
            canvas.style.cursor = 'default';
            renderCanvas();
        }
    });

    if (resetBtn) resetBtn.addEventListener('click', resetTiming);

    document.getElementById('dynamicIframe').addEventListener('load', renderCanvas);
    window.addEventListener('resize', renderCanvas);
    const ro = new ResizeObserver(renderCanvas);
    ro.observe(document.getElementById('videoFeedContainer'));

    renderCanvas();
}
