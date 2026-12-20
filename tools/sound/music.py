"""Lays the film's music over its ambience.

    python tools/sound/music.py --ambience renders/sound/v3-cut38/ambience.wav --out renders/sound/v3-cut38/film.wav

The music (assets/sound/music-a1.mp3) starts with the film and runs as it was made: it is
brought to one loudness, faded with the picture at the end, and the sum is turned down
only as far as its peaks need. Run it with the Python that has earshot (as ambience.py).

Since cut 42 the film ends two bars before the music's own last chord, so that chord is
brought forward (JOIN): the two bars before it are left out. A film that runs on past
60 s (render-film --end 63.5) gets the music whole, as does --join none.
"""
import argparse
import os
import subprocess
import sys

import numpy as np
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ambience import ROOT, SR, lufs  # noqa: E402

MUSIC = -21.0  # LUFS, the music by itself: the level the owner heard and passed
PEAK = -1.5  # dBFS, the sum
# Seconds in the music. Its chords change every 1.846 s: A at 52.190 and 54.045, B minor at 55.880
# (with a pickup at 55.485), A again at 57.730, and the last one, D, at 59.575. The music is left in
# the quiet before that pickup and taken up again 3.695 s later, so the last chord is struck where
# the B minor one was, on the beat, and A goes straight home to D.
JOIN = (55.36, 59.055)
JOIN_FADE = 0.12  # seconds, the crossfade across the join


def join(music, leave, take, fade=JOIN_FADE):
    """the music with what lies between `leave` and `take` left out (an equal-power crossfade about the join)"""
    a, b, h = round(leave * SR), round(take * SR), round(fade * SR / 2)
    out = np.concatenate([music[:a + h], music[b + h:]])
    w = np.linspace(0, np.pi / 2, 2 * h)[:, None]
    out[a - h:a + h] = music[a - h:a + h] * np.cos(w) + music[b - h:b + h] * np.sin(w)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--ambience', required=True)
    ap.add_argument('--music', default=os.path.join(ROOT, 'assets', 'sound', 'music-a1.mp3'))
    ap.add_argument('--out', required=True)
    ap.add_argument('--level', type=float, default=MUSIC)
    ap.add_argument('--join', default='', help='leave,take in seconds of the music, or none (default: JOIN unless the film runs past 60 s)')
    a = ap.parse_args()
    amb, sr = sf.read(a.ambience, always_2d=True)
    assert sr == SR, f'{a.ambience}: {sr} Hz'
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', a.music, '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-'], check=True, capture_output=True).stdout
    music = np.frombuffer(raw, np.float32).reshape(-1, 2).astype(np.float64)
    # the level is set on the music as it was made, so the join does not move it
    gain = a.level - lufs(music)
    n = len(amb)
    cut = None if a.join == 'none' else tuple(map(float, a.join.split(','))) if a.join else JOIN if n / SR < 60 else None
    if cut:
        music = join(music, *cut)
    music = np.pad(music, ((0, max(0, n - len(music))), (0, 0)))[:n] * 10 ** (gain / 20)
    t = np.arange(n) / SR
    # The ambience is exactly picture length.
    fade_end = n / SR - .05
    # With the last chord brought forward, its own dying away is the ending (24 dB down by the last
    # frame): only what is left of it is faded. Music that is cut off mid-phrase goes out with the picture.
    music *= (np.clip((fade_end - t) / (.35 if cut else .85), 0, 1) ** 2)[:, None]
    mix = amb + music
    down = min(0.0, PEAK - 20 * np.log10(np.abs(mix).max()))
    mix *= 10 ** (down / 20)
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    sf.write(a.out, mix, SR, subtype='PCM_24')
    if cut:
        print(f'music: {cut[1] - cut[0]:.3f} s left out, {cut[0]:.3f} to {cut[1]:.3f} s (its last chord at {59.575 - (cut[1] - cut[0]):.3f} s of the film)')
    print(f'{a.out}: music {gain:+.1f} dB to {a.level:.1f} LUFS, sum turned down {-down:.2f} dB, {lufs(mix):.1f} LUFS, peak {20 * np.log10(np.abs(mix).max()):.1f} dBFS')


if __name__ == '__main__':
    main()
