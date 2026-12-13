import { PitchDetector } from "pitchy";
const recordBtn = document.getElementById("recordBtn");

let mediaRecorder;
let audioChunks = [];
let isRecording = false;
let smoothedNotes = [];
let pianoRollLayout = null;
let selectedNoteIndex = null;
let undoStack = [];
let redoStack = [];
let bpm = 120;
const ref_BPM = 120;

recordBtn.addEventListener("click", async () => {
  console.log("Button clicked. isRecording is currently", isRecording);

  if (!isRecording) {
    //BEGIN RECORDING!!!
    //Ask the OS/Browser for microphone access, returns stream (async 'cause gotta wait for OS/user permission b4 resolving)
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      console.error("Mic access failed", err);
      return;
    }

    //Reset the undoStack and redoStack
    undoStack = [];
    redoStack = [];

    //Wraps a stream and capture it over time into usable data
    mediaRecorder = new MediaRecorder(stream);
    //Chunks of autio recorded periodically by mediaRecorder is stored in audioChunks
    audioChunks = [];

    // Fires repeatedly while recording, handing us chunks of audio DATA
    mediaRecorder.addEventListener("dataavailable", (event) => {
      audioChunks.push(event.data);
    });

    // Listen to MeidaRecorder's own 'stop' even which firesafter all data is delivered (before reporting)
    mediaRecorder.addEventListener("stop", async (event) => {
      console.log(
        "Recording fully stopped. Chunks captured:",
        audioChunks.length,
      );

      //Combine all recorded chunks into a single Blob
      //MediaRecorder on most systems records in WebM format by default
      const audioBlob = new Blob(audioChunks, { type: "audio/webm" });

      //Convert that Blob into raw bytes, then decode into actual numeric audio sample data a AudioContext can analyse:

      //Convert Step 1) coverts the Blob into raw bytes, necessary intermediate step b4 decoding
      const arrayBuffer = await audioBlob.arrayBuffer();
      //Convert Step 2) the Web Audio API's main object, needed for any real audio processing/analysis
      const audioContext = new AudioContext();
      //Convert Step 3) decodes the compress WebM audio into an AudioBuffer: actual numeric sample data represeting waveform (for Pitchy)
      const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);

      console.log("Decoded audio. Sample rate:", audioBuffer.sampleRate);
      console.log("Duration (seconds):", audioBuffer.duration);
      console.log("Total samples:", audioBuffer.length);

      //Now Acutally run Pitchy on the audio:

      //Channel 0 is the first audio channel and returns the raw waveform as numbers (for mono recordings, the only channel)
      const samples = audioBuffer.getChannelData(0);
      const sampleRate = audioBuffer.sampleRate;
      const windowSize = 2048;

      //creates a detector configured for exactly 2048-sample windows (requires fixed size for efficiency)
      const detector = PitchDetector.forFloat32Array(windowSize);
      const pitchReadings = [];

      //???: start + windowSize <= samples.length, stops before we'd try to grab a partial window past the end of the array
      for (
        let start = 0;
        start + windowSize <= samples.length;
        start += windowSize
      ) {
        //grabs a slice of the sample array without copying it (efficient), our current "window" to analyze
        const window = samples.subarray(start, start + windowSize);
        //returns [frequency, clarity]: the detected pitch in Hz, and a 0–1 confidence score (low = "this window was mostly noise/silence, not a clear pitch")
        const [frequency, clarity] = detector.findPitch(window, sampleRate);
        //converts our position in the sample array into an actual timestamp in seconds, so we know when in the recording each reading occurred
        const time = start / sampleRate;

        pitchReadings.push({ time, frequency, clarity });
      }
      console.log("Pitch readings:", pitchReadings);

      const CLARITY_THRESHOLD = 0.9; //Clarity
      const MIN_HUM_FREQUENCY = 80; //Hz
      const MAX_HUM_FREQUENCY = 1000; //Hz

      const validReadings = pitchReadings
        .filter(r => r.clarity >= CLARITY_THRESHOLD)
        .filter(r => r.frequency >= MIN_HUM_FREQUENCY && r.frequency <= MAX_HUM_FREQUENCY);
      
      const rawSemitones = validReadings.map(r => frequencyToRawSemitone(r.frequency));
      const smoothedSemitones = medianFilter(rawSemitones, 2);

      const detectedNotes = validReadings.map((r, i) => ({
        time: r.time,
        note: semitoneToNoteName(Math.round(smoothedSemitones[i])),
      }));

      console.log("Detected Notes:", detectedNotes);

      const FRAME_DURATION = windowSize / sampleRate;
      smoothedNotes = smoothNotes(detectedNotes, FRAME_DURATION);

      //A note lasting only one windo (FRAME DURATION) is the wobbly reading we experience, so require twise ( * 2) the full windows worth of duration
      //to count as a real reasonable and unable starting point
      const MIN_NOTE_DURATION = FRAME_DURATION * 2;
      smoothedNotes = filterShortNotes(smoothedNotes, MIN_NOTE_DURATION);

      console.log("Smoothed Notes:", smoothedNotes);
      drawPianoRoll(smoothedNotes);

    });

    mediaRecorder.start();
    isRecording = true;
    recordBtn.textContent = "Stop Recording";
    console.log("Recording started...");
  } else {
    //END RECORDING!!!
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.stop();
    }
    isRecording = false;
    recordBtn.textContent = "Start Recording";
  }
});

