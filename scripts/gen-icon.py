from PIL import Image, ImageDraw
import math, os
S=512
img=Image.new('RGBA',(S,S),(0,0,0,0))
d=ImageDraw.Draw(img)
# rounded square background with ink-green gradient
bg=Image.new('RGBA',(S,S),(0,0,0,0)); px=bg.load()
for y in range(S):
    for x in range(S):
        t=(x+y)/(2*S)
        r=int(7+8*t); g=int(16+22*t); b=int(14+20*t)
        px[x,y]=(r,g,b,255)
mask=Image.new('L',(S,S),0); md=ImageDraw.Draw(mask); md.rounded_rectangle([20,20,S-20,S-20],radius=112,fill=255)
img.paste(bg,(0,0),mask)
d=ImageDraw.Draw(img)
# hexagon
cx=cy=S/2; rad=168
pts=[(cx+rad*math.cos(math.radians(a)), cy+rad*math.sin(math.radians(a))) for a in range(-90,271,60)]
# jade outline in two passes
for w,col in [(22,(53,194,161,255)),(12,(124,248,230,235))]:
    d.line(pts+[pts[0]],fill=col,width=w,joint='curve')
# A monogram
def line(p,q,w,col,cap=True):
    d.line([p,q],fill=col,width=w)
    if cap:
        for pt in (p,q):
            d.ellipse([pt[0]-w/2,pt[1]-w/2,pt[0]+w/2,pt[1]+w/2],fill=col)
line((166,340),(250,168),42,(235,246,255,255)); line((250,168),(334,340),42,(235,246,255,255)); line((198,282),(302,282),34,(240,168,90,255))
# nodes
for (x,y,r,c) in [(256,104,16,(124,248,230,255)),(396,332,13,(240,168,90,255)),(116,332,13,(53,194,161,255))]:
    d.ellipse([x-r,y-r,x+r,y+r],fill=c)
os.makedirs('build',exist_ok=True)
img.resize((256,256),Image.LANCZOS).save('build/icon.png')
img.save('build/icon.ico',format='ICO',sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
print('icons written', os.path.getsize('build/icon.ico'))
