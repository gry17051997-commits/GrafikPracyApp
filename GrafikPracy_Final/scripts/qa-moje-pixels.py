"""Synthetic UI screenshot analyzer; local pixel math only, no remote image service."""
import argparse, hashlib, json, math
from PIL import Image, ImageChops
from pathlib import Path
ASSET_SHA="94b99d8d090d8ef39a075faad8eca373acf96059f5f05943e16b4f18e40a21dd"

def image(path): return Image.open(path).convert("RGB")
def asset(path):
    assert hashlib.sha256(Path(path).read_bytes()).hexdigest()==ASSET_SHA
    src=Image.open(path); assert src.size==(1774,887) and src.mode=="RGBA"
    return src
def color_diff(a,b): return sum(abs(float(x)-y) for x,y in zip(a,b))/3
def blend(p,b,opacity=1):
    a=p[3]/255*opacity
    return tuple(round(p[i]*a+b[i]*(1-a)) for i in range(3))
def crop_mean(im, xy):
    x,y=xy
    return im.getpixel((max(0,min(im.width-1,x)),max(0,min(im.height-1,y))))
def icon(im,src,b):
    x1,y1,x2,y2=b; assert 0<=x1<x2<=im.width and 0<=y1<y2<=im.height
    best=None
    for width in range(30,min(40,x2-x1)+1):
        height=round(width/2); ref=src.resize((width,height),Image.Resampling.LANCZOS)
        samples=[(x,y,p) for y in range(height) for x in range(width) if (p:=ref.getpixel((x,y)))[3]>=170]
        assert len(samples)>40
        for ox in range(max(x1,(x1+x2-width)//2-4),min(x2-width,(x1+x2-width)//2+4)+1):
            for oy in range(y1,min(y2-height,y1+34)+1):
                bg=crop_mean(im,(x1+2,oy+height//2))
                err=sum(color_diff(im.getpixel((ox+x,oy+y)),blend(p,bg)) for x,y,p in samples)/len(samples)
                baseline=sum(color_diff(bg,blend(p,bg)) for _,_,p in samples)/len(samples)
                ratio=err/max(1,baseline)
                if best is None or ratio<best["ratio"]:best={"error":round(err,2),"baseline":round(baseline,2),"ratio":round(ratio,3),"bounds":[ox,oy,ox+width,oy+height],"high_alpha_samples":len(samples)}
    assert best and best["error"]<42 and best["ratio"]<.56 and best["baseline"]>26,("actual truck icon template mismatch",best,b)
    return best

def luminance(rgb):
    vals=[v/255 for v in rgb]
    vals=[v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4 for v in vals]
    return sum(a*b for a,b in zip(vals,(.2126,.7152,.0722)))
def contrast(im,b):
    from collections import Counter
    crop=im.crop(tuple(b)); colors=Counter(crop.getdata())
    bg=max(colors,key=colors.get)
    bright=[p for p,n in colors.items() if n>=2 and luminance(p)>.6]
    assert bright,("no visible text",b)
    fg=max(bright,key=luminance)
    ratio=(luminance(fg)+.05)/(luminance(bg)+.05)
    assert ratio>=4.5,("contrast",ratio,bg,fg)
    return {"ratio":round(ratio,2),"sample_background":bg,"sample_foreground":fg}

def backdrop(im,src):
    # The opaque base and industrial panel are exact colors; watermark alpha
    # must leave identifiable local photo samples on uncovered surface.
    w,h=im.size; base=(9,15,23); panel=blend((16,26,39,255),base,.72); amber=blend((214,154,55,255),base,.55)
    dark=0; accent=0
    for y in range(0,h,1):
        for x in range(0,w,3):
            p=im.getpixel((x,y))
            if min(color_diff(p,base),color_diff(p,panel))<=1:dark+=1
            if color_diff(p,amber)<=3:accent+=1
    assert dark>=200,("backdrop opaque base not exposed",dark)
    assert accent>=15,("amber accent not visibly rendered",accent,amber)
    best={"hits":0}
    # Screenshot may include status/navigation bars outside the React root.
    for top,bottom in [(0,h),(24,h),(24,h-24),(0,h-24),(24,h-48),(0,h-48)]:
        rootH=bottom-top; rw=round(w*.92); rh=round(rw/2); ref=src.resize((rw,rh),Image.Resampling.LANCZOS)
        cy=top+rootH*.68
        for ox in range((w-rw)//2-2,(w-rw)//2+3):
            for oy in range(round(cy-rh/2)-5,round(cy-rh/2)+6):
                hits=0; colors=set(); quadrants=set()
                for y in range(0,rh,2):
                    for x in range(0,rw,2):
                        p=ref.getpixel((x,y))
                        if p[3]<170 or not(0<=ox+x<w and 0<=oy+y<h):continue
                        actual=im.getpixel((ox+x,oy+y))
                        for bg in (base,panel):
                            expected=blend(p,bg,.12); delta=color_diff(expected,bg)
                            if delta>=7 and color_diff(actual,expected)<=2.5 and color_diff(actual,bg)>=delta*.65:
                                hits+=1;colors.add(expected);quadrants.add((x//max(1,rw//4),y//max(1,rh//4)));break
                if hits>best["hits"]:best={"hits":hits,"colors":len(colors),"sectors":len(quadrants),"bounds":[ox,oy,ox+rw,oy+rh]}
    assert best["hits"]>=18 and best["colors"]>=5 and best["sectors"]>=2,("no actual recognizable watermark pixels on exposed background",best)
    return {"dark_samples":dark,"amber_samples":accent,"watermark":best}

def restore(before,after):
    a,b=image(before),image(after);assert a.size==b.size
    w,h=a.size; pix=[(x,y) for y in range(75,h-86,3) for x in (2,3,4,w-3,w-4,w-5)]
    exact=sum(a.getpixel(p)==b.getpixel(p) for p in pix)/len(pix)
    assert exact>=.95,("legacy background not restored",exact)
    return {"equal_edge_pixels_fraction":round(exact,4),"n":len(pix)}

def main():
    p=argparse.ArgumentParser();p.add_argument("asset");p.add_argument("screen");p.add_argument("--icon");p.add_argument("--title");p.add_argument("--backdrop",action="store_true");p.add_argument("--restore")
    a=p.parse_args();src=asset(a.asset);im=image(a.screen);out={}
    if a.icon:out["icon"]=icon(im,src,json.loads(a.icon))
    if a.title:out["contrast"]=contrast(im,json.loads(a.title))
    if a.backdrop:out["backdrop"]=backdrop(im,src)
    if a.restore:out["restore"]=restore(a.restore,a.screen)
    print("MOJE PIXEL PROOF "+json.dumps(out),flush=True)
if __name__=="__main__":main()