const NOTE_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
];

function frequencyToNote(frequency) {
  //The pin/reference, since notes are spaced by ratio, dividing by 440 gives us "how many times bigger/smaller is this frequency"
  const A4 = 440;
  //log2 converts that ratio into "how many octaves away" as a clean number, since each octave is a doubling
  //* 12 , converts octaves into semitones (12 semitones per octave), giving us a (likely fractional) semitone distance from A4
  const semitomesFromA4 = 12 * Math.log2(frequency / A4);
  //real hums are never perfectly in tune -> snap to the nearest semitone rather than keeping the messy decimal.
  const roundedSemitones = Math.round(semitomesFromA4);

  //this math handles wrapping semitone counts around the 12-note cycle correctly and calculating which octave number to attach
  const noteIndex = ((roundedSemitones % 12) + 12 + 9) % 12;
  const octave = 4 + Math.floor((roundedSemitones + 9) / 12);

  return NOTE_NAMES[noteIndex] + octave;
}

//Inverse of frequencyToNote, going from semitone count back to frequency
function noteToFrequenecy(noteName) {
  const semitone = noteToSemitone(noteName);
  const A4_SEMITONE = noteToSemitone("A4");
  const semitonesFromA4 = semitone - A4_SEMITONE;
  return 440 * Math.pow(2, semitonesFromA4 / 12);
}

//frequencyToNote, except it deliberately does not round -> we want the messy, precise decimal value so we can smooth it properly before rounding happens. semitoneToNoteName is the final rounding-and-naming step, now separated out so it only happens after smoothing.
function frequencyToRawSemitone(frequency) {
  const A4 = 440;
  const semitonesFromA4 = 12 * Math.log2(frequency / A4);
  return semitonesFromA4 + noteToSemitone("A4");
}
//semitoneToNoteName is the final rounding-and-naming step, now separated out so it only happens after smoothing.
function semitoneToNoteName(semitone) {
  const octave = Math.floor(semitone / 12);
  const noteIndex = ((semitone % 12) + 12) % 12;
  return NOTE_NAMES[noteIndex] + octave;
}

/*For each position i, grabe a small window of nearby values (clamped to prevent boundary breaks), sort that small neighborhood, and take the median value.
  windowRadius controls how wide teh neighborhood is (2 = 5 values total for 2 before, itself, and 2 after)*/
function medianFilter(values, windowRadius){
  const result = [];
  for (let i = 0; i < values.length; i++){
    const start = Math.max(0, i - windowRadius);
    const end = Math.min(values.length, i + windowRadius + 1);
    const neighborhood = values.slice(start, end).slice().sort((a, b) => a - b);
    const mid = Math.floor(neighborhood.length / 2);
    result.push(neighborhood[mid]);
  }

  return result;
}

/*Collapse consectuve values into a single "value + how long it lasted" called Run-Length Encoding (RLE) 
  Walk through detected notes, if current reading has teh same note as note current tracking, and its close in time 
  (allowing for one dropped/filtered-out window w/o breaking the note), extend the current notes duration.
  Else close out the previous note and start tracking a new one.*/
function smoothNotes(notes, frameDuration) {
  const smoothed = [];
  //tracks the note we're "in the middle of", null = haven't started one yeat
  let current = null;

  for (const reading of notes) {
    //Allowss a small time gap (1.5xone windows duration) btwn consecutive same-note readings...
    //A single dropped/filtered window in the middle of a sustained note doenst incorrectly split it into 2 seperate notes
    const closeEnoughInTime =
      current && reading.time - current.lastTime <= frameDuration * 1.5;

    //If the incoming reading matches the current note & isnt too far away in time, just extend lastTime to keep the note GOING
    if (current && current.note === reading.note && closeEnoughInTime) {
      current.lastTime = reading.time;
    } else {
      if (current) {
        smoothed.push({
          note: current.note,
          startTime: current.startTime,
          duration: current.lastTime - current.startTime + frameDuration,
        });
      }
      current = {
        note: reading.note,
        startTime: reading.time,
        lastTime: reading.time,
      };
    }
  }

  //After the loop, theres one last note open in current that's never closed. So handle that here
  if (current) {
    smoothed.push({
      note: current.note,
      startTime: current.startTime,
      //we add one full frames duration at the end bc lasTime marks the start of the last windo the note appeared in, not its end
      duration: current.lastTime - current.startTime + frameDuration,
    });
  }

  return smoothed;
}

