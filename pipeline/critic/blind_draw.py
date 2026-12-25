# Seeded blind draw, round three. Pool: every picture of the build 051afcc tour except strips, sheets, settings and pause panels. Then the same 8 plates.
import random,glob,json,os
from PIL import Image
SEED=20261225; S=os.environ['WORK'].rstrip('/')+'/'  # holds r4/ (a built checkout with renders/r4 from story_sheet --tour), blind3/ and key3/
pool=sorted(os.path.basename(p)[:-4] for p in glob.glob(S+'r4/renders/r4/*.png') if '_strip' not in p and 'settings' not in p and 'pause' not in p)
plates=['03_canyon_downstroke','04_storm_beacon','09_pandora_sky_arches','10_vertical_viking_village','12_dragon_academy','13_aerial_combat','23_hud_flight','26_first_flight_dusk']
r=random.Random(SEED); picked=r.sample(pool,12)
items=[('ours',p) for p in picked]+[('plate',p) for p in plates]; r.shuffle(items); key={}
for letter,(kind,name) in zip('ABCDEFGHIJKLMNOPQRST',items):
    src=S+f'r4/renders/r4/{name}.png' if kind=='ours' else next(p for p in glob.glob(S+f'r4/art_bible/{name}.*') if p[-3:] in('png','jpg','ebp'))
    im=Image.open(src).convert('RGB'); w,h=im.size; k=max(1200/w,675/h); im=im.resize((round(w*k),round(h*k)),Image.LANCZOS); x,y=(im.width-1200)//2,(im.height-675)//2
    im.crop((x,y,x+1200,y+675)).save(S+f'blind3/{letter}.jpg',quality=92); key[letter]=('PLATE ' if kind=='plate' else '')+name
json.dump({'seed':SEED,'pool':len(pool),'key':key},open(S+'key3/key.json','w'),indent=1); print(len(pool),picked)
