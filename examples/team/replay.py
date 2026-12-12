"""Run with qizao-finals and QIZAO_SLICER set to PrusaSlicer console 2.9.4.
Usage: python replay.py [qizao-finals directory]. No API or school account required.
Each row is a scenario, NOT an independent observation of a real team.
"""
import sys, os, base64, csv, math, itertools, statistics
from pathlib import Path
root=Path(__file__).resolve().parent
repo=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else root.parent.parent
sys.path.insert(0,str(repo))
os.environ.pop('QIZAO_RESOURCES',None)
from qizao.engine import demo_stl, load_resources
from qizao.team import schedule, measure_parts
data=[demo_stl()]+[(repo/'qizao/web'/p).read_bytes() for p in ('frame-opening-9mm.stl','spacer.stl')]
items=[dict(qty=2,needed=i>0,done=False,stl=base64.b64encode(b).decode()) for i,b in enumerate(data)]
params=dict(items=items,work=60,minutes=240,budget=60,pickup=10)
devices=sorted(load_resources()[0],key=lambda r:r.id!='small')
choices,stats=measure_parts(dict(enumerate(items,1)),devices)
assert len(choices)==6 and not stats['warnings'] and all(c['loads']==[2] for c in choices.values())
print('fresh/cached',stats)
for k,c in choices.items():print(k,c['seconds'],c['cost'],c['sha256'][:10])
def greedy(a,b,work):
    # Urgent types first (frame, spacer), then bracket. Assign each to
    # whichever device finishes it earliest, ties by item cost then A.
    clocks=[(d.setup+w)*60 for d,w in zip(devices,[a,b])]
    ends=[]; cost=0; route=[]
    for i in [2,3,1]:
        t,price,j=min((clocks[j]+choices[i,d.id]['seconds'],choices[i,d.id]['cost'],j) for j,d in enumerate(devices))
        clocks[j]=t+300
        ends.append(math.ceil(t/60)+10);cost+=price;route.append(str(i)+'AB'[j])
    assert cost<=60
    kit=max(ends[:2])
    return dict(kit=kit,full=max(ends),finish=max(max(ends),kit+work),cost=round(cost,2),path=' '.join(route))
def record(r):
    return {**{k:r[k] for k in ('kit','full','finish','cost')},'path':' '.join(str(x['part'])+('A' if x['device']=='small' else 'B') for x in r['batches'])}
def run(a,b,w):
    p=dict(params,wait_a=a,wait_b=b,work=w)
    result=schedule(p)
    assert result['checked']==24 and result['best']['affordable']
    variants={k:record(result[k]) for k in ('best','baseline','fastest')}
    variants['kit']=record(schedule(dict(p,goal='kit'))['best'])
    variants['greedy']=greedy(a,b,w)
    variants['urgent_order']=record(schedule(dict(p,items=[items[i] for i in [1,2,0]]))['baseline'])
    variants['urgent_order']['path']=' '.join('0231'[int(x[0])]+x[1] for x in variants['urgent_order']['path'].split())
    assert all(v['finish']>=variants['best']['finish'] for v in variants.values())
    return dict(A=a,B=b,work=w,**{n+'_'+k:v for n,x in variants.items() for k,v in x.items()})
for b in [None,20,90,120]:
    r=schedule(dict(params,wait_b=b,off_b=b is None))
    print('B',b,record(r['best']),record(r['baseline']))
rows=[run(a,b,w) for a,b,w in itertools.product(range(0,121,30),range(0,121,30),range(0,91,30))]
with (root/'grid.csv').open('w',encoding='utf-8-sig',newline='') as f:
    writer=csv.DictWriter(f,fieldnames=rows[0].keys());writer.writeheader();writer.writerows(rows)
for label in ('baseline','fastest','kit','greedy','urgent_order'):
    k=label+'_finish'
    diff=[x[k]-x['best_finish'] for x in rows]
    print(label,'wins/median/max/late->ok',sum(i>0 for i in diff),statistics.median(diff),max(diff),sum(x[k]>240>=x['best_finish'] for x in rows))
    print('wins by work',[sum(x[k]>x['best_finish'] for x in rows if x['work']==w) for w in range(0,91,30)])
print('example',max((x for x in rows if x['work']==60 and x['greedy_finish']>240>=x['best_finish']),key=lambda x:x['greedy_finish']-x['best_finish'],default='none'))