function drawPianoRoll(notes) {
  const container = document.getElementById('pianoRoll');
  container.innerHTML = '';

  if (notes.length === 0) {
    pianoRollLayout = null;
    return;
  }

  const containerWidth = container.clientWidth;
  const containerHeight = container.clientHeight;

  const minTime = Math.min(...notes.map(n => n.startTime));
  const maxTime = Math.max(...notes.map(n => n.startTime + n.duration));
  const timeRange = maxTime - minTime || 1;

  const semitoneValues = notes.map(n => noteToSemitone(n.note));
  const minSemitone = Math.min(...semitoneValues);
  const maxSemitone = Math.max(...semitoneValues);
  const semitoneRange = (maxSemitone - minSemitone) || 1;

  const rowHeight = containerHeight / (semitoneRange + 2);

  pianoRollLayout = { container, containerWidth, containerHeight, minTime, timeRange, minSemitone, rowHeight };
  drawGridLines(container, containerWidth, containerHeight, minTime, timeRange);

  notes.forEach((note, index) => {
    const x = ((note.startTime - minTime) / timeRange) * containerWidth;
    const width = (note.duration / timeRange) * containerWidth;
    const semitone = noteToSemitone(note.note);
    const y = containerHeight - ((semitone - minSemitone + 1) * rowHeight);

    const noteDiv = document.createElement('div');
    noteDiv.className = 'note-bar';
    noteDiv.dataset.index = index;

    noteDiv.style.position = 'absolute';
    noteDiv.style.left = x + 'px';
    noteDiv.style.top = y + 'px';
    noteDiv.style.width = Math.max(width, 2) + 'px';
    noteDiv.style.height = (rowHeight - 2) + 'px';
    noteDiv.style.background = index === selectedNoteIndex ? '#ffa500' : '#4f8cff';
    noteDiv.style.color = '#fff';
    noteDiv.style.fontSize = '11px';
    noteDiv.style.fontFamily = 'sans-serif';
    noteDiv.style.boxSizing = 'border-box';
    noteDiv.style.paddingLeft = '4px';
    noteDiv.style.overflow = 'hidden';
    noteDiv.textContent = note.note;

    noteDiv.addEventListener('mousedown', (event) => {
      selectedNoteIndex = index;
      drawPianoRoll(smoothedNotes);
    });

    //Contextmenu is only for right-clicks
    noteDiv.addEventListener('contextmenu', (event) => {
      event.preventDefault();         //prevents browswers native right-click menu from popping up (allows custom)
      deleteNoteAt(index); //doesnt have to be selected,can right click on any to instantly delete
    })

    container.appendChild(noteDiv);
  });
}

