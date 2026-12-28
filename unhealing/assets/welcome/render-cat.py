"""Render the packaged cat welcome meme, with per-member identity. No network."""
import base64
import io
import json
import re
import sys
import warnings
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent
FONTDIR = Path('/usr/share/fonts/truetype/dejavu')
W, SCENE, FOOT = 1024, 576, 112
RULES = 'Follow the Discord ToS rules'
Image.MAX_IMAGE_PIXELS = 2_500_000
warnings.simplefilter('error', Image.DecompressionBombWarning)

def font(size, bold=True):
    try:
        return ImageFont.truetype(str(FONTDIR / ('DejaVuSans-Bold.ttf' if bold else 'DejaVuSans.ttf')), size)
    except OSError:
        return ImageFont.load_default()

def clean(value, limit=100):
    return re.sub(r'\s+', ' ', ''.join(c for c in str(value or '') if c.isprintable())).strip()[:limit]

def fit(draw, value, width, max_size=40, min_size=17):
    for size in range(max_size, min_size-1, -1):
        f = font(size)
        if draw.textlength(value, font=f) <= width:
            return value, f
    f = font(min_size)
    while value and draw.textlength(value+'…', font=f) > width:
        value = value[:-1]
    return (value+'…' if value else 'Member'), f

def get_face(raw, name, size):
    if isinstance(raw, str) and len(raw) <= 350000:
        try:
            data = base64.b64decode(raw, validate=True)
            if len(data) <= 256000:
                with Image.open(io.BytesIO(data)) as im:
                    if im.format in ('PNG', 'JPEG', 'GIF', 'WEBP') and im.width*im.height <= 2500000:
                        return ImageOps.fit(im.convert('RGB'), (size,size), Image.Resampling.LANCZOS)
        except Exception:
            pass
    face = Image.new('RGB', (size,size), '#25252e')
    ImageDraw.Draw(face).text((size/2,size/2), name[0].upper() or 'U', font=font(size//2), fill='white', anchor='mm')
    return face

def render(data):
    name = clean(data.get('displayName')) or 'New member'
    canvas = Image.new('RGB', (W,SCENE+FOOT), '#111113')
    with Image.open(ROOT/'cat-meme.jpg') as source:
        canvas.paste(ImageOps.fit(source.convert('RGB'),(W,SCENE),Image.Resampling.LANCZOS),(0,0))
    d = ImageDraw.Draw(canvas)
    # The original red arrow remains visible. The new member's name is on its shaft.
    label, f = fit(d, name, 190, 36, 15)
    d.text((103,190),label,font=f,fill='white',stroke_width=2,stroke_fill='#151515',anchor='mm')
    # A round Discord avatar on the kitten's forehead, well above its eyes.
    cx, cy, r = 659, 133, 60
    d.ellipse((cx-r-5,cy-r-5,cx+r+5,cy+r+5),fill='#161616',outline='white',width=3)
    size = r*2
    mask = Image.new('L',(size,size)); ImageDraw.Draw(mask).ellipse((0,0,size-1,size-1),fill=255)
    canvas.paste(get_face(data.get('avatar'),name,size),(cx-r,cy-r),mask)
    d = ImageDraw.Draw(canvas)
    d.line((0,SCENE,W,SCENE),fill='#d92c30',width=3)
    d.text((W//2, SCENE+FOOT//2),RULES,font=font(34),fill='white',anchor='mm')
    out=io.BytesIO(); canvas.save(out,format='PNG',optimize=True)
    result=out.getvalue()
    if len(result)>6000000: raise ValueError('Welcome image too large')
    return result

if __name__=='__main__':
    data=json.loads(sys.stdin.buffer.read(400000))
    sys.stdout.buffer.write(render(data))
