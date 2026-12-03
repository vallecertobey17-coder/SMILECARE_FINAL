"""Builds "Meet SMILE", the SMILECare intro video narrated by the mascot.

Output: public/video/meet-smile.mp4 (+ .vtt captions, poster .webp)
Needs:  ffmpeg (with rubberband), Pillow, numpy, kokoro-onnx + model files, Poppins TTF fonts, app screenshots.

  python3 scripts/make-intro-video.py --engine elevenlabs --fonts <dir> --shots <dir>
  python3 scripts/make-intro-video.py --kokoro <dir> --voice af_heart --pitch 2 --fonts <dir> --shots <dir>

Narration: Kokoro (open-source neural TTS), lifted to a childlike pitch; Tagalog words are spoken from
the TAGALOG phoneme table. Music: scripts/make-bg-music.py (original tune), ducked under the voice.
SMILE "talks" by bobbing in time with the voice. Edit SCENES to change the script.
"""
import argparse
import math
import re
import subprocess
import wave
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
W, H, FPS = 1280, 720, 30

NAVY, INK, MUTED, BLUE, SKY = (21, 91, 132), (30, 107, 152), (94, 149, 181), (25, 136, 196), (42, 159, 216)

# Each line is the caption; the voice reads it too. Tagalog / local words are pronounced from TAGALOG below.
SCENES = [
    dict(title='Hello, Taytay!', pose='wave', screen='landing.png', kind='desktop',
         bullets=['Free for Taytay residents', 'Works on any phone', 'Made for the Rolling Botika'],
         lines=['Hi there! Magandang araw, Taytay!',
                "I'm SMILE, your Rolling Botika buddy from the Municipal Health Office. Yay!",
                "Come on, let me show you around SMILECare. It's made just for you!"]),
    dict(title='One app for your health', pose='hello', screen='home.png', kind='phone',
         bullets=['Rolling Botika schedules', 'Free check-ups and medicines', 'Your health records'],
         lines=['SMILECare puts the Rolling Botika, free check-ups, medicines and your health records all in one happy little app!',
                'It works on any phone, tablet or computer. You can even add it to your home screen, just like a real app!']),
    dict(title='Create your account', pose='explain', screen='register.png', kind='phone',
         bullets=['Fill in your details', 'Upload a valid ID', 'Get verified by the MHO'],
         lines=['Getting started is easy peasy! Tap Create account, fill in your details, and upload a valid ID.',
                'Once the health office checks that you live in Taytay, ta-da! You get your very own QR Health ID.']),
    dict(title='Find the Rolling Botika', pose='hello', screen='schedule.png', kind='phone',
         bullets=['Live map of every stop', "Today's weather", 'Upcoming barangay visits'],
         lines=['Ooh, where is the Rolling Botika today? Just open Schedule!',
                "You'll see every stop on the map of Taytay, today's weather, and the next barangays we're visiting."]),
    dict(title='Skip the long lines', pose='explain', screen='booking.png', kind='phone',
         bullets=['Book a visit ahead', 'Join the E-Pila queue', 'Priority for seniors, PWD, pregnant'],
         lines=['Bye-bye, long lines! Book a visit ahead of time, or join E-Pila, our digital queue.',
                "Your number updates live, and I'll ping you when it's almost your turn.",
                'Our seniors, persons with disability, and moms-to-be always get priority!']),
    dict(title='Your QR Health ID', pose='hello', screen='profile.png', kind='phone',
         bullets=['Scanned in seconds at the van', 'Consultations and vitals saved', 'Medicines in your history'],
         lines=['At the van, just show your QR Health ID. Beep! The staff scans it in seconds.',
                'Your check-up, blood pressure, and medicines are saved in your health history, so you can look back anytime.']),
    dict(title='Ask SMILE', pose='think', screen='ask.png', kind='phone',
         bullets=["Today's schedule", 'Medicine availability', 'How E-Pila works'],
         lines=["Got a question? Ask me! I can tell you today's schedule, check if a medicine like Losartan is in stock, or explain how E-Pila works.",
                "I give general guidance only, okay? For health worries, please see a Municipal Health Office doctor.",
                'And in an emergency, call 911 right away!']),
    dict(title='Behind the scenes', pose='explain', screen='staff-dashboard.png', kind='desktop',
         bullets=['Medicine stock, oldest out first', 'Consultations and vaccinations', 'Planning the next stops'],
         lines=['Psst! Behind the scenes, our doctors, pharmacists and Rolling Botika team use SMILECare too.',
                'They keep medicines fresh, record check-ups and vaccines, and plan where the vans go next.']),
    dict(title='Safe and private', pose='hello', screen='settings.png', kind='phone',
         bullets=['Protected by the Data Privacy Act', 'Lost phone? Lock your account', 'Works offline, syncs later'],
         lines=['Your data is safe with us, protected by the Data Privacy Act.',
                'Lost your phone? Sign out of all devices, or ask the health office to lock your account, and your saved data is erased.',
                "And SMILECare still works offline in the field, then syncs as soon as you're back online!"]),
    dict(title='See you at the Rolling Botika!', pose='love', screen=None, kind='outro',
         bullets=[],
         lines=['So, what are you waiting for? Create your free account today!',
                "Let's keep Taytay healthy, together. Serbisyong may ngiti!",
                'See you at the Rolling Botika! Bye-bye!']),
]

