import struct
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent.parent / 'captures/wip'
files = sorted(root.glob('*lotf-apres-*.png'))
mismatch = []
for f in files:
    with open(f, 'rb') as fh:
        head = fh.read(24)
    if head[:8] != b'\x89PNG\r\n\x1a\n':
        mismatch.append(f'{f.name}: not PNG')
        continue
    w, h = struct.unpack('>II', head[16:24])
    dim_token = None
    for p in f.name.split('-'):
        if 'x' in p and p.split('x')[0].isdigit() and p.split('x')[-1].replace('.png', '').isdigit():
            dim_token = p.replace('.png', '')
    if dim_token != f'{w}x{h}':
        mismatch.append(f'{f.name}: name={dim_token} actual={w}x{h}')

print(f'captures lotf-apres: total={len(files)} mismatch={len(mismatch)}')
for m in mismatch[:20]:
    print('MISMATCH', m)
if len(sys.argv) > 1 and sys.argv[1] == '--list':
    for f in files:
        with open(f, 'rb') as fh:
            head = fh.read(24)
        w, h = struct.unpack('>II', head[16:24])
        print(f'{f.name}\t{w}x{h}')
