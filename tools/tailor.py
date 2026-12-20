"""Rebuild the film costume from the untouched Tripo files. Run from repo root."""
from io import BytesIO
from pathlib import Path
import subprocess
import numpy as np
from PIL import Image
from scipy import sparse
from scipy.spatial import Delaunay, cKDTree


def run(mode, data=b''):
    return subprocess.run(['node', 'tools/tailor.mjs', mode], input=data,
                          stdout=subprocess.PIPE, check=True).stdout


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t*t*(3-2*t)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-12)


def edges(f):
    return np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])


def ring(p, f, cut):
    e = edges(f)
    _, i, count = np.unique(np.sort(e, axis=1), axis=0, return_index=True, return_counts=True)
    boundary = e[i[count == 1]]
    boundary = boundary[np.abs(p[boundary, 1].mean(1) - cut) < .017]
    links = dict(boundary)
    loop = [boundary[0, 0]]
    while links[loop[-1]] != loop[0]:
        loop.append(links[loop[-1]])
        assert len(loop) <= len(links)
    assert len(loop) == len(boundary)
    return np.array(loop)


def weld(pos, triangles):
    p, first, index = np.unique(pos, axis=0, return_inverse=True, return_index=True)
    f = index.reshape(-1)[triangles]
    return p.astype(float), first, f


def bridge(p, f, bottom, head, top):
    # Match the two irregular loops with a minimum-cost strip of triangles.
    # Penalise narrow facets and disallow backward-facing diagonals.
    h = head[top]
    distance = np.linalg.norm(p[bottom, None] - h[None], axis=2)
    i, j = np.unravel_index(distance.argmin(), distance.shape)
    a = np.roll(bottom, -i)
    b = len(p) + (j - np.arange(len(h))) % len(h)
    p = np.vstack((p, h))
    a, b = np.r_[a, a[0]], np.r_[b, b[0]]
    cost = np.full((len(a), len(b)), np.inf)
    cost[0, 0] = 0
    prev = {}
    for i, u in enumerate(a):
        for j, v in enumerate(b):
            for di, dj, w in ((1, 0, a[i-1]), (0, 1, b[j-1])):
                if i < di or j < dj or not np.isfinite(cost[i-di, j-dj]):
                    continue
                tri = (u, w, v)
                A, B, C = p[list(tri)] * 1000
                normal = (A+B+C)/3 - [7, 0, 43]
                normal[1] = 0
                area = np.dot(np.cross(B-A, C-A), normal)/36
                if area <= .01:
                    continue
                length = np.sum((A-B)**2+(B-C)**2+(C-A)**2)
                score = cost[i-di, j-dj] + length/area + .025*length
                if score < cost[i, j]:
                    cost[i, j] = score
                    prev[i, j] = (i-di, j-dj, tri)
    i, j = len(a)-1, len(b)-1
    strip = []
    while i or j:
        i, j, tri = prev[i, j]
        strip.append(tri)
    return p, np.vstack((f, strip))


stream = BytesIO(run('extract'))


def read(n, dtype, cols):
    return np.frombuffer(stream.read(n * 4 * cols), dtype).reshape(n, cols)