# How the voice says local words (IPA). Longest first so phrases win over single words.
TAGALOG = {
    'Serbisyong may ngiti': 'sɛɾbisjˈoŋ maɪ ŋitˈi',
    'Magandang araw': 'maɡandˈaŋ ˈɑɾaʊ',
    'barangays': 'bɐɾɐŋˈaɪz',
    'barangay': 'bɐɾɐŋˈaɪ',
    'Taytay': 'tˈaɪtaɪ',
    'Botika': 'botˈikɐ',
    'E-Pila': 'ˈi pˈilɐ',
    'SMILECare': 'smˈaɪl kˈɛɹ',
    'SMILE': 'smˈaɪl',
    'ta-da': 'tɐdˈɑ',
    'Psst': 'pst',
    '911': 'nˈaɪn wˈʌn wˈʌn',
}

# How the ElevenLabs voice should say local words, checked by ear with the client (stress in capitals;
# keep vowels short). Longest keys first so phrases win over single words.
SAY = {
    'Serbisyong may ngiti': '[in Tagalog] Serbisyong may ngiti',
    'barangays': 'barang-gays',
    'barangay': 'barang-gay',
    'Taytay': 'tai-TAI',
    'Botika': 'Botica',
    'E-Pila': 'ee-PEE-lah',
    'SMILECare': 'Smile Care',
    '911': 'nine one one',
    'Psst!': 'Pssst!',
}
SAY_PATTERN = re.compile('|'.join(re.escape(k) for k in sorted(SAY, key=len, reverse=True)))
# Per-line overrides (whole spoken text), picked by ear where one respelling did not fit every line.
SPOKEN = {
    'Once the health office checks that you live in Taytay, ta-da! You get your very own QR Health ID.':
        'Once the health office checks that you live in Taytay, ta-da! You get your very own QR Health ID.',
    "You'll see every stop on the map of Taytay, today's weather, and the next barangays we're visiting.":
        "You'll see every stop on the map of [in Tagalog] Taytay, today's weather, and the next barang-gays we're visiting.",
    "Let's keep Taytay healthy, together. Serbisyong may ngiti!":
        "Let's keep [in Tagalog] Taytay healthy, together. [in Tagalog] Serbisyong may ngiti!",
}

LEAD, LINE_GAP, SCENE_GAP, TAIL = 1.2, 0.32, 0.7, 2.2
VOICE_SR = 24000


def synthesize(model_dir: str, voice: str, speed: float):
    import re
    from kokoro_onnx import Kokoro

    k = Kokoro(f'{model_dir}/kokoro-v1.0.onnx', f'{model_dir}/voices-v1.0.bin')
    pattern = re.compile('(' + '|'.join(re.escape(w) for w in TAGALOG) + ')')

    def phonemes(text):
        out = []
        for part in pattern.split(text):
            if not part:
                continue
            out.append(TAGALOG[part] if part in TAGALOG else k.tokenizer.phonemize(part, 'en-us'))
        return ' '.join(p.strip() for p in out if p.strip())

    audio = [np.zeros(int(LEAD * VOICE_SR), np.float32)]
    t = LEAD
    timeline, cues = [], []
    for si, sc in enumerate(SCENES):
        s_start = t
        for li, caption in enumerate(sc['lines']):
            clip, sr = k.create(phonemes(caption), voice=voice, speed=speed, is_phonemes=True)
            assert sr == VOICE_SR
            clip = clip.astype(np.float32)
            cues.append((t, t + len(clip) / VOICE_SR, caption))
            audio.append(clip)
            t += len(clip) / VOICE_SR
            gap = LINE_GAP if li < len(sc['lines']) - 1 else (SCENE_GAP if si < len(SCENES) - 1 else TAIL)
            audio.append(np.zeros(int(gap * VOICE_SR), np.float32))
            t += gap
        timeline.append((si, s_start, t))
    return np.concatenate(audio), timeline, cues


