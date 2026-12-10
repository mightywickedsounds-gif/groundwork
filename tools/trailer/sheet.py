# contact sheet: python3 sheet.py out.jpg a.jpg b.jpg ... (2 columns, 960 px wide each, name in the corner)
import sys
from PIL import Image, ImageDraw
out, files = sys.argv[1], sys.argv[2:]
W = 960; ims = [Image.open(f).convert('RGB') for f in files]
ims = [i.resize((W, int(i.height * W / i.width))) for i in ims]
H = max(i.height for i in ims); cols = 2; rows = (len(ims) + 1) // 2
S = Image.new('RGB', (W * cols, H * rows), 'black'); d = ImageDraw.Draw(S)
for k, (im, f) in enumerate(zip(ims, files)):
    x, y = (k % cols) * W, (k // cols) * H; S.paste(im, (x, y)); d.rectangle([x, y, x + 260, y + 26], fill='black'); d.text((x + 6, y + 6), f.split('/')[-1], fill='white')
S.save(out, quality=88)
