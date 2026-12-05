import sys
from PIL import Image
im=Image.open(sys.argv[1]).convert('RGB')
width=int(sys.argv[2])
points=[]
for y in range(0,im.height,3):
    for x in range(0,im.width,3):
        r,g,b=im.getpixel((x,y))
        if r<24 and g>230 and 85<b<145:points.append((x,y))
if not points:raise RuntimeError('Simulator target marker missing')
# Require the contrasting frame around the marker to exclude unrelated UI.
step=im.width/width
for x,y in points:
    if x+round(8*step)>=im.width or y+round(8*step)>=im.height:continue
    def rim(dx,dy):
        a,b,c=im.getpixel((max(0,x+round(dx*step)),max(0,y+round(dy*step))))
        return a>200 and b<70 and c>180
    if all(rim(dx,dy) for dx,dy in [(6,0),(-6,0),(0,6),(0,-6)]):
        print(round(x/step),round(y/step));break
else:raise RuntimeError('No corroborated marker')
