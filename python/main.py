# SPDX-FileCopyrightText: Copyright (C) Arduino s.r.l. and/or its affiliated companies
#
# SPDX-License-Identifier: MPL-2.0

import os
import json
import queue
import threading
from datetime import datetime, UTC

from flask import Flask, send_from_directory, Response, request

from arduino.app_utils import App
from arduino.app_bricks.video_objectdetection import VideoObjectDetection

# ── Paths ─────────────────────────────────────────────────────────────────────
BASE_DIR   = os.path.dirname(os.path.abspath(__file__))
ASSETS_DIR = os.path.join(BASE_DIR, '..', 'assets')

# ── Flask ─────────────────────────────────────────────────────────────────────
flask_app = Flask(__name__, static_folder=ASSETS_DIR, static_url_path='')

# SSE client queues – one per connected browser tab
_clients: list[queue.Queue] = []
_clients_lock = threading.Lock()

def _broadcast(data: dict):
    msg = 'data: ' + json.dumps(data) + '\n\n'
    with _clients_lock:
        for q in list(_clients):
            try:
                q.put_nowait(msg)
            except queue.Full:
                pass

@flask_app.route('/')
def index():
    return send_from_directory(ASSETS_DIR, 'index.html')

@flask_app.route('/events')
def events():
    q = queue.Queue(maxsize=50)
    with _clients_lock:
        _clients.append(q)
    def generate():
        try:
            while True:
                msg = q.get(timeout=30)
                yield msg
        except (GeneratorExit, queue.Empty):
            pass
        finally:
            with _clients_lock:
                try:
                    _clients.remove(q)
                except ValueError:
                    pass
    return Response(generate(), mimetype='text/event-stream',
                    headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})

@flask_app.route('/threshold', methods=['POST'])
def set_threshold():
    data = request.get_json(silent=True) or {}
    val = data.get('value')
    if val is not None:
        try:
            detection_stream.override_threshold(float(val))
        except (AttributeError, ValueError):
            pass
    return '', 204

# ── Detection brick ───────────────────────────────────────────────────────────
detection_stream = VideoObjectDetection(confidence=0.5, debounce_sec=0.0)

# Source image dimensions (camera: 640×480)
_src_w = 640
_src_h = 480

def send_detections(detections: dict):
    for key, values in detections.items():
        for value in values:
            bb = value.get('bounding_box_xyxy')
            if bb and len(bb) == 4:
                x1, y1, x2, y2 = bb
                x, y, width, height = x1, y1, x2 - x1, y2 - y1
            else:
                bbs = value.get('bounding_boxes') or []
                b   = bbs[0] if bbs else {}
                x      = b.get('x',      value.get('x'))
                y      = b.get('y',      value.get('y'))
                width  = b.get('width',  value.get('width'))
                height = b.get('height', value.get('height'))
            entry = {
                'content':    key,
                'confidence': value.get('confidence', value.get('value')),
                'timestamp':  datetime.now(UTC).isoformat(),
                'x':          x,
                'y':          y,
                'width':      width,
                'height':     height,
                'src_w':      _src_w,
                'src_h':      _src_h,
            }
            _broadcast(entry)

detection_stream.on_detect_all(send_detections)

# ── Start ─────────────────────────────────────────────────────────────────────
threading.Thread(target=App.run, daemon=True).start()
flask_app.run(host='0.0.0.0', port=80, threaded=True)