//Converts a note name like "E3" back into a single comparable # (so we can figure out relative pitch height for drawing), psuedo-reverse frequencyToNote
function noteToSemitone(noteName) {
  const match = noteName.match(/^([A-G]#?)(\d+)$/);
  const name = match[1];
  const octave = parseInt(match[2], 10);
  const noteIndex = NOTE_NAMES.indexOf(name);
  return octave * 12 + noteIndex;
}

//For each note, if its too shoart and a accepted previous note, dont add it to the resut=lt but stretch the previous notes duration to swall the gap
//of the short note used to occupy. If too short and no previous note (first in recording), keep as is (nothing to merge into)
function filterShortNotes(notes, minDuration){
  const filtered = [];

  for (const note of notes){
    if (note.duration < minDuration && filtered.length > 0){
      const previous = filtered[filtered.length - 1];
      const noteEnd = note.startTime + note.duration;
      previous.duration = noteEnd - previous.startTime;
    } else {
      filtered.push(note);
    }
  }

  return filtered;
}

function playNotes(notes) {
  const audioContext = new AudioContext();
  //The audio system's own internal clock, in seconds, since the context was created (Oscillator scheduling uses audio-clock time, not regular JS time)
  const now = audioContext.currentTime;
  const speedScale = ref_BPM / bpm; //  x1, x1.5, x0.5, x2

  for (const note of notes) {
    //makes a new tone generator (oscillators are single-use -> once stopped, you can't restart the same one -> create a fresh one per note
    const oscillator = audioContext.createOscillator();
    //sets the pitch
    oscillator.frequency.value = noteToFrequenecy(note.note);
    //a smooth, simple waveform (other options exist like 'square' & 'sawtooth')
    oscillator.type = "sine";

    //routes the oscillator's sound to your actual speakers; without this, it generates a tone that goes nowhere
    oscillator.connect(audioContext.destination);

    //schedule precisely when the tone begins and ends; the Web Audio API handles the exact timing internally
    //more reliable than manual setTimeout for audio
    const startTime = now + note.startTime * speedScale;
    const stopTime = startTime + note.duration * speedScale;

    oscillator.start(startTime);
    oscillator.stop(stopTime);
  }
}

document.getElementById("playBtn").addEventListener("click", () => {
  playNotes(smoothedNotes);
});

//Click away from note to unselect a note
document.getElementById('pianoRoll').addEventListener('mousedown', (event) => {
  if(event.target.id === 'pianoRoll'){
    selectedNoteIndex = null;
    drawPianoRoll(smoothedNotes);
  } 

});

function deleteNoteAt(index){
  if (index === null || index === undefined) return;


  undoStack.push(smoothedNotes.slice());//copy it
  redoStack = [];
  smoothedNotes.splice(index, 1);       //remove it from index
  selectedNoteIndex = null;             //selected gone so unselect
  drawPianoRoll(smoothedNotes);         //update

}

//Globally listen for keyboard events, mousedown -> event.button == 2 || 
document.addEventListener('keydown', (event) => {
  //Right-click or use different keyboard inputs to universally "remove this"
  if((event.key === 'Delete' || event.key === 'Backspace') && selectedNoteIndex !== null){
    deleteNoteAt(selectedNoteIndex);
    return;
  }

  if (event.ctrlKey && event.key === 'z'){
    document.getElementById('undoBtn').click(); //reuses logic without rewriting, just activate it
    return;
  }

  if (event.ctrlKey && (event.key === 'y' || (event.shiftKey && event.key === 'Z'))){
    document.getElementById('redoBtn').click(); //reuses logic without rewriting, just activate it
    return;
  }
});

document.getElementById('undoBtn').addEventListener('click', () => {
  if (undoStack.length > 0) {
    redoStack.push(smoothedNotes.slice());
    smoothedNotes = undoStack.pop();
    drawPianoRoll(smoothedNotes);
  }
});

document.getElementById('redoBtn').addEventListener('click', () => {
  if (redoStack.length > 0) {
    undoStack.push(smoothedNotes.slice());
    smoothedNotes = redoStack.pop();
    drawPianoRoll(smoothedNotes);
  }
});

function getGridUnitSeconds(){
  const secondsPerBeat = 60 / bpm; //beats per minute converted, so at 120pm -> 60sec/120bpm = 0.5 sec per beat
  //a "beat" here means a quarter note (standard convention). We want 16th notes specifically, and there are 
  // 4 sixteenth-notes per quarter note, so dividing the beat duration by 4 gives us the duration of our actual grid unit.
  const secondsPerSixteenth = secondsPerBeat / 4;
  return secondsPerSixteenth;
}

function snapToGrid(time){
  const gridUnit = getGridUnitSeconds();
  // dividing time by gridUnit tells us "how many grid units fit into this time value"  
  // Math.round(...) snaps that to the nearest whole grid unit, the actual "snapping" decision. Multiplying back by gridUnit 
  // converts that whole-number count back into an actual time value in seconds. This is genuinely the same shape of math as 
  // frequencyToNote's rounding logic from way back (convert to a countable unit → round → convert back) 
  return Math.round(time / gridUnit) * gridUnit;
}

function drawGridLines(container, containerWidth, containerHeight, minTime, timeRange){
  const gridUnit = getGridUnitSeconds();
  const numLines = Math.floor(timeRange / gridUnit);

  for (let i = 0; i <= numLines; i++){
    const x = (i* gridUnit/ timeRange) * containerWidth;

    const lineDiv = document.createElement('div');
    lineDiv.style.position = 'absolute';
    lineDiv.style.left = x + 'px';
    lineDiv.style.top = '0px';
    lineDiv.style.width = '1px';
    lineDiv.style.height = containerHeight + 'px';
    //every 4th gridline (4 sizteenth notes = 1 b3at = 1 quarter-note)
    lineDiv.style.background = (i % 4 === 0) ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.1)';
    //prevent gridline divs from intercepting clicks
    lineDiv.style.pointerEvents = 'none';

    container.appendChild(lineDiv);
  }
  
}

//'input' immediately as the value changes (every keystroke/arrow click), 'change' only fires once the field loses focus
document.getElementById('bpmInput').addEventListener('input', (event) => {
  bpm = Number(event.target.value); //Since HTML input values are always strings, wrap to convert type
});