nh, ih, nv, iv = read(1, '<u4', 4)[0].tolist()
head, _, hf = weld(read(nh, '<f4', 3), read(ih//3, '<u4', 3))
pos, uv, faces = read(nv, '<f4', 3), read(nv, '<f4', 2), read(iv//3, '<u4', 3)
tex = np.asarray(Image.open(BytesIO(stream.read())))
u, v = ((uv % 1) * tex.shape[0]).astype(int).T
p, original, f = weld(pos, faces)
hf = hf[head[hf, 1].min(1) >= .6795]
top = ring(head, hf, .6795)
# No bob or face from the new model. Remove disconnected scraps and inner shells.
f = f[p[f, 1].max(1) <= .577]
links = edges(f)
adj = sparse.csr_matrix((np.ones(len(links)), links.T), shape=(len(p),)*2)
_, labels = sparse.csgraph.connected_components(adj, directed=False)
f = f[labels[f[:, 0]] == np.bincount(labels).argmax()]
used, f = np.unique(f, return_inverse=True)
f = f.reshape(-1, 3)
bottom = ring(p[used], f, .577)
r, g, b = tex[v, u][original[used]].astype(float).T
x, y, z = p[used].T * 1000

# Reconstruct the curvature across the raised mark below the right shoulder
# seam using the undamaged cloth around it. Do this before computing normals.
U = (z - 119) / 24
V = (y - 405) / 18
d = np.hypot(U, V)
sample = (d > 1.02) & (d < 1.72) & (x < 10) & (z > 91) & (y < 430 + .26*(z-118))
basis = np.stack([np.ones_like(U), U, V, U**2, U*V, V**2, U**3, U**2*V, U*V**2, V**3], axis=1)
fit = np.linalg.lstsq(basis[sample], x[sample], rcond=None)[0]
# Some of the raised faces fold back on themselves. Unfold the patch
# in the tangent plane before projecting it onto the reconstructed sleeve.
patch = np.flatnonzero((d < 1.17) & (x < 5) & (z > 90))
e = edges(f)
links = sparse.csr_matrix((np.ones(len(e)), e.T), shape=(len(x),)*2)[patch]
links = sparse.diags(1 / np.asarray(links.sum(1)).ravel()) @ links
for _ in range(560):
    y[patch] = links @ y
    z[patch] = links @ z
U, V = (z - 119) / 24, (y - 405) / 18
basis = np.stack([np.ones_like(U), U, V, U**2, U*V, V**2, U**3, U**2*V, U*V**2, V**3], axis=1)
x += (basis @ fit - x) * (1-smooth(.94, 1.37, d)) * (x < 5) * smooth(87, 96, z)

# Only class boundaries come from the original albedo. The red specks on
# white fabric and the embossed normal texture never enter the renderer.
neck = (y > 529) & (np.abs(z) < 73) & (x < 81)
hands = (y < 266) & (x > 125) & (np.abs(z) < 104)
skin = (neck | hands) & (r-g > 20) & (g > 90) & (b < 202)
skin |= y > 566
white = (g > 115) & ~skin & (y > 183)
white |= (y > 342) & ~skin
labels = np.where(skin, 1, np.where(white, 0, 2))
# Fit the seat, belt, dropped shoulders and base of the neck independently.
# Already in the +z forward rest frame of the first sculpt, in metres.
lower = 1-smooth(64, 255, y)
X = .009 - (z - 3) * (.001095 + .00010*lower)
Y = np.interp(y, [0, 185, 320, 555, 577], [0, .221, .369, .642, .669])
Z = .015 + x * (.00122 + .00005*lower)
# Let the outer fabric settle into the turf before the first flower stems.
# The knees and the higher pleats stay exactly at their original height.
Y *= 1 - .84 * smooth(.243, .337, np.hypot(X,Z)) * (1-smooth(.049,.123,Y))
t = smooth(553, 577, y)
X += t * (.007 - (z - 2)*.00107 - X)
Z += t * (.043 + (x - 24)*.00131 - Z)
p = np.column_stack((X,Y,Z))
# The central strokes have a tiny overhang with folded topology. Replace
# this disk by a fresh triangulation with exactly the original boundary.
cut = ((np.hypot(X+.121, Y-.4566) < .004) & (Z < .018))[f].any(1)
pairs, counts = np.unique(np.sort(edges(f[cut]), axis=1), axis=0, return_counts=True)
border = pairs[counts == 1]
rim = np.unique(border)
disk = rim[Delaunay(p[rim,:2]).simplices][:,::-1]
cx, cy = p[disk,:2].mean(1).T
inside = np.zeros(len(disk), dtype=bool)
for (ax, ay), (bx, by) in p[border,:2]:
    if ay != by:
        inside ^= ((ay > cy) != (by > cy)) & (cx < ax + (cy-ay)*(bx-ax)/(by-ay))
disk = disk[inside]
pairs, counts = np.unique(np.sort(edges(disk), axis=1), axis=0, return_counts=True)
assert np.array_equal(pairs[counts == 1], border)
f = np.vstack((f[~cut], disk))
used, remap = np.unique(f, return_inverse=True)
bottom = np.searchsorted(used, bottom)
p, labels, f = p[used], labels[used], remap.reshape(-1,3)
p[bottom,1] = .669 + .23*(p[bottom,1]-.669)
for _ in range(4):
    loop = p[bottom]
    p[bottom] += .18 * (np.roll(loop,1,0)+np.roll(loop,-1,0)-2*loop) * [1,0,1]
p, f = bridge(p, f, bottom, head, top)
labels = np.r_[labels, np.ones(len(top), dtype=int)]
e = edges(f)
adj = sparse.csr_matrix((np.ones(len(e)), e.T), shape=(len(p),)*2)
adj = adj + adj.T
mean = sparse.diags(1 / np.maximum(1, np.asarray(adj.sum(1)).ravel())) @ adj
for _ in range(3):
    weights = mean @ np.eye(3)[labels]
    change = weights.max(1) >= .67
    labels[change] = weights[change].argmax(1)
# A cuff border or UV island can put a few texels on the wrong fabric.
# Retain the two hands and neck, and only connected fields of each dye.
for material, keep in [(0, 1), (1, 3), (2, 1)]:
    ids = np.flatnonzero(labels == material)
    _, region = sparse.csgraph.connected_components(adj[ids][:, ids], directed=False)
    largest = np.argsort(np.bincount(region))[-keep:]
    stray = ids[~np.isin(region, largest)]
    if len(stray):
        known = np.flatnonzero(labels != material)
        labels[stray] = labels[known[cKDTree(p[known]).query(p[stray])[1]]]
# Relax the newly joined strip but leave the head boundary exact.
for _ in range(4):
    mask = (p[:,1]>.652)&(p[:,1]<.668)
    p[mask] += .24 * ((mean @ p)[mask] - p[mask])
a, b, c = p[f].transpose(1, 0, 2)
cross = np.cross(b-a,c-a)
n = np.zeros_like(p)
for j in range(3):
    np.add.at(n, f[:, j], unit(cross))
n = unit(n)
n = unit(.56*n + .44*(mean @ n))
# Local relief supplements the sky-visibility bake. Positive
# means an exposed ridge, negative a valley. Keep values in cloth space.
broad = p
for _ in range(9):
    broad = mean @ broad
relief = np.sum((p-broad) * n, axis=1)
ridge = .5 + .5*np.tanh(relief * 430)
ridge[-len(top):] = .5
data = (np.array([len(p),len(f)], '<u4').tobytes() + p.astype('<f4').tobytes()
        + n.astype('<f4').tobytes() + f.astype('<u4').tobytes())
ao = np.frombuffer(run('ao', data), '<f4')
for _ in range(2):
    ao = .45 * ao + .55 * (mean @ ao)
ao[-len(top):] = 1
# Preserve the seam, the collar and all material transitions in the live LOD.
locked = (np.abs(mean @ labels - labels) > .01) | (p[:, 1] > .641)
live = np.frombuffer(run('lod', data + locked.astype('u1').tobytes()), '<u4')
# Soften pixel-sized stair steps where the neck and wrists meet the cotton.
skin = (labels == 1).astype(float)
for _ in range(4):
    skin = .25*skin + .75*(mean @ skin)
# SoA layout for direct typed views, followed by two index lists.
with Path('assets/girl-film.bin').open('wb') as out:
    np.array([len(p), f.size, live.size, len(top)], '<u4').tofile(out)
    p.astype('<f4').tofile(out)
    np.round(n * 32767).astype('<i2').tofile(out)
    np.round(np.c_[labels, ao * 255, ridge * 255, skin * 255]).astype('u1').tofile(out)
    if len(p) % 2:
        out.write(b'\0\0')
    f.astype('<u4').tofile(out)
    live.tofile(out)
print(f'{len(p)} vertices, {len(f)} triangles ({len(live)//3} live), {len(top)} head seam vertices')

