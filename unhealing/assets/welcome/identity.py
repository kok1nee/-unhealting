"""Bounded offline member-card renderer. JSON stdin, PNG stdout; no network."""
import base64,io,json,re,sys,warnings
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont,ImageOps
Image.MAX_IMAGE_PIXELS=1_000_000
warnings.simplefilter('error',Image.DecompressionBombWarning)
W,H=1000,625; PINK='#ff459a'; CYAN='#4de8f5'; WHITE='#f4f5ff'; MUTED='#a9a6c1'
ROOT=Path(__file__).resolve().parent
FONT=Path('/usr/share/fonts/truetype/dejavu')
def f(n,b=False,m=False):
    try:return ImageFont.truetype(str(FONT/(('DejaVuSansMono' if m else 'DejaVuSans')+('-Bold' if b else '')+'.ttf')),n)
    except OSError:return ImageFont.load_default()
def clean(x,limit=100):return re.sub(r'\s+',' ',''.join(c for c in str(x or '') if c.isprintable())).strip()[:limit]
def fit(d,s,w,n=42,minimum=16):
    for size in range(n,minimum-1,-1):
        font=f(size,True)
        if d.textlength(s,font=font)<=w:return s,font
    font=f(minimum,True)
    while s and d.textlength(s+'…',font=font)>w:s=s[:-1]
    return s+'…',font
def face(raw,name):
    try:
        if isinstance(raw,str) and len(raw)<=350000:
            b=base64.b64decode(raw,validate=True)
            if len(b)<=256000:
                im=Image.open(io.BytesIO(b))
                if im.format in ('PNG','JPEG','GIF','WEBP') and im.width*im.height<=1_000_000:return ImageOps.fit(im.convert('RGB'),(132,132),Image.Resampling.LANCZOS)
    except Exception:pass
    im=Image.new('RGB',(132,132),'#2c1a40');d=ImageDraw.Draw(im);d.text((66,66),name[:1].upper(),font=f(60,True),fill=WHITE,anchor='mm');return im
def render(data):
    name=clean(data.get('name')) or 'Member';handle=clean(data.get('handle')) or name;guild=clean(data.get('guild')) or 'Community';level=clean(data.get('level'),20) or '0';rank=clean(data.get('rank'),20) or 'Unranked';xp=clean(data.get('xp'),28) or '0';balance=clean(data.get('balance'),35);progress=max(0,min(100,int(data.get('progress',0))));current=clean(data.get('current'),40);target=clean(data.get('target'),40)
    im=Image.new('RGB',(W,H),'#0c0b19');d=ImageDraw.Draw(im)
    banner=Image.open(ROOT.parent/'panels'/'profile.png').convert('RGB');im.paste(banner,(0,0));d=ImageDraw.Draw(im)
    for y in range(330,H):
        p=(y-330)/(H-330);d.line((0,y,W,y),fill=(int(21-10*p),int(15-5*p),int(37-17*p)))
    d.line((20,330,980,330),fill=CYAN,width=2);d.line((20,333,355,333),fill=PINK,width=2)
    d.ellipse((43,359,194,510),outline='#5b356d',width=2);d.arc((43,359,194,510),205,355,fill=CYAN,width=4);d.arc((43,359,194,510),20,155,fill=PINK,width=4)
    a=face(data.get('avatar'),name);mask=Image.new('L',(132,132));ImageDraw.Draw(mask).ellipse((0,0,131,131),fill=255);im.paste(a,(53,369),mask);d=ImageDraw.Draw(im)
    shown,ft=fit(d,name,740,43);d.text((218,358),shown,font=ft,fill=WHITE)
    shown,ft=fit(d,'@'+handle+'  /  '+guild,740,19,12);d.text((220,410),shown,font=ft,fill=MUTED)
    stats=[('LEVEL',level),('SERVER RANK',rank),('TOTAL XP',xp)]
    if balance:stats.insert(0,('SHARDS',balance))
    left=218; gap=9; cw=(740-gap*(len(stats)-1))//len(stats)
    for j,(label,value) in enumerate(stats):
        x=left+j*(cw+gap);d.rounded_rectangle((x,452,x+cw,520),radius=8,fill='#19142a',outline='#4b305e',width=1);d.text((x+12,461),label,font=f(11,True,True),fill=MUTED);shown,ft=fit(d,value,cw-24,25,12);d.text((x+12,481),shown,font=ft,fill=WHITE)
    d.text((45,546),'NEXT LEVEL',font=f(13,True,True),fill=CYAN)
    label=('%s / %s XP  ·  %d%%'%(current,target,progress));shown,ft=fit(d,label,600,15,11);d.text((955,548),shown,font=ft,fill=WHITE,anchor='ra')
    d.rounded_rectangle((45,571,955,587),radius=8,fill='#292038');end=45+round(910*progress/100)
    if end>45:d.rounded_rectangle((45,571,end,587),radius=min(8,(end-45)//2),fill=PINK)
    d.text((45,601),'UNHEALING  /  AFTERHOURS',font=f(10,True,True),fill=MUTED);d.text((955,601),'SERVER ACTIVITY SNAPSHOT',font=f(10,True,True),fill=MUTED,anchor='ra')
    out=io.BytesIO();im.save(out,format='PNG',optimize=True);return out.getvalue()
if __name__=='__main__':sys.stdout.buffer.write(render(json.loads(sys.stdin.buffer.read(400000))))
