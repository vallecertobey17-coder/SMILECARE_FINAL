"""Original, royalty-free "cute" background tune for SMILECare videos.

Ukulele-style plucked strums (Karplus-Strong), a glockenspiel melody and a soft shaker in C major at
116 BPM over C - G - Am - F. Fully synthesised here, so there are no licensing issues.

  python3 scripts/make-bg-music.py <seconds> <out.wav>
"""
import sys
import wave

import numpy as np

SR = 44100
BPM = 116
BEAT = 60 / BPM
rng = np.random.default_rng(7)

NOTE = {n: i for i, n in enumerate(['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'])}


def freq(name: str) -> float:
    n, octave = name[:-1], int(name[-1])
    return 440.0 * 2 ** ((NOTE[n] + 12 * (octave + 1) - 69) / 12)


def pluck(f: float, dur: float, bright=0.5) -> np.ndarray:
    """Karplus-Strong plucked string (ukulele-like)."""
    n = int(SR * dur)
    period = max(2, int(SR / f))
    buf = rng.uniform(-1, 1, period) * 0.6
    out = np.empty(n)
    idx = 0
    for i in range(n):
        out[i] = buf[idx]
        nxt = (idx + 1) % period
        buf[idx] = 0.996 * (bright * buf[idx] + (1 - bright) * buf[nxt])
        idx = nxt
    return out * np.exp(-np.linspace(0, dur, n) * 2.2)


def glock(f: float, dur: float) -> np.ndarray:
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    tone = np.sin(2 * np.pi * f * t) + 0.35 * np.sin(2 * np.pi * f * 2.76 * t) + 0.12 * np.sin(2 * np.pi * f * 5.4 * t)
    env = np.minimum(1, t / 0.004) * np.exp(-t * 4.5)
    return tone * env


def shaker(dur: float) -> np.ndarray:
    n = int(SR * dur)
    noise = rng.normal(0, 1, n)
    noise = np.diff(noise, prepend=0)  # brighter (high-pass-ish)
    t = np.arange(n) / SR
    return noise * np.exp(-t * 60) * 0.25


CHORDS = [  # C - G - Am - F, ukulele voicings
    ['G4', 'C4', 'E4', 'C5'],
    ['G4', 'D4', 'G4', 'B4'],
    ['A4', 'C4', 'E4', 'A4'],
    ['A4', 'C4', 'F4', 'A4'],
]
# 8 eighth-note slots per bar: strum pattern (D, -, D, U, -, U, D, U) with down/up strums
STRUM = [1, 0, 1, 0.6, 0, 0.6, 1, 0.6]
MELODY = [  # 4-bar glockenspiel motif (note, start in beats, length in beats); repeats every 8 bars with a variation
    [('E5', 0, 1), ('G5', 1, 1), ('C6', 2, 1.5), ('G5', 3.5, 0.5)],
    [('B5', 0, 1), ('A5', 1, 0.5), ('G5', 1.5, 1.5), ('D5', 3, 1)],
    [('C5', 0, 1), ('E5', 1, 1), ('A5', 2, 1.5), ('G5', 3.5, 0.5)],
    [('F5', 0, 1), ('A5', 1, 1), ('G5', 2, 2)],
]


def render(seconds: float) -> np.ndarray:
    n = int(SR * (seconds + 2))
    mix = np.zeros(n)
    bar = 4 * BEAT
    bars = int(seconds / bar) + 2
    cache = {}
    for b in range(bars):
        t0 = b * bar
        chord = CHORDS[b % 4]
        for s, vel in enumerate(STRUM):
            if not vel:
                continue
            start = t0 + s * BEAT / 2
            up = s % 2 == 1
            notes = chord[::-1] if up else chord
            for j, nm in enumerate(notes):
                key = (nm, 'p')
                if key not in cache:
                    cache[key] = pluck(freq(nm), 1.6)
                snd = cache[key] * vel * (0.85 if up else 1)
                i0 = int((start + j * 0.012) * SR)
                mix[i0 : i0 + len(snd)] += snd[: max(0, n - i0)] * 0.16
            sh = shaker(0.2) * (1.0 if s % 2 else 0.6)
            i0 = int(start * SR)
            mix[i0 : i0 + len(sh)] += sh[: max(0, n - i0)] * 0.35
        # melody every other 4-bar phrase, so it breathes
        if (b // 4) % 2 == 1:
            for nm, beat, length in MELODY[b % 4]:
                key = (nm, 'g')
                if key not in cache:
                    cache[key] = glock(freq(nm), 1.4)
                snd = cache[key]
                i0 = int((t0 + beat * BEAT) * SR)
                mix[i0 : i0 + len(snd)] += snd[: max(0, n - i0)] * 0.18
        # soft bass on beats 1 and 3
        root = {0: 'C3', 1: 'G2', 2: 'A2', 3: 'F2'}[b % 4]
        for beat in (0, 2):
            t = np.linspace(0, BEAT * 1.6, int(SR * BEAT * 1.6), endpoint=False)
            bass = np.sin(2 * np.pi * freq(root) * t) * np.exp(-t * 3) * 0.22
            i0 = int((t0 + beat * BEAT) * SR)
            mix[i0 : i0 + len(bass)] += bass[: max(0, n - i0)]
    mix = mix[: int(SR * seconds)]
    fade = int(SR * 2.5)
    mix[:fade] *= np.linspace(0, 1, fade)
    mix[-fade:] *= np.linspace(1, 0, fade)
    return mix / (np.abs(mix).max() or 1) * 0.8


def main():
    seconds, out = float(sys.argv[1]), sys.argv[2]
    m = render(seconds)
    stereo = np.stack([m, np.roll(m, 220)], axis=1)  # tiny delay for width
    with wave.open(out, 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((stereo * 32767).astype(np.int16).tobytes())
    print(f'wrote {out} ({seconds:.0f} s)')


if __name__ == '__main__':
    main()
