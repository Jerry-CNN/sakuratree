"""The film's ambience, made from the film's own numbers.

    node tools/sound/cues.mjs                      # the film as numbers: renders/sound/cues.json
    <python> tools/sound/ambience.py               # the stems and the mix: renders/sound/

The wind at the listener's ears, the tree, the grass, the petals going by, the footsteps.
Each follows the picture: how hard it blows at each place comes from the same formulas
that bend the grass (materials.js gustAt and windSwell), so the gust is heard in the tree
before it arrives, crosses the meadow from the side it is seen to come from, and turns
with the camera.

All of that is computed. What a hiss made in code does not have is the grain of real
wind, so the stem `field` lays three field recordings (assets/sound, public domain: see
SOURCE.txt there) under it, driven by the same numbers: light air, all through; a strong
wind in trees, let through as the gust blows, at the listener and in the tree; and open
wind rushing past, with it. Without those files that stem is silent and the rest plays.

<python> is one with numpy, scipy, soundfile, pyloudnorm and earshot (its forge.dsp and
forge.fx are the building blocks): `uv tool install "earshot @ git+https://github.com/Leonxlnx/earshot"`
makes one, at %APPDATA%/uv/tools/earshot/Scripts/python.exe on Windows.

    --only tree,grass     make only these stems again (the others are read back from disk)
    --mix-only            mix the stems that are there
    --seed 7              another take: every random choice comes from this number
    --out dir --name x    write there, as x.wav (and stems/ beside it)
    --field dir           take the field recordings from there
"""
import argparse
import json
import os
import sys
import time
import zlib

import numpy as np
import soundfile as sf

from earshot.forge import dsp, fx

SR = dsp.SR
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))


