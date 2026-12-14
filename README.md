
# Palette Detektor – Zeitmessung

Erkennt Paletten im Live-Videobild und misst die Zeit, die eine Palette benötigt, um zwei konfigurierbare Trigger-Linien zu passieren.
Funktioniert nicht, da Arduino Brick zur Video-Objekt-Erkennung einen webserver mit socket.io startet, der 

## Funktionsweise

Ein USB-Kamera-Stream wird kontinuierlich durch ein KI-Modell analysiert (`video_objectdetection` Brick). Wird eine Palette erkannt, liefert das Modell eine Bounding Box mit Position und Größe. Die App berechnet daraus den Mittelpunkt der Palette und prüft, ob dieser eine der beiden einstellbaren Trigger-Linien (A und B) überschreitet.

- **Linie A** gekreuzt → Stoppuhr startet
- **Linie B** gekreuzt → Stoppuhr stoppt, Ergebnis wird unten im Videobild eingeblendet

Die Messung funktioniert unabhängig von der Fahrtrichtung.

## Verwendete Bricks

| Brick | Funktion |
|---|---|
| `web_ui` | Web-Interface, WebSocket-Kommunikation zwischen Backend und Browser |
| `video_objectdetection` | Objekterkennung im Live-Kamerabild, liefert Bounding Boxes |

## Eigenes Modell trainieren

Wie ihr das Modell zur Palettenerkennung in Edge Impulse trainiert und auf den Arduino UNO Q bringt, steht Schritt für Schritt in der [Anleitung Edge Impulse](anleitung-edge-impulse/README.md).

## Hardware

- Arduino UNO Q
- USB-Kamera
- USB-C-Hub mit externer Stromversorgung (5 V, 3 A)

## Bedienung

1. App starten (Arduino App Lab, Network Mode)
2. Browser öffnen: `<board-name>.local:7000`
3. **Trigger-Linien direkt im Bild verschieben** – Linie A (dunkelrot) und Linie B (orange) per Drag & Drop mit der Maus positionieren. Der Cursor wechselt zu ↔ wenn eine Linie erreichbar ist.
4. Palette durch das Bild fahren – die gemessene Zeit erscheint automatisch als Overlay am unteren Rand des Videobilds
5. **Zurücksetzen** (Button unten rechts im Bild) löscht die laufende Messung

> **Koordinaten:** Das Modell liefert normalisierte Koordinaten (0.0–1.0). Die Linienposition wird intern in 0–1280 px gespeichert und für den Vergleich automatisch normalisiert. Sollte die Kamera eine stark abweichende Auflösung haben, bleibt das Verhalten korrekt.

## Visuelles Feedback

| Ereignis | Feedback |
|---|---|
| Linie A überfahren | Partikel-Burst an der Linie, Status-Text im Bild |
| Linie B überfahren (Messung abgeschlossen) | Großes Feuerwerk, Zeit wird in Türkis eingeblendet |
| Linie hovern / ziehen | Linie leuchtet auf, Cursor wechselt zu ↔ |

## Datenstruktur (Detection-Nachricht)

```json
{
  "content": "Palette",
  "confidence": 0.53,
  "timestamp": "2026-06-17T10:00:00.000Z",
  "x": 0.34,
  "y": 0.42,
  "width": 0.18,
  "height": 0.09
}
```

> Koordinaten werden als normalisierte Werte (0.0–1.0) gesendet. Die App erkennt automatisch, ob Pixel- oder Normwerte vorliegen (`> 1` → durch 1280 dividieren).

## Projektstruktur

```
assets/
  index.html   – Web-Interface (Video-Stream groß oben, Steuerelemente unten)
  app.js        – Frontend-Logik: WebSocket, Drag-Linien, Feuerwerk, Canvas-Overlay
  style.css     – Styling (Design angelehnt an jakob-preh-schule Dashboard)
python/
  main.py       – Backend: Objekterkennung, Bounding-Box-Daten an UI senden
```
<img width="2297" height="1634" alt="PalettenDetektor" src="https://github.com/user-attachments/assets/5efde9f9-425f-461c-baac-a1f3bc5e0b81" />