def synthesize_elevenlabs(voice_id: str, cache: Path):
    """ElevenLabs narration (API key injected by the environment's network proxy, or ELEVENLABS_API_KEY).
    Uses the expressive eleven_v3 model; Tagalog words are respelled from SAY (captions keep the real spelling).
    Each line is cached by its text, so re-rendering does not spend credits again."""
    import hashlib
    import json
    import os
    import urllib.request

    cache.mkdir(parents=True, exist_ok=True)
    key = os.environ.get('ELEVENLABS_API_KEY', 'proxy-injected')
    settings = {'stability': 0.5}

    def tts(text):
        h = hashlib.sha1(f'{voice_id}|{text}|{settings}'.encode()).hexdigest()[:16]
        mp3 = cache / f'{h}.mp3'
        if not mp3.exists():
            body = json.dumps({'text': text, 'model_id': 'eleven_v3', 'voice_settings': settings}).encode()
            req = urllib.request.Request(
                f'https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=mp3_44100_128',
                data=body, headers={'xi-api-key': key, 'Content-Type': 'application/json'}, method='POST')
            with urllib.request.urlopen(req, timeout=120) as r:
                mp3.write_bytes(r.read())
        pcm = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', str(mp3), '-f', 's16le', '-ac', '1', '-ar', str(VOICE_SR), '-'],
                             check=True, capture_output=True).stdout
        return np.frombuffer(pcm, np.int16).astype(np.float32) / 32768

    audio = [np.zeros(int(LEAD * VOICE_SR), np.float32)]
    t = LEAD
    timeline, cues = [], []
    for si, sc in enumerate(SCENES):
        s_start = t
        for li, caption in enumerate(sc['lines']):
            spoken = SPOKEN.get(caption) or SAY_PATTERN.sub(lambda m: SAY[m.group(0)], caption)
            clip = tts(spoken)
            cues.append((t, t + len(clip) / VOICE_SR, caption))
            audio.append(clip)
            t += len(clip) / VOICE_SR
            gap = LINE_GAP if li < len(sc['lines']) - 1 else (SCENE_GAP if si < len(SCENES) - 1 else TAIL)
            audio.append(np.zeros(int(gap * VOICE_SR), np.float32))
            t += gap
        timeline.append((si, s_start, t))
    return np.concatenate(audio), timeline, cues


def font(fonts: Path, weight: str, size: int):
    return ImageFont.truetype(str(fonts / f'Poppins-{weight}.ttf'), size)


def wrap(draw, text, f, width):
    words, lines, cur = text.split(), [], ''
    for w in words:
        test = (cur + ' ' + w).strip()
        if draw.textlength(test, font=f) <= width:
            cur = test
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def rounded(im: Image.Image, r: int) -> Image.Image:
    mask = Image.new('L', im.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, im.width - 1, im.height - 1), r, fill=255)
    out = im.convert('RGBA')
    out.putalpha(mask)
    return out


