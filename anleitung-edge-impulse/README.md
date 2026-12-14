# Anleitung: Eigenes Objekterkennungs-Modell mit Edge Impulse trainieren

Diese Anleitung zeigt Schritt für Schritt, wie ihr in **Edge Impulse** ein eigenes
KI-Modell zur Objekterkennung trainiert und es mit **Arduino App Lab** auf den
**Arduino UNO Q** bringt. Als Beispiel dient der Palette-Detektor: Das Modell soll
Werkstückträger (Paletten) im Kamerabild finden, damit die App die Durchlaufzeit
pro Station messen kann.

Die roten Markierungen in den Bildern zeigen, wo ihr klicken müsst.

## Überblick

| Schritt | Wo? | Was passiert? |
|---|---|---|
| 1 | Edge Impulse | Konto anlegen |
| 2 | Arduino App Lab | Beispiel-App kopieren, Training starten |
| 3 | Edge Impulse | Projekt anlegen |
| 4 | Edge Impulse | Bilder hochladen |
| 5 | Edge Impulse | Paletten in den Bildern markieren (labeln) |
| 6 | Edge Impulse | Impulse anlegen (Bildgröße, Verarbeitung, Modelltyp) |
| 7 | Edge Impulse | Merkmale erzeugen und Modell trainieren |
| 8 | Edge Impulse | Modell mit Testdaten prüfen |
| 9 | Arduino App Lab | Modell herunterladen und App starten |

## Was ihr braucht

