"""Render a bounded, personalized welcome GIF. Input JSON over stdin; image bytes only on stdout.
No network access. Paths are fixed relative to this file. Runtime: system Python 3 + Pillow.
"""
import base64, io, json, math, re, sys, warnings
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageOps, ImageSequence

W,H = 760,620
SCENE=392
CYAN='#5ceaff'; PINK='#ff458e'; WHITE='#f2f6ff'; MUTED='#a3adcc'; INK='#100e21'
ROOT=Path(__file__).resolve().parent
Image.MAX_IMAGE_PIXELS=2_500_000
warnings.simplefilter('error',Image.DecompressionBombWarning)
FONTDIR=Path('/usr/share/fonts/truetype/dejavu')

def font(size,bold=False,mono=False):
    name=('DejaVuSansMono' if mono else 'DejaVuSans')+('-Bold' if bold else '')+'.ttf'
    try: return ImageFont.truetype(str(FONTDIR/name),size)
    except OSError: return ImageFont.load_default()

def clean(value, limit=200):
    return re.sub(r'\s+', ' ', ''.join(c for c in str(value or '') if c.isprintable())).strip()[:limit]

def fit(draw,text,width,initial=32,minimum=18,bold=True,mono=False):
    for n in range(initial,minimum-1,-1):
        f=font(n,bold,mono)
        if draw.textlength(text,font=f)<=width: return text,f
    f=font(minimum,bold,mono)
    while text and draw.textlength(text+'…',font=f)>width: text=text[:-1]
    return (text+'…' if text else ''),f

def lines(draw,text,f,width,limit=3):
    out=[]; line=''; remaining=text
    for word in text.split():
        cand=(line+' '+word).strip()
        if draw.textlength(cand,font=f)<=width: line=cand; continue
        if line: out.append(line); line=''
        while draw.textlength(word,font=f)>width:
            k=len(word)
            while k>1 and draw.textlength(word[:k],font=f)>width:k-=1
            out.append(word[:k]);word=word[k:]
        line=word
    if line:out.append(line)
    if len(out)>limit:
        out=out[:limit];end=out[-1]
        while end and draw.textlength(end+'…',font=f)>width:end=end[:-1]
        out[-1]=end+'…'
    return out

def decode(value,max_bytes):
    if not isinstance(value,str) or len(value)>max_bytes*4//3+8: return None
    try:
        data=base64.b64decode(value,validate=True)
        if len(data)>max_bytes:return None
        im=Image.open(io.BytesIO(data))
        if im.format not in ('GIF','PNG','JPEG','WEBP') or im.width*im.height>2_500_000:return None
        return im
    except Exception:return None

def avatar(value,name):
    im=decode(value,256_000)
    try:
        if im is not None:return ImageOps.fit(im.convert('RGB'),(108,108),Image.Resampling.LANCZOS)
    except Exception:pass
    im=Image.new('RGB',(108,108),'#262044');d=ImageDraw.Draw(im);f=font(50,True)
    d.text((54,52),name[:1].upper() or 'U',font=f,fill=WHITE,anchor='mm')
    return im

def scene_frames(value):
    custom=decode(value,3_000_000)
    if custom is not None:
        try:
            frames=[];dur=[];elapsed=0
            for idx,f in enumerate(ImageSequence.Iterator(custom)):
                if idx>=16 or elapsed>=3500:break
                dt=min(400,max(70,int(f.info.get('duration',110) or 110)))
                frames.append(ImageOps.fit(f.convert('RGB'),(W-4,SCENE-4),Image.Resampling.LANCZOS));dur.append(dt);elapsed+=dt
            if frames:return frames,dur
        except Exception:pass
    # The packaged animation is sampled across the whole loop, keeping its original
    # playback duration instead of slowing down or cutting off the final frames.
    frames=[];dur=[]
    with Image.open(ROOT/'night-drive.gif') as im:
        step=max(1,math.ceil(im.n_frames/16))
        for idx,f in enumerate(ImageSequence.Iterator(im)):
            dt=min(400,max(20,int(f.info.get('duration',110) or 110)))
            if idx%step==0:
                frames.append(ImageOps.fit(f.convert('RGB'),(W-4,SCENE-4),Image.Resampling.LANCZOS));dur.append(dt)
            else:
                dur[-1]+=dt
    return frames,dur

