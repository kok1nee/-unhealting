"""Offline renderer smoke and identity placement checks."""
import base64, io, json, subprocess, sys
from pathlib import Path
from PIL import Image, ImageChops
ROOT=Path(__file__).resolve().parent

def test_image(name, color):
    b=io.BytesIO(); Image.new('RGB',(128,128),color).save(b,'PNG')
    data={'displayName':name,'avatar':base64.b64encode(b.getvalue()).decode('ascii')}
    output=subprocess.check_output([sys.executable,'-I',str(ROOT/'render-cat.py')],input=json.dumps(data).encode(),timeout=10)
    assert output.startswith(b'\x89PNG\r\n\x1a\n') and len(output)<6000000
    im=Image.open(io.BytesIO(output)).convert('RGB')
    assert im.size==(1024,688)
    assert im.getpixel((659,133))==color, 'Avatar not centered on forehead'
    return im

a=test_image('Jordy chan',(30,70,180)); b=test_image('A different new member',(200,60,30))
assert ImageChops.difference(a.crop((0,145,230,235)),b.crop((0,145,230,235))).getbbox(), 'Name must change on arrow'
assert ImageChops.difference(a.crop((0,576,1024,688)),b.crop((0,576,1024,688))).getbbox() is None, 'Rules line must remain constant'
fallback=subprocess.check_output([sys.executable,'-I',str(ROOT/'render-cat.py')],input=b'{"displayName":"New member","avatar":"invalid"}',timeout=10)
assert fallback.startswith(b'\x89PNG\r\n\x1a\n')
print('Cat welcome renderer: dynamic name/avatar, rules footer, and missing-avatar fallback passed.')
