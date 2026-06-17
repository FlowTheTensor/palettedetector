# SPDX-FileCopyrightText: Copyright (C) Arduino s.r.l. and/or its affiliated companies
#
# SPDX-License-Identifier: MPL-2.0

from arduino.app_utils import App
from arduino.app_bricks.web_ui import WebUI
from arduino.app_bricks.video_objectdetection import VideoObjectDetection
from datetime import datetime, UTC

ui = WebUI()
detection_stream = VideoObjectDetection(confidence=0.5, debounce_sec=0.0)

def safe_override_threshold(sid, threshold):
  try:
    detection_stream.override_threshold(threshold)
  except AttributeError:
    pass  # Modell noch nicht initialisiert

ui.on_message("override_th", safe_override_threshold)

# Register a callback for when all objects are detected
def send_detections_to_ui(detections: dict):
  for key, values in detections.items():
    for value in values:
      bb = value.get("bounding_boxes", [{}])[0] if value.get("bounding_boxes") else value
      entry = {
        "content": key,
        "confidence": value.get("value", value.get("confidence")),
        "timestamp": datetime.now(UTC).isoformat(),
        "x": bb.get("x"),
        "y": bb.get("y"),
        "width": bb.get("width"),
        "height": bb.get("height"),
      }
      ui.send_message("detection", message=entry)

detection_stream.on_detect_all(send_detections_to_ui)

App.run()
