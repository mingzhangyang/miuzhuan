import json, os, sys, glob
src = sys.argv[1]; out = sys.argv[2]
NB = 64
buckets = [dict() for _ in range(NB)]
n=0; tot=0
for f in glob.glob(os.path.join(src,'*.json')):
    ch = os.path.basename(f)[:-5]
    if len(ch)!=1: continue
    d = json.load(open(f, encoding='utf-8'))
    meds = d.get('medians')
    if not meds: continue
    # to 0..255 grid: x/4, (900-y)/4 ; encode as chars offset 40 -> use two-char base? use list of ints
    s=[]
    for st in meds:
        pts=[]
        for x,y in st:
            pts.append(max(0,min(255,round(x/4))))
            pts.append(max(0,min(255,round((900-y)/4))))
        s.append(pts)
    buckets[ord(ch)%NB][ch]=s
    n+=1
os.makedirs(out, exist_ok=True)
for i,b in enumerate(buckets):
    t=json.dumps(b, ensure_ascii=False, separators=(',',':'))
    tot+=len(t.encode())
    open(os.path.join(out,f'd{i:02d}.json'),'w',encoding='utf-8').write(t)
print(n, tot)
