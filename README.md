# Wegerzähler

Web-App fürs iPhone: erzählt beim Autofahren Interessantes über Orte, an denen man vorbeifährt (Texte aus Wikipedia, im Kindermodus aus Klexikon/MiniKlexikon).

**Öffnen:** https://tobias-tech6000.github.io/wegerzaehler/ in Safari → Teilen → „Zum Home-Bildschirm“.

Texte: Wikipedia / Klexikon, CC BY-SA 4.0.

## Verwendete freie Bausteine

| Teil | Ordner | Lizenz |
|---|---|---|
| Stimmen „Thorsten“, „Thorsten emotional“ und „Kerstin“ (Piper) | `voices/` | CC0 |
| Stimmen „Ramona“ und „Eva“ (Piper, M-AILABS-Datensatz) | `voices/` | M-AILABS-Lizenz (frei nutzbar, siehe https://www.caito.de/2019/01/03/the-m-ailabs-speech-dataset/) |
| Piper-Phonemizer mit espeak-ng (über `@diffusionstudio/piper-wasm`, `@diffusionstudio/vits-web`) | `vendor/piper/` | MIT; espeak-ng: GPL-3.0 (Quelle: https://github.com/espeak-ng/espeak-ng) |
| ONNX Runtime Web 1.20.1 | `vendor/ort/` | MIT |