def shadow(size, r, blur=18, alpha=60):
    sh = Image.new('RGBA', (size[0] + blur * 4, size[1] + blur * 4), (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle((blur * 2, blur * 2, blur * 2 + size[0], blur * 2 + size[1]), r, fill=(19, 90, 140, alpha))
    return sh.filter(ImageFilter.GaussianBlur(blur))


def background():
    y = np.linspace(0, 1, H)[:, None]
    x = np.linspace(0, 1, W)[None, :]
    t = np.clip(0.55 * x + 0.45 * y, 0, 1)[..., None]
    top, bottom = np.array([247, 252, 255]), np.array([222, 241, 252])
    bg = (top * (1 - t) + bottom * t).astype(np.uint8)
    im = Image.fromarray(bg, 'RGB').convert('RGBA')
    d = ImageDraw.Draw(im)
    d.ellipse((-160, 380, 420, 960), fill=(203, 233, 250, 255))
    d.ellipse((1040, -180, 1440, 220), fill=(217, 239, 252, 255))
    return im


def device(shot: Path, kind: str):
    """App screenshot in a phone or browser frame (RGBA)."""
    img = Image.open(shot).convert('RGB')
    if kind == 'phone':
        h = 430
        w = round(img.width * h / img.height)
        screen = rounded(img.resize((w, h), Image.LANCZOS), 22)
        frame = Image.new('RGBA', (w + 16, h + 16), (0, 0, 0, 0))
        ImageDraw.Draw(frame).rounded_rectangle((0, 0, w + 15, h + 15), 30, fill=(18, 62, 92, 255))
        frame.alpha_composite(screen, (8, 8))
    else:
        w = 560
        h = round(img.height * w / img.width)
        bar = 26
        frame = Image.new('RGBA', (w, h + bar), (0, 0, 0, 0))
        d = ImageDraw.Draw(frame)
        d.rounded_rectangle((0, 0, w - 1, h + bar - 1), 14, fill=(255, 255, 255, 255))
        for i, c in enumerate([(255, 95, 87), (254, 188, 46), (40, 200, 64)]):
            d.ellipse((12 + i * 16, 9, 22 + i * 16, 19), fill=c + (255,))
        frame.alpha_composite(rounded(img.resize((w, h), Image.LANCZOS), 10), (0, bar))
    out = Image.new('RGBA', (frame.width + 80, frame.height + 80), (0, 0, 0, 0))
    out.alpha_composite(shadow(frame.size, 26), (40 - 36, 40 - 36 + 10))
    out.alpha_composite(frame, (40, 40))
    return out


def check_icon(size=26):
    im = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.ellipse((0, 0, size - 1, size - 1), fill=BLUE + (255,))
    d.line([(size * 0.28, size * 0.52), (size * 0.44, size * 0.68), (size * 0.73, size * 0.34)], fill=(255, 255, 255, 255), width=3)
    return im


def ease(x):
    x = max(0.0, min(1.0, x))
    return 1 - (1 - x) ** 3


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--engine', choices=['kokoro', 'elevenlabs'], default='kokoro')
    ap.add_argument('--kokoro', help='folder with kokoro-v1.0.onnx and voices-v1.0.bin')
    ap.add_argument('--eleven-voice', default='Jr72SE8p9OcJmr8hyX0D', help='ElevenLabs voice id (default: Chutki, cute cartoon voice)')
    ap.add_argument('--eleven-cache', default=str(ROOT / '.cache' / 'elevenlabs'))
    ap.add_argument('--voice', default='af_heart')
    ap.add_argument('--speed', type=float, default=1.1)
    ap.add_argument('--pitch', type=float, default=2.0, help='semitones up for a childlike voice')
    ap.add_argument('--fonts', required=True)
    ap.add_argument('--shots', required=True)
    ap.add_argument('--out', default=str(ROOT / 'public' / 'video'))
    a = ap.parse_args()
    fonts, shots, out = Path(a.fonts), Path(a.shots), Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    raw_voice, voice_fx, music, final_audio = (out / f'_{n}.wav' for n in ('voice', 'voicefx', 'music', 'mix'))

    print('1/4 narrating…')
    if a.engine == 'elevenlabs':
        audio, timeline, cues = synthesize_elevenlabs(a.eleven_voice, Path(a.eleven_cache))
    else:
        audio, timeline, cues = synthesize(a.kokoro, a.voice, a.speed)
    duration = len(audio) / VOICE_SR
    with wave.open(str(raw_voice), 'wb') as wv:
        wv.setnchannels(1)
        wv.setsampwidth(2)
        wv.setframerate(VOICE_SR)
        wv.writeframes((np.clip(audio, -1, 1) * 32767).astype(np.int16).tobytes())
    print(f'   narration {duration:.1f} s, {len(cues)} lines')

    # Childlike, bright voice: gentle pitch lift with the "voice box" following (high-quality mode to
    # avoid the robotic phasing of a big shift), a little presence and warmth, then even loudness.
    # ElevenLabs voices are used as recorded (no pitch lift, low cut or echo, which made the voice thin).
    if a.engine == 'elevenlabs':
        fx = 'loudnorm=I=-16:TP=-1.5:LRA=9'
    else:
        ratio = 2 ** (a.pitch / 12)
        fx = (f'rubberband=pitch={ratio:.4f}:formant=shifted:pitchq=quality:transients=smooth:detector=soft:window=long,'
              'equalizer=f=3200:t=q:w=1.2:g=2.5,equalizer=f=180:t=q:w=1:g=-2,'
              'aecho=0.8:0.85:28:0.12,loudnorm=I=-16:TP=-1.5:LRA=9')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', str(raw_voice), '-af', fx,
                    '-ar', '44100', '-ac', '1', str(voice_fx)], check=True)

    # Cute background tune, ducked under SMILE's voice
    subprocess.run(['python3', '-I', str(ROOT / 'scripts' / 'make-bg-music.py'), f'{duration:.2f}', str(music)], check=True)
    subprocess.run(
        ['ffmpeg', '-y', '-loglevel', 'error', '-i', str(voice_fx), '-i', str(music), '-filter_complex',
         '[0:a]aformat=channel_layouts=stereo,asplit=2[v][key];'
         '[1:a]volume=0.32[m];'
         '[m][key]sidechaincompress=threshold=0.02:ratio=8:attack=15:release=450:makeup=1[md];'
         '[v][md]amix=inputs=2:normalize=0,alimiter=limit=0.95[out]',
         '-map', '[out]', '-ar', '44100', str(final_audio)], check=True)

    # loudness per video frame drives SMILE's "talking"
    hop = VOICE_SR // FPS
    n_frames = int(math.ceil(duration * FPS))
    env = np.zeros(n_frames)
    f = audio.astype(np.float32)
    for i in range(n_frames):
        seg = f[i * hop : (i + 1) * hop]
        env[i] = math.sqrt(float((seg ** 2).mean())) if len(seg) else 0
    env = env / (env.max() or 1)
    env = np.convolve(env, np.ones(3) / 3, mode='same')

    print('2/4 preparing artwork…')
    bg = background()
    logo = Image.open(ROOT / 'docs' / 'logo' / 'smilecare-logo-blue.png').convert('RGBA')
    logo.thumbnail((210, 60), Image.LANCZOS)
    poses = {}
    for p in {s['pose'] for s in SCENES}:
        im = Image.open(ROOT / 'docs' / 'mascot' / f'smile-{p}.png').convert('RGBA')
        hgt = 390
        poses[p] = im.resize((round(im.width * hgt / im.height), hgt), Image.LANCZOS)
    title_f, bullet_f, cap_f, chip_f = font(fonts, 'Bold', 40), font(fonts, 'SemiBold', 21), font(fonts, 'SemiBold', 27), font(fonts, 'SemiBold', 15)
    tick = check_icon()

    panels = []  # per scene: right-hand panel (RGBA, full frame size) built once
    for si, sc in enumerate(SCENES):
        layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(layer)
        if sc['kind'] == 'outro':
            big = Image.open(ROOT / 'docs' / 'logo' / 'smilecare-logo-blue-tagline.png').convert('RGBA')
            big.thumbnail((560, 200), Image.LANCZOS)
            layer.alpha_composite(big, (560, 150))
            d.text((560, 380), 'Create your free account today', font=font(fonts, 'Bold', 34), fill=NAVY)
            d.text((560, 428), 'Open SMILECare on your phone and tap', font=bullet_f, fill=INK)
            d.text((560, 458), 'Create account.', font=bullet_f, fill=INK)
            d.text((560, 506), 'Serbisyong May Ngiti!', font=font(fonts, 'ExtraBold', 30), fill=SKY)
        else:
            chip = f'{si + 1:02d} / {len(SCENES) - 1:02d}'
            tw = d.textlength(chip, font=chip_f)
            d.rounded_rectangle((470, 108, 470 + tw + 28, 136), 14, fill=(227, 244, 253, 255))
            d.text((484, 110), chip, font=chip_f, fill=BLUE)
            y = 146
            for ln in wrap(d, sc['title'], title_f, 330 if sc['kind'] == 'phone' else 640):
                d.text((468, y), ln, font=title_f, fill=NAVY)
                y += 50
            dev = device(shots / sc['screen'], sc['kind'])
            if sc['kind'] == 'phone':
                layer.alpha_composite(dev, (W - dev.width - 6, 84))
                by = y + 18
                for b in sc['bullets']:
                    lines = wrap(d, b, bullet_f, 300)
                    hgt = 18 + 30 * len(lines)
                    d.rounded_rectangle((468, by, 818, by + hgt), 16, fill=(255, 255, 255, 255), outline=(203, 233, 250, 255))
                    layer.alpha_composite(tick, (482, by + (hgt - 26) // 2))
                    for i, ln in enumerate(lines):
                        d.text((520, by + 9 + 30 * i), ln, font=bullet_f, fill=INK)
                    by += hgt + 12
            else:
                # desktop scenes: the full screen speaks for itself
                layer.alpha_composite(dev, (470 - 40 + 8, y - 22))
        panels.append(layer)

    print('3/4 rendering frames…')
    vtt = ['WEBVTT', '']
    for i, (s, e, c) in enumerate(cues, 1):
        ts = lambda x: f'{int(x // 3600):02d}:{int(x % 3600 // 60):02d}:{x % 60:06.3f}'
        vtt += [str(i), f'{ts(s)} --> {ts(e)}', c, '']
    (out / 'meet-smile.vtt').write_text('\n'.join(vtt), encoding='utf-8')

    mp4 = out / 'meet-smile.mp4'
    ff = subprocess.Popen(
        ['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
         '-i', str(final_audio), '-c:v', 'libx264', '-preset', 'medium', '-crf', '26', '-pix_fmt', 'yuv420p', '-tune', 'animation',
         '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-shortest', str(mp4)],
        stdin=subprocess.PIPE,
    )
    base = bg.copy()
    base.alpha_composite(logo, (40, 26))
    cap_cache = {}
    poster = None
    for fi in range(n_frames):
        t = fi / FPS
        si = next((s for s, a0, a1 in timeline if a0 <= t < a1), len(SCENES) - 1) if t >= LEAD else 0
        s0 = timeline[si][1] if t >= LEAD else 0
        k = ease((t - s0) / 0.45) if si or t >= LEAD else ease(t / 0.6)
        frame = base.copy()

        # right panel slides in
        panel = panels[si]
        if k < 1:
            p2 = panel.copy()
            p2.putalpha(p2.getchannel('A').point(lambda v: int(v * k)))
            frame.alpha_composite(p2, (int(40 * (1 - k)), 0))
        else:
            frame.alpha_composite(panel)

        # SMILE talks: bob + squash with the voice, gentle idle sway
        pose = poses[SCENES[si]['pose']]
        amp = env[min(fi, n_frames - 1)]
        pop = 0.86 + 0.14 * ease((t - s0) / 0.35) if si or t >= LEAD else 1
        sy = pop * (1 + 0.035 * amp)
        sx = pop * (1 - 0.015 * amp)
        pw, ph = int(pose.width * sx), int(pose.height * sy)
        m = pose.resize((pw, ph), Image.BILINEAR)
        bob = 5 * math.sin(t * 2 * math.pi * 0.55) + 12 * amp
        cx, bottom_y = 230, 590
        frame.alpha_composite(m, (int(cx - pw / 2), int(bottom_y - ph - bob)))

        # caption bar
        cue = next((c for c in cues if c[0] <= t < c[1] + 0.25), None)
        if cue:
            key = cue[2]
            if key not in cap_cache:
                layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
                d = ImageDraw.Draw(layer)
                lines = wrap(d, key, cap_f, 1060)[:3]
                hgt = 22 + 38 * len(lines)
                top = 700 - hgt - 8
                d.rounded_rectangle((60, top, W - 60, top + hgt), 22, fill=(255, 255, 255, 238), outline=(182, 223, 247, 255), width=2)
                for i, ln in enumerate(lines):
                    lw = d.textlength(ln, font=cap_f)
                    d.text(((W - lw) / 2, top + 10 + 38 * i), ln, font=cap_f, fill=NAVY)
                cap_cache[key] = layer
            frame.alpha_composite(cap_cache[key])

        # progress bar
        d = ImageDraw.Draw(frame)
        d.rectangle((0, H - 5, W, H), fill=(203, 233, 250, 255))
        d.rectangle((0, H - 5, int(W * fi / n_frames), H), fill=BLUE + (255,))

        rgb = frame.convert('RGB')
        if poster is None and t > timeline[0][1] + 2.0:
            poster = rgb.copy()
        ff.stdin.write(rgb.tobytes())
        if fi % (FPS * 15) == 0:
            print(f'   {t:5.1f}s / {duration:.1f}s')
    ff.stdin.close()
    ff.wait()
    for f_ in (raw_voice, voice_fx, music, final_audio):
        f_.unlink(missing_ok=True)

    print('4/4 poster…')
    (poster or bg.convert('RGB')).save(out / 'meet-smile-poster.webp', 'WEBP', quality=82)
    print(f'done: {mp4} ({mp4.stat().st_size / 1e6:.1f} MB, {duration:.0f} s)')


if __name__ == '__main__':
    main()
