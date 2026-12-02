"""Generates SMILECare's notification chime (public/sounds/smilecare-notify.wav).

An original two-note "smile" chime: a soft bell on E6 rising to B6 (a bright perfect fifth),
each note with a gentle attack, a bell-like overtone and a natural decay. ~0.75 s, mono, 22.05 kHz.
Run:  python3 scripts/make-notify-sound.py
"""
import math
import struct
import wave
from pathlib import Path

RATE = 22050
LENGTH = 0.75
OUT = Path(__file__).resolve().parent.parent / 'public' / 'sounds' / 'smilecare-notify.wav'


def bell(freq: float, t: float) -> float:
    # fundamental + soft overtones give a warm "glass bell" colour
    return (
        math.sin(2 * math.pi * freq * t)
        + 0.35 * math.sin(2 * math.pi * freq * 2 * t)
        + 0.12 * math.sin(2 * math.pi * freq * 3.01 * t)
    )


def envelope(t: float, decay: float) -> float:
    attack = 0.008
    if t < 0:
        return 0.0
    rise = min(1.0, t / attack)
    return rise * math.exp(-t / decay)


notes = [  # (start seconds, frequency Hz, decay, volume)
    (0.00, 1318.51, 0.16, 0.55),  # E6
    (0.12, 1975.53, 0.24, 0.50),  # B6
]

samples = []
for i in range(int(RATE * LENGTH)):
    t = i / RATE
    v = 0.0
    for start, freq, decay, vol in notes:
        local = t - start
        if local >= 0:
            v += vol * envelope(local, decay) * bell(freq, local)
    # fade the tail so it never clicks
    tail = max(0.0, min(1.0, (LENGTH - t) / 0.05))
    samples.append(max(-1.0, min(1.0, v * 0.6 * tail)))

OUT.parent.mkdir(parents=True, exist_ok=True)
with wave.open(str(OUT), 'wb') as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(RATE)
    w.writeframes(b''.join(struct.pack('<h', int(s * 32767)) for s in samples))
print(f'wrote {OUT} ({OUT.stat().st_size // 1024} KB)')
