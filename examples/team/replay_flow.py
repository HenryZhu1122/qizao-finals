"""Run python examples/team/replay_flow.py using PrusaSlicer and default resources."""
from pathlib import Path
import base64,itertools,sys
sys.path.insert(0,str(Path(__file__).resolve().parents[2]))
from qizao.engine import demo_stl
from qizao.team import schedule,steps,factors
web=Path(__file__).resolve().parents[2]/'qizao/web'
data=[demo_stl(),(web/'frame-opening-9mm.stl').read_bytes(),(web/'spacer.stl').read_bytes()]
items=[dict(qty=2,needed=i>0,done=False,stl=base64.b64encode(d).decode()) for i,d in enumerate(data)]
t=[dict(name='装框',parts=[2],after=[],minutes=20),dict(name='布线',parts=[],after=[],minutes=35),
   dict(name='联调',parts=[3],after=[1,2],minutes=25)]
def run():
    for bad in [[dict(t[0],after=[1])],[dict(t[0],parts=[4])],[dict(t[0],minutes=-3)]]:
        try:steps(bad,3)
        except ValueError:continue
        raise AssertionError('invalid step accepted')
    records=[dict(predicted=10,actual=14,device="small")]
    assert factors(records)=={'small':1.1333}
    for v in (0,30):
        try:factors([dict(records[0],actual=v)])
        except ValueError:continue
        raise AssertionError('invalid record accepted')
    total=improved=0
    for a,b,goal,cal,done in itertools.product([0,35,120],[None,20,120],['finish','kit','cost'],[[],records],[False,True]):
        inputs=dict(items=[dict(r,done=done and i==1) for i,r in enumerate(items)],tasks=t,records=cal,goal=goal,
                    work=60,minutes=240,pickup=10,budget=60,wait_a=a,wait_b=b,off_b=b is None)
        pair=[schedule(dict(inputs,one_trip=once)) for once in [False,True]]
        for once,plan in enumerate(pair):
            r=plan["best"]
            arr={x['part']:r['full'] if once else x['end']+10 for x in r['batches']}
            frame,wire,test=r["steps"]
            assert wire['start']==0 and frame['start']==arr.get(2,0)
            assert test['start']==max(frame['end'],35,arr[3])
            assert r['finish']==max(r['full'],test['end'])
            alt=plan['suggestions'][0]
            assert (alt['finish'],alt['cost'])==(pair[1-once]['best']['finish'],pair[1-once]['best']['cost'])
            total+=1
        improved+=pair[0]['best']['finish']<pair[1]['best']['finish']
    print('flow plans checked:',total,'pairs with earlier multi-pickup:',improved)
if __name__=='__main__':run()
