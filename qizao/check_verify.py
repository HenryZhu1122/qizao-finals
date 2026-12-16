"""Deterministic, simulated plate times for exercising independent schedule replay."""
from copy import deepcopy
from random import Random
from unittest.mock import patch

from . import team
from .engine import RESOURCES, load_resources, print_cost
from .verify import verify


def fake_measure(items, devices, support):
    options={}
    for n,row in items.items():
        for d in devices:
            count=row["qty"]
            loads=[1]*count if n%2 else [count]
            units={k:dict(seconds=(n*71+83+(21 if d.id=="large" else 0))*k,
                          grams=3.17*k) for k in loads}
            seconds=sum(units[k]["seconds"] for k in loads)
            options[n,d.id]=dict(seconds=seconds,slices=units,loads=loads,
                                 cost=print_cost(seconds,d.hourly,(units[k]["grams"] for k in loads)))
    return options,{"warnings":[],"fresh":0,"cached":0}


def check_budget_adoption():
    # Single-plate measurements for a jaw and a gauge, with the demo device profiles.
    choices={}
    for part,device,seconds,grams,cost in (
            (1,"small",3999,12.26,6.90),(1,"large",3451,12.33,11.09),
            (2,"small",756,2.60,1.36),(2,"large",589,2.60,1.99)):
        choices[part,device]=dict(loads=[1],seconds=seconds,cost=cost,
                                  slices={1:dict(seconds=seconds,grams=grams)})
    data=dict(items=[dict(qty=1,needed=True,done=False) for _ in range(2)],
              budget=8,minutes=120,work=30,pickup=10,wait_a=0,wait_b=0)
    with patch.object(team,"load_resources",return_value=(RESOURCES,"demo")), \
         patch.object(team,"measure_parts",return_value=(choices,{"warnings":[]})):
        original=team.schedule(data)
        assert original["best"]["finish"]==137 and original["best"]["cost"]==8.26
        idea=next(s for s in original["suggestions"] if "budget" in s["changes"])
        adopted=team.schedule({**data,**idea["changes"]})["best"]
        assert idea["changes"]=={"budget":9}
        assert idea["finish"]==adopted["finish"]==119 and idea["cost"]==adopted["cost"]==8.89


def main():
    check_budget_adoption()
    rng=Random(1512)
    counts=0
    for i in range(200):
        n=i%5+1
        rows=[dict(qty=rng.randint(1,3),done=rng.random()<.25,needed=j==0 or rng.random()<.5)
              for j in range(n)]
        payload=dict(items=rows,minutes=rng.randint(1,360),budget=rng.choice([0,1.27,60]),
                     work=rng.randint(0,120),pickup=rng.randrange(15),one_trip=bool(i%2),
                     off_a=i%7==1,off_b=i%7==2,wait_b=rng.randrange(130),
                     goal=("kit","full","cost","finish")[i%4],
                     records=[dict(device="large",predicted=5,actual=7)])
        if i%3==0:
            payload["tasks"]=[dict(name="布线",minutes=35),dict(name="装框",minutes=5,parts=[1]),
                              dict(name="联调",minutes=21,parts=[n],after=[1,2])]
        result=team.schedule(payload)
        for suggestion in result["suggestions"]:
            applied=team.schedule({**payload,**suggestion["changes"]})["best"]
            assert all(applied[field]==suggestion[field] for field in ("cost","finish","full") if field in suggestion)
        counts+=result["audit"]["candidates"]
    print("200 scheduling cases passed,",counts,"candidates")
    devices=load_resources()[0]
    parts=[dict(qty=2,done=False,needed=True) for i in range(3)]
    data=dict(items=parts,minutes=250,budget=60,work=60,pickup=10,
              tasks=[dict(name="插接",minutes=5,parts=[1]),dict(name="联调",minutes=25,after=[1])])
    plan=team.schedule(data)
    choices,_=fake_measure(dict(enumerate(parts,1)),devices,False)
    corrupt=[
        lambda r:r["batches"].pop(),
        lambda r:r["batches"].append(r["batches"][0]),
        lambda r:r["batches"][0].update(start=0),
        lambda r:r["batches"][0].update(device="missing"),
        lambda r:r["batches"][0].update(loads=[22]),
        lambda r:r["steps"][1].update(start=0),
        lambda r:r["steps"][1].update(after=[]),
        lambda r:r.update(full=0),
        lambda r:r.update(kit_min=-1),
        lambda r:r.update(full_min=-1),
        lambda r:r.update(finish=1),
        lambda r:r.update(cost=0),
        lambda r:r.update(affordable=False),
        lambda r:r.update(on_time=False)]
    for change in corrupt:
        bad=deepcopy(plan)
        change(bad["best"])
        try:
            verify(data,devices,choices,bad)
        except RuntimeError:
            continue
        raise AssertionError("Corrupt plan accepted")
    print(len(corrupt),"corrupted schedules rejected")


if __name__=="__main__":
    with patch.object(team,"measure_parts",fake_measure):
        main()