# ------------------------------------------------------------------------------------ small tools
def smooth(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def db(x):
    return 10 ** (x / 20)


def unit(x):
    return x / (np.abs(x).max() + 1e-12)


def colour(x, *bands, top=None):
    """The same sound with stretches of its spectrum turned up or down: each band is (lo Hz, hi Hz, dB), with
    half an octave of slope either side; `top` Hz rolls the highs off above it, 6 dB an octave. Done on the
    whole spectrum at once, so nothing is shifted in time."""
    f = np.fft.rfftfreq(len(x), 1 / SR)
    octave = np.log2(np.maximum(f, 1.0))
    gain = np.zeros(len(f))
    for lo, hi, d in bands:
        gain += d * smooth(np.log2(lo) - 0.5, np.log2(lo), octave) * (1 - smooth(np.log2(hi), np.log2(hi) + 0.5, octave))
    gain = db(gain)
    if top:
        gain = gain / np.sqrt(1 + (f / top) ** 2)
    return np.fft.irfft(np.fft.rfft(x, axis=0) * (gain if x.ndim == 1 else gain[:, None]), n=len(x), axis=0)


def spectra(n, r, *shapes):
    """one white noise through several fixed spectra (so they can be faded into one another without combing):
    each shape is (lo Hz, hi Hz, dB/octave falling below lo, dB/octave falling above hi). Unit-RMS arrays."""
    F = np.fft.rfft(r.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / SR)
    f[0] = f[1]
    o = np.log2(f)
    out = []
    for lo, hi, s_lo, s_hi in shapes:
        g = -s_lo * np.maximum(0, np.log2(lo) - o) - s_hi * np.maximum(0, o - np.log2(hi))
        x = np.fft.irfft(F * 10 ** (g / 20), n)
        out.append(x / (np.sqrt(np.mean(x ** 2)) + 1e-12))
    return out


def rustle(n, seconds, r, count, lo, hi, q=1.5, rates=(3.0, 9.0), depth=0.7, tilt=-0.4, puff=0.0):
    """What makes a hiss into leaves: not one noise but many small bands of it between lo and hi Hz, each
    fluttering on its own (depth: how much, rates: how fast, Hz), the lower ones a little stronger; and all of
    them together coming and going a little, as one puff of air moves the whole spray (puff: how much). Unit RMS.
    (Measured, not guessed: noise broken into separate ticks is heard as rain or as a fire; flutter that is all
    fast, as rain; all slow, as the sea.)"""
    x = np.zeros(n)
    for _ in range(count):
        fc = np.exp(r.uniform(np.log(lo), np.log(hi)))
        band = dsp.svf(r.standard_normal(n), fc, q, 'bandn')
        x += band * np.exp(depth * dsp.wander(seconds, r, rate=r.uniform(*rates))[:n]) * (fc / np.sqrt(lo * hi)) ** tilt
    if puff:
        x *= np.exp(puff * dsp.wander(seconds, r, rate=0.7)[:n])
    return x / (np.sqrt(np.mean(x ** 2)) + 1e-12)


def lufs(x):
    import pyloudnorm
    x = np.asarray(x)
    if len(x) < int(0.45 * SR):
        return float('-inf')
    with np.errstate(divide='ignore'):
        return float(pyloudnorm.Meter(SR).integrated_loudness(x))


# ------------------------------------------------------------------------------------ the film
class Film:
    def __init__(self, cues, seed):
        self.cues = cues
        self.seed = seed
        self.rate = cues['rate']
        # A shorter noise buffer changes every subsequent draw from the same
        # seed, all the way back to the first breeze. Keep the 65 s take the
        # return gust was mixed against, trimming each stem to picture length.
        self.cut_duration = cues['duration']
        self.cut_samples = round(self.cut_duration * SR)
        self.duration = max(65, self.cut_duration)
        self.n = int(round(self.duration * SR))
        self.t = np.arange(self.n) / SR                                       # audio time
        self.tc = np.arange(len(cues['tracks']['yaw'])) / self.rate           # control time
        self.tracks = {k: np.asarray(v, float) for k, v in cues['tracks'].items()}
        self.wind_dir = np.asarray(cues['windDir'], float)
        # The gust is not one push but air in lumps, which everything it reaches feels in turn: one slow
        # random curve, carried along with the wind.
        self.lumps = dsp.wander(self.duration + 12, self.rng('lumps'), rate=1.1, octaves=3)
        self.lumps_t = np.arange(len(self.lumps)) / SR - 6.0

    def rng(self, name):
        return dsp.rng(zlib.crc32(name.encode()) + 7919 * self.seed)

    def c(self, name):
        return self.tracks[name]

    def up(self, v):
        """a control-rate curve at the audio rate"""
        return np.interp(self.t, self.tc, v)

    def along(self, x, z):
        return x * self.wind_dir[0] + z * self.wind_dir[1]

    def place(self, along, across):
        """the point this far along the wind and this far across it"""
        w = self.wind_dir
        return along * w[0] - across * w[1], along * w[1] + across * w[0]

    def gust(self, along):
        """materials.js gustAt: how hard the gust (and the breath ahead of it) blows at a place, over the film;
        and what the picture has no need of, its lumps: the same ones reach each place a little later"""
        front = self.c('front')
        fp = front + self.cues['preGap']
        g = (self.c('strength') * (1 - smooth(front - 5, front + 3, along))
             + self.c('pre') * (1 - smooth(fp - 5, fp + 3, along)) * smooth(fp - 30, fp - 14, along))
        return g * (1 + 0.28 * np.interp(self.tc - np.asarray(along, float) / 12.0, self.lumps_t, self.lumps))

    def swell(self, along):
        """materials.js windSwell without the gust: the slow waves that run through the grass all the time"""
        t = self.tc + self.cues['t0']
        return 0.5 + 0.32 * np.sin(t * 0.5 - along * 0.16) + 0.18 * np.sin(t * 0.83 - along * 0.31 + 1.7)

    def hush(self):
        """The air goes slack before a gust: between the breath dying away and the front arriving, the light
        air that was moving everything all but stops (0 as ever, 1 at its stillest)."""
        hit = self.cues['times']['gustAtViewer']
        return smooth(hit - 2.1, hit - 1.45, self.tc) * (1 - smooth(hit - 0.45, hit + 0.1, self.tc))

    def light_air(self, along):
        return (1.5 + 2.0 * self.swell(along)) * (1 - 0.5 * self.hush())

    def speed(self, along):
        """metres a second there: a light air that swells and falls, the breath, the gust, and the gust that
        comes back the other way when it has died (shorter, and not as hard)"""
        g = self.gust(along)
        return self.light_air(along) + 11.0 * np.where(g >= 0, g, -0.72 * g)

    def bearing(self, x, z):
        """degrees right of where the camera looks, and metres away"""
        az = np.degrees(np.arctan2(x - self.c('x'), -(z - self.c('z')))) - self.c('yaw')
        return (az + 180) % 360 - 180, np.hypot(x - self.c('x'), z - self.c('z'))

    def pan(self, x, az, gain=1.0):
        """a mono sound at a bearing (control rate, degrees): equal-power left/right, a little quieter behind
        the head. `gain` is a control-rate curve or a number."""
        a = np.radians(az)
        behind = 0.5 * (1 - np.cos(a))
        th = self.up((np.sin(a) * 0.92 + 1) * np.pi / 4)
        gg = self.up(np.broadcast_to(np.asarray(gain, float) * (1 - 0.2 * behind), self.tc.shape))
        return np.stack([x * np.cos(th) * gg, x * np.sin(th) * gg], axis=1) * np.sqrt(2)

    def ground(self, x, z):
        g = self.cues.get('ground')
        if not g:
            return 1.0 if np.hypot(x, z - 6) < 22 else -50.0
        i = int(round((x - g['x0']) / g['step']))
        j = int(round((z - g['z0']) / g['step']))
        if i < 0 or j < 0 or i >= g['nx'] or j >= g['nz']:
            return -50.0
        return g['h'][j * g['nx'] + i]


def loudness_of(speed, power, still=2.5):
    """how much louder leaves and grass are in a wind of `speed` m/s than in the light air of the calm.
    (Out of doors it is steeper than this; a film has less room.)"""
    return (np.maximum(speed, 0.2) / still) ** power


def drive_of(speed):
    """0 in the calm, 1 in the full gust: what turns a rustle into a roar"""
    return np.clip((speed - 2.6) / 9.0, 0.0, 1.0)


def listener(F):
    """The gust where the listener stands: how hard (0..1, the gust that comes back counted at 0.72), which
    ear it leans to (-0.3..0.3), and how much harder it lands than it holds. Control rate."""
    # what is heard at the listener is the air a couple of metres upwind of them: it is on them as they hear it
    view = F.along(F.c('x'), F.c('z')) - 2.4
    g = F.gust(view)
    mag = np.where(g >= 0, g, -0.72 * g)
    # which ear it is in: from the wind's side while it crosses, from the other when it comes back
    az = np.radians(F.c('windAz') + np.where(g < 0, 180.0, 0.0))
    hit = F.cues['times']['gustAtViewer']
    # (it lands on one cheek; a couple of seconds on, with the petals all round the listener, so is the wind:
    # well under half the lean, or the far ear sits empty in headphones)
    lean = np.sin(az) * np.clip(mag * 1.5, 0, 1) * 0.3 * (1 - 0.7 * smooth(hit + 1.1, hit + 2.1, F.tc))
    surge = 1 + 0.5 * np.exp(-np.maximum(F.tc - hit - 0.05, 0) / 0.7) * (F.tc > hit - 0.3)
    return view, mag, lean, surge, hit


def rushing(F):
    """The short lift in film.js, set back a little behind the return gust.
    Only the rising wind and the petals riding it share this gain."""
    return db(-3.0) * F.tracks.get('rush', np.zeros(len(F.tc)))


def under_the_gust(F, x):
    """A computed stem as the gust has it. In light air it is as made: it is the fine detail there. While it
    blows hard the recordings are the leaves, and noise computed to be leaves sits on them as hiss: then
    it stays under them, 3.8 dB down and without its top."""
    mag = listener(F)[1]
    k = int(1.5 * F.rate)
    held = np.array([mag[max(0, i - k):i + k + 1].max() for i in range(len(mag))])
    wet = F.up(smooth(0.45, 0.75, held))[:, None]
    return x * (1 - wet) + colour(x, top=3800) * db(-3.8) * wet


# ------------------------------------------------------------------------------------ the tree
STIR = 11.0  # metres a second in the crown for a stir of 1: what the full gust is (Film.speed)


def tree(F):
    """The crown, as boughs: each is its leaves and, once it blows, the roar of the bough itself. Each is where
    it is on the hill, so the gust takes the far edge first and comes through, and the tree turns with the view."""
    r = F.rng('tree')
    out = np.zeros((F.n, 2))
    crown = F.cues['crown']
    bole = F.cues['tree']
    across0 = -bole['x'] * F.wind_dir[1] + bole['z'] * F.wind_dir[0]
    boughs = 16
    t = F.tc + F.cues['t0']
    # After the gust that comes back, the air that rises and then turns with the spiral moves the crown again
    # (crownWind.js crownStir): its lift and its pulls, as a share of the full gust, each bough a little after
    # the one before as a pull crosses the tree. (A cue file from before cut 40 has no such track: silence.)
    stir = F.tracks.get('stir', np.zeros(len(F.tc)))
    middle = 0.5 * (crown[0] + crown[1])
    for k in range(boughs):
        al = crown[0] + (k + r.uniform(0.15, 0.85)) / boughs * (crown[1] - crown[0])
        x, z = F.place(al, across0 + r.uniform(-7.5, 7.5))
        y = r.uniform(3, 11)
        stirred = np.interp(F.tc - (al - middle) * 0.08, F.tc, stir)
        g = np.abs(F.gust(al)) + stirred
        speed = F.speed(al) + STIR * stirred
        drive = drive_of(speed)
        # materials.js windSway: the slow nod of a bough, and its quick shaking once it is held over in the gust
        nod = 0.6 * np.sin(t * 1.25 - al * 0.45 + y * 0.2) + 0.25 * np.sin(t * 2.6 - al * 0.9 + y * 0.5)
        shake = g * (0.5 * np.sin(t * 6.3 - al * 1.5 + y * 0.9) + 0.3 * np.sin(t * 9.1 - al * 2.3 + y * 1.7 + 1.0))
        level = loudness_of(speed, 1.17) * np.clip(1 + 0.3 * nod + 0.45 * shake, 0.25, None)
        centre = r.uniform(0.85, 1.2)
        leaves = rustle(F.n, F.duration, r, 5, 700 * centre, 5000 * centre, q=1.6, rates=(1.5, 6), depth=0.7, tilt=-0.6, puff=0.4)
        bough = dsp.air(F.duration, r, center=380 * centre, lo_db=4, hi_db=5, flutter=0.7, rate=4.5, bright=0.9)[:F.n]
        az, dist = F.bearing(x, z)
        sound = leaves * F.up(level * (1 - 0.7 * drive)) + bough * F.up(level * 1.2 * drive ** 1.2)
        out += F.pan(sound, az, np.clip(15.0 / dist, 0.4, 1.4))
    return under_the_gust(F, out / np.sqrt(boughs))


# ------------------------------------------------------------------------------------ the grass
def grass(F):
    """The meadow, as patches of it where they are on the summit (the nearer the louder, and they turn and pass as
    the camera does), so a wave through the grass, the breath and the gust each arrive from their own side."""
    r = F.rng('grass')
    out = np.zeros((F.n, 2))
    spots = []
    step = 3.6
    for gx in np.arange(-22, 20, step):
        for gz in np.arange(-20, 19, step):
            x, z = gx + r.uniform(-1.3, 1.3), gz + r.uniform(-1.3, 1.3)
            if F.ground(x, z) < 0.45:
                continue
            _, dist = F.bearing(x, z)
            if dist.min() > 16:
                continue
            spots.append((x, z))
    for x, z in spots:
        al = F.along(x, z)
        speed = F.speed(al)
        drive = drive_of(speed)
        az, dist = F.bearing(x, z)
        centre = r.uniform(0.8, 1.25)
        blades = rustle(F.n, F.duration, r, 3, 1400 * centre, 6500 * centre, q=1.4, rates=(1.5, 6), depth=0.8, tilt=-0.5, puff=0.4)
        thrash, = spectra(F.n, r, (300 * centre, 1600 * centre, 6, 9))
        thrash *= np.exp(0.35 * dsp.wander(F.duration, r, rate=2.5)[:F.n])
        level = loudness_of(speed, 1.22)
        sound = blades * F.up(level * (1 - 0.75 * drive)) + thrash * F.up(level * 0.62 * drive ** 1.3)
        # an area of grass this far off: 1 / distance, and nothing shouts in the ear
        out += F.pan(sound, az, 2.2 / np.maximum(dist, 1.6))
    # and the rest of the hill beyond them, all round
    for side in (0, 1):
        speed = F.light_air(-4.0 + 8.0 * side) + 11.0 * F.c('gustHillAbs')
        drive = drive_of(speed)
        far = rustle(F.n, F.duration, r, 6, 1000, 5000, q=1.3, rates=(1, 4), depth=0.6, tilt=-0.6)
        low = dsp.air(F.duration, r, center=360, lo_db=4, hi_db=5, flutter=0.5, rate=1.2, bright=0.5)[:F.n]
        out[:, side] += 0.5 * F.up(loudness_of(speed, 1.22)) * (far * F.up(1 - 0.5 * drive) + low * F.up(drive))
    return under_the_gust(F, out / np.sqrt(max(len(spots), 1)) * 2.4)


# ------------------------------------------------------------------------------------ the air itself
def air(F):
    """The wind at the listener: the open air of a hilltop, always; when the gust is on them, its body (low,
    buffeting, different in each ear as wind is) and its rush, leaning to the side it blows from; and after
    it, the air that rises and then turns, far out past the brink: a soft high air that climbs as the petals do."""
    r = F.rng('air')
    view, mag, lean, surge, hit = listener(F)
    times = F.cues['times']
    # the spiral
    turning = np.clip(0.55 * F.c('lift') + 0.45 * F.c('vortex'), 0, 1) * (0.55 + 0.45 * F.c('speed'))
    climb = smooth(times['riseT'], times['releaseT'], F.tc)
    where = np.sin(np.radians(F.c('vortexAz'))) * 0.5
    out = np.zeros((F.n, 2))
    # Wind is a different noise in each ear, but low sounds that have nothing in common between the ears are
    # uncomfortable in headphones: the two lowest layers are part shared, part each ear's own.
    shared_air = dsp.air(F.duration, r, center=220, lo_db=4, hi_db=4.8, flutter=0.3, rate=1.5, bright=0.3)[:F.n]
    shared_body = dsp.air(F.duration, r, center=95, lo_db=3, hi_db=6, flutter=0.45, rate=3.0, bright=0.5)[:F.n]
    for side in (0, 1):
        sign = 1 if side else -1
        ear = 1 + lean * sign
        open_air = 0.8 * shared_air + 0.6 * dsp.air(F.duration, r, center=220, lo_db=4, hi_db=4.8, flutter=0.3, rate=1.5, bright=0.3)[:F.n]
        body = 0.7 * shared_body + 0.714 * dsp.air(F.duration, r, center=95, lo_db=3, hi_db=6, flutter=0.45, rate=3.0, bright=0.5)[:F.n]
        rush = dsp.air(F.duration, r, center=620, lo_db=4.5, hi_db=4.5, flutter=0.6, rate=5.0, bright=0.8, whistle=0.06)[:F.n]
        hiss = dsp.air(F.duration, r, center=2600, lo_db=4, hi_db=5, flutter=0.45, rate=7.0, bright=0.6)[:F.n]
        low_lift = dsp.air(F.duration, r, center=650, lo_db=5, hi_db=5, flutter=0.55, rate=1.3, bright=0.7)[:F.n]
        high_lift = dsp.air(F.duration, r, center=1500, lo_db=5, hi_db=5, flutter=0.55, rate=1.3, bright=0.7)[:F.n]
        out[:, side] = (
            0.16 * open_air * F.up((F.light_air(view) / 2.5) ** 0.8)
            + 0.5 * body * F.up(mag ** 1.4 * surge * ear)
            + 0.4 * rush * F.up(mag ** 1.25 * surge * ear)
            + 0.07 * hiss * F.up(mag ** 1.5 * ear)
            + 0.145 * (low_lift * F.up(turning * (1 - climb)) + high_lift * F.up(turning * climb)) * F.up(1 + where * sign)
        )
    # the pressure of the front arriving: felt more than heard
    thump = dsp.sub_drop(1.3, r, f0=74, f1=40, drop=0.3, decay=0.42, harm=0.12, click=0.0, attack=0.09)
    dsp.place(out, np.stack([thump, thump], axis=1), hit - 0.1, 0.5)
    # The air that goes up after that gust. Nothing stands in its way (the tree
    # and the grass are still), so there is no roar in it: the body of moving air and its rush past the ears,
    # coming in surges as wind does (a steady rush is a waterfall). (Numbers of its own: what is above
    # sounds as it did before there was any of this.)
    up = rushing(F)
    if up.max() > 0:
        r2 = F.rng('updraft')
        # Let the picture set the rise and fall, with very little extra flutter.
        swell = F.up(up ** 0.9) * surges(F)
        shared_body = dsp.air(F.duration, r2, center=260, lo_db=3.5, hi_db=4.2, flutter=0.28, rate=2.0, bright=0.4)[:F.n]
        for side in (0, 1):
            body = 0.75 * shared_body + 0.66 * dsp.air(F.duration, r2, center=260, lo_db=3.5, hi_db=4.2, flutter=0.28, rate=2.0, bright=0.4)[:F.n]
            rush = dsp.air(F.duration, r2, center=600, lo_db=4.5, hi_db=4.5, flutter=0.34, rate=4.0, bright=0.8)[:F.n]
            hiss = dsp.air(F.duration, r2, center=2600, lo_db=4, hi_db=5, flutter=0.3, rate=7.0, bright=0.6)[:F.n]
            out[:, side] += (UP_BODY * body + UP_RUSH * rush + UP_HISS * hiss) * swell
    return out


# how much of each part of the air that goes up (set by measurement, as MIX is)
UP_BODY, UP_RUSH, UP_HISS = 0.19, 0.16, 0.015


def surges(F):
    """The air that goes up comes in surges, the same ones in everything that is heard of it: a random rise
    and fall, a couple of dB either way (audio rate, about 1). No more than that: what is seen goes up evenly."""
    w = dsp.wander(F.duration, F.rng('updraft surges'), rate=1.6, octaves=3)[:F.n]
    return np.exp(np.clip(0.2 * w, -0.36, 0.36))


# ------------------------------------------------------------------------------------ recorded wind
FIELD = os.path.join(ROOT, 'assets', 'sound')


def recording(name, n, r, cross=2.0, wide=False):
    """A field recording as long as the film (stereo): laid end to end from where it is cut, each join a long
    crossfade, starting at a random place so two uses of one recording do not line up. A mono one is the same
    in both ears, or (wide) another part of itself in each, as open wind is. None if it is not there."""
    path = os.path.join(FIELD, name)
    if not os.path.exists(path):
        return None
    x, sr = sf.read(path, dtype='float64', always_2d=True)
    assert sr == SR, f'{path}: {sr} Hz, wanted {SR}'
    k = dsp.n_of(cross)
    fade = np.sin(np.linspace(0, np.pi / 2, k))[:, None]
    body = len(x) - k                                    # a lap of the loop: the tail is folded into the head
    lap = x[:body].copy()
    lap[:k] = x[:k] * fade + x[body:] * fade[::-1]
    start = int(r.integers(0, body))
    idx = (start + np.arange(n)) % body
    if lap.shape[1] > 1:
        return lap[idx]
    other = (idx + body // 2) % body if wide else idx
    return np.stack([lap[idx, 0], lap[other, 0]], axis=1)


# how much of each recording (they are cut to one loudness: see assets/sound/SOURCE.txt)
CALM, HERE, CROWN, RUSH = 0.72, 2.4, 1.4, 1.8
RISING = 3.3


def field(F):
    """Real wind under the computed one. Light air all through, going slack before the gust as the picture
    does; and a strong wind in trees, let through as hard as the gust blows: at the listener, leaning to the
    side it comes from, and (another stretch of the same recording) in the crown of the tree, where the tree
    is, which the gust reaches first. And, if it is there, open wind rushing past the ears, with the gust."""
    r = F.rng('field')
    out = np.zeros((F.n, 2))
    view, mag, lean, surge, hit = listener(F)
    calm = recording('wind-calm.flac', F.n, r)
    if calm is not None:
        # (hardly swelling with the waves in the grass: one recording rising and falling every ten seconds
        # is the sea; it has its own comings and goings. Thinned in its low middle, where wind in pines is
        # thick, and all but gone in the hush, or the breath before it and the hush itself go for little.)
        calm = colour(calm, (150, 450, -3.0))
        out += CALM * calm * F.up((F.light_air(view) / 2.5) ** 0.3 * (1 - 0.62 * F.hush()))[:, None]
    # (leaning half as far as the computed wind does: a recording has two ears of its own, and this stem is
    # most of the gust, which must not sit in one loudspeaker. The breath before it is small and all on one
    # cheek: that leans as far as it likes, and is let through a little harder than its size, to be felt.)
    side = 1 - 0.5 * smooth(hit - 1.0, hit - 0.3, F.tc)
    breath = 0.5 + side
    ears = np.stack([F.up(mag ** 1.2 * surge * breath * (1 + side * lean * sign)) for sign in (-1, 1)], axis=1)
    here = recording('wind-gust.flac', F.n, r)
    there = recording('wind-gust.flac', F.n, r)
    if here is not None:
        # (a little more of where leaves are heard: these, not the computed ones, are the leaves)
        here, there = colour(here, (1500, 4500, 1.75)), colour(there, (1500, 4500, 1.75))
        out += HERE * here * ears
        crown = F.cues['crown']
        bole = F.cues['tree']
        blow = np.mean([np.abs(F.gust(al)) for al in np.linspace(crown[0], crown[1], 7)], axis=0)
        az, dist = F.bearing(bole['x'], bole['z'])
        # (the tree is to one side: once the gust is all round, its roar is too, and a little less of it)
        around = smooth(hit + 1.1, hit + 2.1, F.tc)
        out += CROWN * F.pan(there.mean(axis=1), az * (1 - 0.7 * around), np.clip(15.0 / dist, 0.4, 1.4) * blow ** 1.1 * (1 - 0.16 * around) * breath)
    rush = recording('wind-rush.flac', F.n, r, wide=True)
    if rush is not None:
        out += RUSH * rush * ears
    # The same open wind, going up past the ears after the gust: all round, leaning to neither side.
    up = rushing(F)
    if up.max() > 0:
        rising = recording('wind-rush.flac', F.n, r, wide=True)
        if rising is not None:
            # (in surges, with the computed air. Less of its top: this much of it, held, is a hiss; and none of
            # its bottom, where wind on a microphone thumps: turned up this far those are heard as thunder)
            rising = dsp.butter(colour(rising, (3000, 16000, -3.0)), 'high', 240, order=2)
            # (a mono recording, another stretch of it in each ear: with nothing else of the gust round it
            # that is two unrelated noises, one an ear. Part of each is given to both.)
            rising = (0.85 * rising + 0.5 * rising.mean(axis=1, keepdims=True)) / 1.128
            out += RISING * rising * (F.up(up ** 0.9) * surges(F))[:, None]
    return out


# ------------------------------------------------------------------------------------ the petals
def petals(F):
    """The flight going by: nothing in nature (a petal makes no sound), so only what tells the ear they are
    there: a fine dry flutter moving the way they move, and a few that pass close."""
    r = F.rng('petals')
    T = F.tc
    times = F.cues['times']
    hit = times['gustAtViewer']
    crossing = smooth(hit, hit + 0.9, T) * (1 - smooth(times['shedEnd'] + 0.2, times['shedEnd'] + 2.0, T))
    # (thrown back by the gust that comes round, until it is spent and they only rise)
    back = 0.45 * smooth(times['returnT'] + 0.4, times['returnT'] + 1.1, T) * (1 - smooth(times['riseT'] + 0.2, times['riseT'] + 2.0, T))
    breath = 0.1 * smooth(19.4, 19.8, T) * (1 - smooth(20.2, 21.0, T))
    # (as it goes up, see below; once it has gone up there is nothing to hear but the air that carries it: see air)
    flux = crossing + back + breath
    # the way they travel across the view: with the wind, and against it when it turns back
    way = np.where(F.c('strength') < -0.05, -1.0, 1.0) * np.sign(-np.sin(np.radians(F.c('windAz'))) + 1e-6)   # +1: left to right
    out = np.zeros((F.n, 2))
    streams = 6
    for k in range(streams):
        period = r.uniform(0.7, 1.5)
        u = (T / period + r.uniform()) % 1.0
        centre = r.uniform(0.85, 1.25)
        paper = rustle(F.n, F.duration, r, 4, 1500 * centre, 5200 * centre, q=1.3, rates=(2.5, 7), depth=0.7)
        th = F.up((way * (2 * u - 1) * r.uniform(0.6, 0.95) + 1) * np.pi / 4)
        a = F.up(flux ** 1.15 * np.sin(np.pi * u) ** 0.8)
        out += np.stack([paper * a * np.cos(th), paper * a * np.sin(th)], axis=1)
    out /= np.sqrt(streams)
    # a few that pass right by the ear, most of them just after the gust lands
    for k in range(11):
        at = hit + 0.35 + 5.6 * (k / 11) ** 1.5 + r.uniform(-0.12, 0.12)
        length = r.uniform(0.26, 0.5)
        m = dsp.n_of(length)
        whirr = dsp.air(length, r, center=r.uniform(1900, 3600), lo_db=6, hi_db=5, flutter=0.9, rate=r.uniform(26, 44), bright=0.8)[:m]
        whirr *= np.sin(np.pi * np.linspace(0, 1, m)) ** 1.5
        th = (way[min(int(at * F.rate), len(way) - 1)] * np.linspace(-0.95, 0.95, m) + 1) * np.pi / 4
        dsp.place(out, np.stack([whirr * np.cos(th), whirr * np.sin(th)], axis=1), at, db(r.uniform(-9, -3)))
    # As they go up after the gust, the same dry flutter from all round.
    # A few pass by the ear, climbing in pitch as they go by.
    up = rushing(F)
    if up.max() > 0:
        r2 = F.rng('petals up')
        rise = np.zeros((F.n, 2))
        streams = 7
        for k in range(streams):
            period = r2.uniform(0.45, 0.9)
            u = (T / period + r2.uniform()) % 1.0
            centre = r2.uniform(0.9, 1.35)
            paper = rustle(F.n, F.duration, r2, 4, 1500 * centre, 5200 * centre, q=1.3, rates=(3, 9), depth=0.7)
            th = (r2.uniform(-0.8, 0.8) * (1 if k % 2 else -1) * 0.5 + (k / (streams - 1) * 2 - 1) * 0.5 + 1) * np.pi / 4
            a = F.up(up ** 1.15 * np.sin(np.pi * u) ** 0.8)
            rise += np.stack([paper * a * np.cos(th), paper * a * np.sin(th)], axis=1)
        out += UP_FLUTTER * rise / np.sqrt(streams)
        t0, t1 = times.get('riseStart', times['riseT'] + 0.55), times['turnT']
        passes = max(1, round((t1 - t0) * 1.15))
        for k in range(passes):
            at = t0 + (t1 - t0) * (k + r2.uniform(0.1, 0.9)) / passes
            length = r2.uniform(0.18, 0.32)
            m = dsp.n_of(length)
            centre = r2.uniform(2200, 4200)
            whirr = dsp.air(length, r2, center=centre, lo_db=6, hi_db=5, flutter=0.9, rate=r2.uniform(30, 48), bright=0.8)[:m]
            whirr = dsp.svf(whirr, centre * 2 ** np.linspace(-0.4, 0.5, m), 1.1, 'bandn')
            whirr *= np.sin(np.pi * np.linspace(0, 1, m)) ** 1.5 / (np.sqrt(np.mean(whirr ** 2)) + 1e-12)
            th = (r2.uniform(-0.85, 0.85) + 1) * np.pi / 4
            gain = db(r2.uniform(-12, -6)) * float(np.interp(at, T, up))
            dsp.place(out, np.stack([whirr * np.cos(th), whirr * np.sin(th)], axis=1), at, gain)
    return out


UP_FLUTTER = 0.7


# ------------------------------------------------------------------------------------ footsteps
def brush(r, seconds, lo, hi, attack, tau, bands=8):
    """grass against a shoe: a short burst of the same many-banded hiss, fluttering fast"""
    n = dsp.n_of(seconds)
    return unit(rustle(n, seconds, r, bands, lo, hi, q=1.3, rates=(20, 60), depth=0.8, tilt=-0.3) * dsp.env_exp(seconds, tau, attack=attack))


def footstep(r, speed, heavy=0.0, stems=True):
    """One step through ankle-high meadow grass on turf: the heel coming down through the blades onto the turf
    (the brush of the grass, and under it a soft push of low sound with no note in it), the roll onto the ball
    of the foot, a few stems snapping back. `speed` m/s sets how long the foot is down. Returns the sound and
    where in it the heel lands.
    (Measured, each alone and in the walk of the mix: the brush comes up slowly, with a quick start it is a
    whip; bright and dry it is a broom on a floor; a thump that rings, however low, is a heartbeat.)"""
    down = float(np.clip(0.15 * (0.85 / max(speed, 0.3)) ** 0.6, 0.12, 0.3))   # heel to ball of the foot
    lead = 0.12
    x = np.zeros(dsp.n_of(lead + down + 0.7))
    tone = r.uniform(0.86, 1.16)
    soft = r.uniform(-2.5, 2.5)                          # no two steps land alike
    dsp.place(x, brush(r, 0.5, 550 * tone, 3400 * tone, 0.08, 0.11, bands=9), lead - 0.05, db(-5 + heavy + soft))
    # the foot pressing into turf
    m = dsp.n_of(0.2)
    thud, = spectra(m, r, (70 * tone, 240 * tone, 9, 12))
    thud *= dsp.env_exp(0.2, 0.035, attack=0.012)[:m]
    dsp.place(x, unit(thud), lead, db((-14 if stems else -20) + 4 * heavy + r.uniform(-2.5, 2.5)))
    dsp.place(x, brush(r, 0.42, 700 * tone, 4000 * tone, 0.06, 0.09, bands=7), lead + down - 0.03, db(-10 + soft))
    for _ in range(int(r.integers(2, 7)) if stems else 0):
        k = dsp.n_of(r.uniform(0.001, 0.003))
        tick = dsp.butter(r.standard_normal(k + 64), 'high', r.uniform(1800, 4000))[64:] * np.hanning(k)
        dsp.place(x, unit(tick), lead + r.exponential(0.09), db(r.uniform(-34, -24)))
    return dsp.fade(colour(dsp.butter(x, 'low', 6500), (1500, 3800, -1.75)), 0.002, 0.05), lead


def steps(F):
    r = F.rng('steps')
    out = np.zeros((F.n, 2))
    for s in F.cues['steps']:
        speed = s['speed']
        # Backing away in the wind they are hardly heard, and must not be: a thump under a gust is thunder,
        # and small sharp sounds in it are rain.
        back = s['way'] == 'back'
        x, lead = footstep(r, speed, 0.3 if back and speed > 0.8 else 0.0, stems=not back)
        level = db(20 * np.log10(0.42 + 0.58 * min(speed, 1.0) / 0.85) + r.uniform(-2.5, 2.5) - (5.0 if back else 0.0))
        if s['t'] < F.cues['times']['walkEnd']:
            # Let the weight ebb over a few paces. Tread more lightly as
            # the fox turns. Preserve the footfalls and all later RNG draws.
            weight = .85 * np.sin(1.36 * s['t'] - .78) + .46 * np.sin(2.29 * s['t'] + .45)
            level *= db(-2.5 + weight - .7 * smooth(8.6, 9.8, s['t']))
        pan = (0.11 if s['foot'] == 'R' else -0.11) + r.uniform(-0.03, 0.03)
        # nobody walks like a clock: a frame or so either way
        dsp.place(out, dsp.pan_to_stereo(x, pan), s['t'] - lead + r.uniform(-0.022, 0.022), level)
        # the leg swinging through: cloth, softly, between this step and the next
        if speed > 0.3:
            m = dsp.n_of(0.3)
            cloth, = spectra(m, r, (700, 4200, 6, 12))
            cloth *= np.sin(np.pi * np.linspace(0, 1, m)) ** 2
            dsp.place(out, dsp.pan_to_stereo(cloth, -pan * 0.6), s['t'] + 0.5 * F.cues['stride'] / speed - 0.15, level * db(-27))
    return out


# ------------------------------------------------------------------------------------ the fox
# The fox's bark as it leaves the fox (the recording's peak is at -6 dBFS: assets/sound/SOURCE.txt), and how
# far into the recording the bark begins.
BARK, BARK_LEAD = 1.0, 0.067


def fox(F):
    """The fox calls once, as it looks round at them (cast.js foxCalls): a real red fox, one bark, from where
    the fox sits, quieter the further off they still are. Without the recording this stem is silent."""
    out = np.zeros((F.n, 2))
    path = os.path.join(FIELD, 'fox-bark.flac')
    calls = F.cues['times'].get('foxCalls', [])
    if not calls or not os.path.exists(path):
        return out
    x, sr = sf.read(path, dtype='float64')
    assert sr == SR and x.ndim == 1, f'{path}: wanted mono at {SR} Hz'
    one = np.zeros(F.n)
    for t in calls:
        # (the air between: a little of its top is lost on the way, as of anything heard from a few metres off)
        dsp.place(one, dsp.butter(x, 'low', 7000), t - BARK_LEAD, BARK)
    az, dist = F.bearing(F.cues['fox']['x'], F.cues['fox']['z'])
    return F.pan(one, az * 0.8, np.clip(5.0 / np.maximum(dist, 1.0), 0.3, 1.5))


# ------------------------------------------------------------------------------------ the mix
STEMS = {'air': air, 'field': field, 'tree': tree, 'grass': grass, 'petals': petals, 'steps': steps, 'fox': fox}
# dB on each stem as made, and on the whole (set by measurement: see the levels this prints)
MIX = {'air': -24.3, 'field': -10.5, 'tree': -50.7, 'grass': -42.7, 'petals': -41.0, 'steps': -15.7, 'fox': -13.5}
MASTER = 5.5


def windows(F):
    times = F.cues['times']
    start = times.get('riseStart', times['riseT'] + 0.55)
    return [('walk', 2, 12), ('still', 14.5, 18), ('breath', 19.3, 20.8), ('hush', 20.9, 21.4),
            ('gust', 22.7, 24.5), ('crossing', 24.5, 27), ('back', 29.2, 31), ('rise', start, times['turnT']),
            ('spiral', times['turnT'] + 2.2, times['releaseT'] - 0.25), ('after', F.cut_duration - 12, F.cut_duration - 2)]


def master(F, stems):
    mix = np.zeros((F.cut_samples, 2))
    t = F.t[:F.cut_samples]
    times = F.cues['times']
    # Leave room for the ascending phrase and the small movement of the
    # hand. Keep the footfalls, the two gusts and the first lift intact.
    space = smooth(times['turnT'] + 1.6, times['turnT'] + 4.6, t) * (1 - smooth(times['releaseT'] - .12, times['releaseT'] + 2.1, t))
    under = db(-2.2 * space)[:, None]
    for name, x in stems.items():
        part = x[:F.cut_samples] * db(MIX.get(name, 0.0) + MASTER)
        mix += part if name in ('steps', 'fox') else part * under
    mix = dsp.butter(mix, 'high', 28, order=2)
    # with the picture: up from black, and out to it
    mix *= (smooth(0.0, 0.9, t) * (1 - smooth(F.cut_duration - 1.5, F.cut_duration - 0.12, t)))[:, None]
    before = 20 * np.log10(np.abs(mix).max() + 1e-12)
    return fx.limit(mix, ceiling_db=-1.5, lookahead=0.004, release=0.25), before


def report(F, name, x):
    row = ' '.join(f'{label} {lufs(x[round(a * SR):round(b * SR)]):6.1f}' for label, a, b in windows(F))
    print(f'  {name:7s} peak {20 * np.log10(np.abs(x).max() + 1e-12):6.1f} dBFS | LUFS: {row}')


def main():
    global FIELD
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--cues', default=os.path.join(ROOT, 'renders', 'sound', 'cues.json'))
    ap.add_argument('--out', default=os.path.join(ROOT, 'renders', 'sound'))
    ap.add_argument('--only', default='')
    ap.add_argument('--mix-only', action='store_true')
    ap.add_argument('--seed', type=int, default=7)
    ap.add_argument('--name', default='ambience')
    ap.add_argument('--field', default=FIELD, help='where the field recordings are')
    args = ap.parse_args()
    FIELD = args.field
    with open(args.cues, encoding='utf-8') as f:
        F = Film(json.load(f), args.seed)
    stem_dir = os.path.join(args.out, 'stems')
    os.makedirs(stem_dir, exist_ok=True)
    only = [s for s in args.only.split(',') if s]
    for s in only:
        if s not in STEMS:
            sys.exit(f'ambience: no stem "{s}" (there are: {", ".join(STEMS)})')
    stems = {}
    for name, make in STEMS.items():
        path = os.path.join(stem_dir, f'{name}.wav')
        again = not args.mix_only and (not only or name in only)
        if again or not os.path.exists(path):
            if args.mix_only:
                sys.exit(f'ambience: no {path} to mix')
            t0 = time.time()
            x = make(F)[:F.cut_samples]
            sf.write(path, x.astype(np.float32), SR, subtype='FLOAT')
            print(f'{name}: made in {time.time() - t0:.1f} s', flush=True)
        else:
            x, sr = sf.read(path, dtype='float64')
            assert sr == SR
        stems[name] = x
    print('stems as made:')
    for name, x in stems.items():
        report(F, name, x)
    mix, before = master(F, stems)
    print(f'the mix (its peak before the limiter {before:.1f} dBFS):')
    report(F, 'mix', mix)
    path = os.path.join(args.out, f'{args.name}.wav')
    sf.write(path, mix, SR, subtype='PCM_24')
    print(f'{path}: {len(mix) / SR:.2f} s, integrated {lufs(mix):.1f} LUFS')
    # what the mix is meant to land on, for checking it against the picture (earshot timeline --cues)
    times = F.cues['times']
    events = [{'t': s['t'], 'kind': 'step', 'id': f"step {i + 1} {s['foot']}"} for i, s in enumerate(F.cues['steps'])]
    events += [{'t': times['breathAtViewer'], 'kind': 'wind', 'id': 'breath'}, {'t': times['gustAtViewer'], 'kind': 'wind', 'id': 'gust'}]
    events += [{'t': t, 'kind': 'call', 'id': 'fox'} for t in times.get('foxCalls', [])]
    with open(os.path.join(args.out, f'{args.name}.cues.json'), 'w', encoding='utf-8') as f:
        json.dump({'fps': F.cues['fps'], 'events': sorted(events, key=lambda e: e['t'])}, f, indent=1)


if __name__ == '__main__':
    main()
