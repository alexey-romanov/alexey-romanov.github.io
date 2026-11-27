#!/usr/bin/env python3
"""Convert a binary STL into a welded, indexed GLB with smooth normals.

Usage: python3 tools/stl_to_glb.py IN.stl OUT.glb
"""
import json, struct, sys
import numpy as np


def main(src, dst):
    b = open(src, 'rb').read()
    n = struct.unpack('<I', b[80:84])[0]
    rec = np.frombuffer(b[84:84 + n * 50], dtype=np.dtype([('n', '<3f4'), ('v', '<9f4'), ('a', '<u2')]))
    corners = rec['v'].reshape(-1, 3)
    pos, inv = np.unique(corners, axis=0, return_inverse=True)
    idx = inv.reshape(-1, 3).astype(np.uint32)
    idx = idx[(idx[:, 0] != idx[:, 1]) & (idx[:, 1] != idx[:, 2]) & (idx[:, 0] != idx[:, 2])]  # drop degenerate
    a, b_, c = pos[idx[:, 0]], pos[idx[:, 1]], pos[idx[:, 2]]
    fn = np.cross(b_ - a, c - a)  # area-weighted
    nrm = np.zeros_like(pos, dtype=np.float64)
    for k in range(3): np.add.at(nrm, idx[:, k], fn)
    nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-20)
    pos = pos.astype(np.float32); nrm = nrm.astype(np.float32); flat = idx.ravel()
    blobs = [pos.tobytes(), nrm.tobytes(), flat.tobytes()]
    offs, o = [], 0
    for blob in blobs: offs.append(o); o += (len(blob) + 3) & ~3
    bin_ = b''.join(x + b'\0' * (((len(x) + 3) & ~3) - len(x)) for x in blobs)
    gltf = {
        'asset': {'version': '2.0', 'generator': 'stl_to_glb.py'},
        'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0}],
        'meshes': [{'primitives': [{'attributes': {'POSITION': 0, 'NORMAL': 1}, 'indices': 2}]}],
        'buffers': [{'byteLength': len(bin_)}],
        'bufferViews': [{'buffer': 0, 'byteOffset': offs[i], 'byteLength': len(blobs[i]),
                         'target': 34963 if i == 2 else 34962} for i in range(3)],
        'accessors': [
            {'bufferView': 0, 'componentType': 5126, 'count': len(pos), 'type': 'VEC3',
             'min': pos.min(0).tolist(), 'max': pos.max(0).tolist()},
            {'bufferView': 1, 'componentType': 5126, 'count': len(nrm), 'type': 'VEC3'},
            {'bufferView': 2, 'componentType': 5125, 'count': len(flat), 'type': 'SCALAR'},
        ],
    }
    js = json.dumps(gltf, separators=(',', ':')).encode()
    js += b' ' * (((len(js) + 3) & ~3) - len(js))
    with open(dst, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(bin_)))
        f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
        f.write(struct.pack('<II', len(bin_), 0x004E4942)); f.write(bin_)
    print(f'{n} STL tris -> {len(pos)} verts, {len(idx)} tris -> {dst}')


if __name__ == '__main__':
    main(*sys.argv[1:3])