def render(data):
    name=clean(data.get('displayName'),100) or 'New member'
    user=clean(data.get('username'),100) or name
    server=clean(data.get('server'),100) or 'Community'
    title=clean(data.get('title'),250) or 'Welcome aboard'
    message=clean(data.get('message'),1200) or 'Enjoy your stay.'
    count=max(0,min(999_999_999,int(data.get('count',0))))
    face=avatar(data.get('avatar'),name)
    mask=Image.new('L',(108,108),0);ImageDraw.Draw(mask).ellipse((0,0,107,107),fill=255)
    frames,durations=scene_frames(data.get('background'))
    result=[]
    # Identity card stays steady while the background and accent lights move.
    for i,scene in enumerate(frames):
        im=Image.new('RGB',(W,H),INK);im.paste(scene,(2,2));d=ImageDraw.Draw(im)
        # Cinematic pixel-art HUD, restrained so the original artwork remains visible.
        d.rectangle((0,0,W-1,1),fill=PINK);d.line((0,2,0,SCENE),fill=PINK,width=2);d.line((W-1,2,W-1,SCENE),fill=CYAN,width=2)
        top=(16,14,252,43);d.rounded_rectangle(top,5,fill='#170c25',outline='#e6428a',width=1)
        d.text((27,28),'UNHEALING  //  NIGHT DRIVE',font=font(12,True,True),fill=WHITE,anchor='lm')
        d.rounded_rectangle((W-132,14,W-16,43),5,fill='#100d22',outline='#3cbecb',width=1)
        d.ellipse((W-121,25,W-114,32),fill=CYAN if i%3!=0 else '#2c697f');d.text((W-104,28),'WELCOME',font=font(13,True,True),fill=WHITE,anchor='lm')
        # Lower panel, isolated from animation so text is always legible.
        for y in range(SCENE,H):
            t=(y-SCENE)/(H-SCENE);d.line((1,y,W-2,y),fill=(int(20-8*t),int(17-7*t),int(37-11*t)))
        d.line((2,SCENE,W-3,SCENE),fill=CYAN,width=2);d.line((2,SCENE+3,205,SCENE+3),fill=PINK,width=2)
        d.line((2,SCENE+5,2,H-3),fill='#c63577',width=2);d.line((W-3,SCENE+5,W-3,H-3),fill='#369eac',width=2)
        d.line((4,H-3,W-4,H-3),fill='#733c89',width=2)
        # Subtle angled corner details and rotating neon segments around the avatar.
        d.polygon([(14,SCENE+16),(25,SCENE+16),(14,SCENE+27)],fill=PINK)
        d.polygon([(W-14,H-14),(W-26,H-14),(W-14,H-26)],fill=CYAN)
        cx,cy=91,SCENE+85
        d.ellipse((cx-65,cy-65,cx+65,cy+65),outline='#393052',width=2)
        angle=int(360*i/max(1,len(frames)))
        d.arc((cx-65,cy-65,cx+65,cy+65),angle,angle+115,fill=CYAN,width=4)
        d.arc((cx-65,cy-65,cx+65,cy+65),angle+170,angle+280,fill=PINK,width=4)
        d.ellipse((cx-57,cy-57,cx+57,cy+57),fill='#29213c',outline='#9691cf',width=2)
        im.paste(face,(cx-54,cy-54),mask);d=ImageDraw.Draw(im)
        left=171; width=W-left-22
        label,f=fit(d,title.upper(),width,27,17,True)
        d.text((left,SCENE+20),label,font=f,fill=PINK)
        name2,f=fit(d,name,width,33,18,True);d.text((left,SCENE+54),name2,font=f,fill=WHITE)
        handle,f=fit(d,'@'+user,width,17,12,False,True);d.text((left,SCENE+94),handle,font=f,fill=CYAN)
        msgfont=font(16)
        for j,ln in enumerate(lines(d,message,msgfont,width-12,3)):
            d.text((left+10,SCENE+121+j*21),ln,font=msgfont,fill=WHITE)
        d.rounded_rectangle((left,SCENE+123,left+3,SCENE+177),radius=1,fill=PINK)
        d.line((20,H-40,W-20,H-40),fill='#403451',width=1)
        label,f=fit(d,server.upper(),W-265,13,10,True,True);d.text((22,H-23),label,font=f,fill=MUTED,anchor='lm')
        count_text=f'{count:,} MEMBERS';f=font(13,True,True);bw=int(d.textlength(count_text,font=f))+28
        d.rounded_rectangle((W-22-bw,H-35,W-22,H-10),12,fill='#1b263a',outline='#428ca4',width=1)
        d.text((W-22-bw/2,H-22),count_text,font=f,fill=CYAN,anchor='mm')
        result.append(im.quantize(colors=128,method=Image.Quantize.MEDIANCUT,dither=Image.Dither.NONE))
    output=io.BytesIO();result[0].save(output,format='GIF',save_all=True,append_images=result[1:],duration=durations,loop=0,optimize=True,disposal=2)
    out=output.getvalue()
    if len(out)>6_000_000:raise ValueError('Welcome GIF is too large')
    return out

if __name__=='__main__':
    raw=sys.stdin.buffer.read(4_500_000)
    data=json.loads(raw)
    sys.stdout.buffer.write(render(data))