- Arduino UNO Q mit USB-Kamera und USB-C-Hub mit eigener Stromversorgung (5 V, 3 A)
- Einen PC mit **Arduino App Lab**
- Ein Konto bei **Edge Impulse** (siehe Schritt 1)
- Möglichst viele Fotos von den Paletten, aufgenommen mit derselben Kamera und
  aus derselben Perspektive, in der das Modell später arbeiten soll.
  Die Fotos könnt ihr direkt mit dem Arduino UNO Q aufnehmen, zum Beispiel mit der App
  [webcamcapture](https://github.com/FlowTheTensor/webcamcapture).

> **Tipp zu den Fotos:** Je abwechslungsreicher die Bilder, desto besser erkennt das
> Modell später die Paletten. Fotografiert die Palette an verschiedenen Stellen im
> Bild, bei unterschiedlichem Licht, mit und ohne Werkstück und auch Bilder ganz ohne
> Palette.

---

## Schritt 1: Konto bei Edge Impulse anlegen

Öffnet <https://studio.edgeimpulse.com/login> und legt ein Konto **mit E-Mail-Adresse
und Passwort** an.

> **Wichtig:** Meldet euch **nicht** über GitHub oder Google an. Arduino App Lab fragt
> später nach E-Mail und Passwort eures Edge-Impulse-Kontos. Ein Konto, das nur über
> GitHub oder Google angemeldet ist, hat kein eigenes Passwort.

## Schritt 2: Beispiel-App in Arduino App Lab kopieren

1. Öffnet Arduino App Lab und sucht unter den Beispielen **Detect Objects on Camera**.

   ![Beispiel "Detect Objects on Camera"](bilder/01-beispiel-detect-objects.png)

2. Klickt auf **Copy and edit app**. Damit entsteht eine eigene Kopie, die ihr verändern dürft.

   ![Schaltfläche "Copy and edit app"](bilder/02-copy-and-edit.png)

3. Klickt links unter **Bricks** auf **Video Object Detection** und öffnet den Reiter
   **AI models**. Dort seht ihr die mitgelieferten Modelle. Ganz unten klickt ihr auf
   **Train new AI model**. Damit öffnet sich Edge Impulse im Browser.

   ![Reiter "AI models" mit "Train new AI model"](bilder/03-app-lab-ai-models.png)

## Schritt 3: Projekt in Edge Impulse anlegen

Klickt in Edge Impulse auf **Create new project** und gebt dem Projekt einen
aussagekräftigen Namen, zum Beispiel `PaletteDetector`.

![Neues Projekt anlegen](bilder/04-neues-projekt.png)

> Im kostenlosen Konto sind nur wenige private Projekte möglich (im Bild: 3).
> Löscht alte Testprojekte, wenn ihr an die Grenze stoßt.

## Schritt 4: Bilder hochladen

Wählt links **Data acquisition** und klickt auf **Add data**. Ladet eure Fotos hoch.
Edge Impulse teilt die Bilder dabei automatisch in **Trainingsdaten** und
**Testdaten** auf. Mit den Trainingsdaten lernt das Modell, mit den Testdaten prüft ihr
es später in Schritt 8.

![Data acquisition und "Add data"](bilder/05-data-acquisition.png)

## Schritt 5: Paletten markieren (labeln)

Das Modell muss lernen, **wo** im Bild eine Palette ist. Dazu zeichnet ihr in jedem Bild
einen Rahmen (Bounding Box) um jede Palette.

1. Öffnet oben den Reiter **Labeling queue**. Die Zahl in Klammern zeigt, wie viele
   Bilder noch nicht markiert sind.

   ![Reiter "Labeling queue"](bilder/06-labeling-queue.png)

2. Stellt oben rechts bei **Label suggestions** die Option **Track objects between
   frames** ein. Dann schlägt Edge Impulse im nächsten Bild den Rahmen an der Stelle
   vor, an der die Palette zuletzt war. Das spart viel Arbeit, wenn die Bilder aus einer
   Bildfolge stammen.
3. Zieht mit der Maus einen Rahmen eng um die Palette.
4. Gebt als Label `Palette` ein und klickt auf **Set label**. Schreibt das Label
   immer gleich, sonst entstehen mehrere Klassen.
5. Klickt auf **Save labels**. Das nächste Bild erscheint.

   ![Label setzen und speichern](bilder/07-label-setzen.png)

Wiederholt das, bis die Labeling queue leer ist. Bilder ohne Palette speichert ihr
einfach ohne Rahmen.

## Schritt 6: Impulse anlegen

Ein *Impulse* beschreibt den ganzen Ablauf im Modell: welche Bilder hineingehen, wie sie
vorverarbeitet werden und welches Lernverfahren daraus lernt.

1. Wählt links **Impulse design → Create impulse**. Beim ersten Mal erscheint das
   Fenster **Configure your target device**. Wählt als **Target device**
   **Arduino UNO Q (Qualcomm QRB2210)** und klickt auf **Save**.

   ![Zielgerät Arduino UNO Q auswählen](bilder/08-zielgeraet.png)

2. Stellt im Block **Image data** die Bildgröße ein (im Beispiel 96 × 96 Pixel) und als
   **Resize mode** **Fit shortest axis**.
3. Fügt über **Add a processing block** den Block **Image** hinzu.
4. Fügt über **Add a learning block** den Block **Object Detection (Images)** hinzu.
5. Rechts unter **Output features** muss jetzt `1 (Palette)` stehen.
   Klickt auf **Save Impulse**.

   ![Fertiger Impulse](bilder/09-impulse.png)

> **Warum so klein?** Das Modell soll auf dem Arduino schnell rechnen. 96 × 96 Pixel
> reichen, um eine Palette zu erkennen, und halten die Rechenzeit niedrig.

## Schritt 7: Merkmale erzeugen und Modell trainieren

1. Wählt links **Image**. Lasst die **Color depth** auf **RGB** und klickt auf
   **Save parameters**.

   ![Bildparameter speichern](bilder/10-image-parameter.png)

2. Es öffnet sich der Reiter **Generate features**. Klickt auf **Generate features**.
   Edge Impulse bereitet jetzt alle Trainingsbilder auf.

   ![Merkmale erzeugen](bilder/11-features.png)

3. Wählt links **Object detection**. Hier stellt ihr das Training ein. Für den Anfang
   reichen die Vorgaben:
   - **Number of training cycles:** 60 (so oft geht das Modell alle Trainingsbilder durch)
   - **Learning rate:** 0.001
   - **Training processor:** CPU
   - **Data augmentation:** angehakt (Edge Impulse verändert die Bilder beim Training
     leicht, zum Beispiel gespiegelt oder heller, damit das Modell robuster wird)

   Als Modell ist **FOMO (Faster Objects, More Objects) MobileNetV2 0.35** voreingestellt.
   Über **Choose a different model** könnt ihr ein anderes Modell wählen.

4. Klickt auf **Save & train** und wartet, bis rechts unter **Training output** das
   Ergebnis erscheint.

   ![Training einstellen und starten](bilder/12-training.png)

## Schritt 8: Modell mit Testdaten prüfen

Wählt links **Model testing** und klickt auf **Classify all**. Das Modell bekommt jetzt
die Testbilder, die es beim Training nie gesehen hat. Die Spalte **Result** zeigt, wie
gut es die Paletten findet.

![Model testing mit "Classify all"](bilder/13-model-testing.png)

Ist das Ergebnis schlecht, helfen meist mehr und abwechslungsreichere Bilder
(Schritt 4 und 5) oder mehr Trainingszyklen (Schritt 7).

## Schritt 9: Modell in Arduino App Lab herunterladen

1. Wechselt zurück zu Arduino App Lab, wieder zu **Video Object Detection → AI models**.
2. Euer Edge-Impulse-Projekt steht jetzt in der Liste. Klickt bei eurem Projekt auf
   **Download**. Meldet euch dabei mit der E-Mail und dem Passwort eures
   Edge-Impulse-Kontos an (siehe Schritt 1).

   ![Modell herunterladen](bilder/14-download.png)

3. Wählt euer Modell in der Liste aus und startet die App oben rechts mit **Run**.

In der Datei `app.yaml` steht danach, welches Modell der Brick verwendet. Beim
Palette-Detektor sieht das so aus:

```yaml
bricks:
- arduino:video_object_detection:
    model: ei-model-847475-9
    variables:
      EI_OBJ_DETECTION_MODEL: /home/arduino/.arduino-bricks/ei-models/paletteDetector.eim
```

---

## Häufige Probleme

| Problem | Mögliche Ursache |
|---|---|
| Arduino App Lab nimmt das Passwort nicht an | Konto wurde über GitHub oder Google angelegt (siehe Schritt 1) |
| Euer Projekt erscheint nicht unter **AI models** | Beim Impulse wurde nicht **Arduino UNO Q** als Target device gewählt (Schritt 6) |
| Unter **Output features** stehen mehrere Klassen | Label unterschiedlich geschrieben, z. B. `Palette` und `palette` (Schritt 5) |
| Modell erkennt die Paletten schlecht | Zu wenige oder zu ähnliche Bilder, Kamera stand beim Fotografieren anders als im Betrieb |

## Weiterführende Links

- [Edge Impulse: Run Arduino App Lab](https://docs.edgeimpulse.com/hardware/deployments/run-arduino-app-lab)
- [Arduino Blog: Train and deploy your own AI models in Arduino App Lab](https://blog.arduino.cc/2026/03/04/train-and-deploy-your-own-ai-models-in-arduino-app-lab-now-fully-integrated-with-edge-impulse/)
