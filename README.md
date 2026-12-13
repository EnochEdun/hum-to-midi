# Hum-to-MIDI

A desktop app where it records you hum a melody and turns it into notes you can see and hear on a piano roll.

> **Status: in progress.** The core pipeline and some editing tools work. (see the roadmap below.)

![Display the screenshot of the piano roll here](docs-public/Hum-to-MIDI-demo.png)

## What it does

- Records audio from your microphone
- Detects pitch over time using [Pitchy](https://github.com/ianprime0509/pitchy)
- Converts frequencies (Hz) to musical notes and smooths them into sustained notes
- Cleans up fragmented detections with median filtering and a minimum-note-duration threshold
- Displays notes on an interactive piano roll with labels, and plays them back
- Editing: select notes, delete (Delete/Backspace or right-click), multi-step undo/redo (Ctrl+Z / Ctrl+Y)
- BPM input with grid-snapping math (visual grid lines in progress)

## Technologies

Electron, JavaScript, Web Audio API, Pitchy, esbuild (bundling)

## How to Run

This requires Node.js 22.12 or newer (needed by Electron 43)

```bash
git clone https://github.com/YOUR-USERNAME/hum-to-midi.git
cd hum-to-midi
npm install
npm start
```

`npm start` bundles the renderer with esbuild, then launches the app. Please allow microphone access when prompted, otherwise functionality is compromised.

## How it works

The recoded audio is decoded into raw samples and analyzed in windows with Pitchy. Each result is then filtered by clarify and range, converted to the nearest note, smoothed with a median filter, and then merged into sustained notes.
The full recording is processed after you press Stop, which favors accuracy over live display and can be played back.

## Roadmap

- [ ] Draw grid lines on the piano roll
- [ ] Move and resize notes (snapping to the grid)
- [ ] Export to a MIDI file
- [ ] More underway

## License

ISC