"""Independent replay of a small, finite scheduling model.

Inputs shared with the planner: validated requests, device profiles and plate
measurements. Never call its route generator, objective, or task scheduler.
"""
from decimal import Decimal, ROUND_HALF_EVEN
from fractions import Fraction
from itertools import product, permutations
from math import ceil
from statistics import median

from .engine import MATERIAL_PRICE


def require(ok, reason):
    if not ok:
        raise RuntimeError("排程复核失败，已停止推荐：" + reason)


def verify(body, resources, choices, result):
    rows = {n: row for n, row in enumerate(body["items"], 1) if not row["done"]}
    live = {d.id: d for d in resources if not body.get("off_"+("a" if d.id=="small" else "b"))}
    goal = body.get("goal", "finish")
    pickup, work, due, limit = (body[k] for k in ("pickup", "work", "minutes", "budget"))
    once = body.get("one_trip", False)
    tasks = body.get("tasks", [])
    waits, rate, specs = {}, {}, {}
    for d in resources:
        name = d.id
        if name in live:
            w = body.get("wait_"+("a" if name=="small" else "b"))
            waits[name] = list(d.queue) if w is None else [w,w]
        samples = [Fraction(s["actual"],s["predicted"]) for s in body.get("records",[]) if s["device"]==name]
        if samples:
            rate[name] = round(1+(median(samples)-1)*len(samples)/(len(samples)+2),4)
    require(result["factors"]=={k:float(v) for k,v in rate.items()},"校准系数不符")
    require(result["waits"]==waits and result["one_trip"]==once and result["goal"]==goal
            and result["minutes"]==due and result["budget"]==limit and result["work"]==work
            and result["pickup"]==pickup, "输入条件已变化")
    for (n, name), m in choices.items():
        require(n in rows and name in live and sum(m["loads"])==rows[n]["qty"]
                and all(k>0 for k in m["loads"]), "分盘数量或设备不符")
        plates = [m["slices"][k] for k in m["loads"]]
        seconds = sum(p["seconds"] for p in plates)
        grams = sum(Decimal(str(p["grams"])) for p in plates)
        price = Decimal(seconds*live[name].hourly)/3600+grams*Decimal(str(MATERIAL_PRICE))
        cost = float(price.quantize(Decimal("0.01"),rounding=ROUND_HALF_EVEN))
        require(seconds==m["seconds"] and cost==m["cost"], "切片工时或费用不符")
        specs[n,name] = (ceil(seconds*rate.get(name,1))+300*(len(plates)-1),cost)

    def replay(groups):
        lines, arrivals = [], {}
        for name, seq in groups.items():
            clock = live[name].setup*60
            low,high = waits[name]
            for n in seq:
                duration, price = specs[n,name]
                start = high+(clock+59)//60
                clock += duration
                end = high+(clock+59)//60
                lines.append((n,name,start,end,end-high+low,price,tuple(choices[n,name]["loads"])))
                arrivals[n] = end+pickup
                clock += 300
        full = max(arrivals.values(), default=0)
        if once:
            arrivals = dict.fromkeys(rows,full)
        times = []
        for task in tasks:
            start = max([0]+[arrivals.get(n,0) for n in task.get("parts",[])]
                        +[times[j-1][1] for j in task.get("after",[])])
            times.append((start,start+task["minutes"]))
        if times:
            kit=min(t[0] for t in times)
            finish=max(full,max(t[1] for t in times))
        else:
            kit=max((arrivals[n] for n,r in rows.items() if r["needed"]),default=0)
            finish=max(full,kit+work)
        return dict(kit=kit,full=full,finish=finish,cost=round(sum(t[5] for t in lines),2)),lines,times

    def score(v, mode):
        cash=max(v["cost"]-limit,0)
        if mode=="fastest":
            return cash,v["full"],v["cost"],v["kit"]
        order={"finish":["finish","kit","cost"],"kit":["kit","finish","cost"],
               "cost":["cost","finish","kit"],"full":["full","finish","cost","kit"]}[goal]
        return (cash,max(v["finish"]-due,0),*(v[k] for k in order),v["full"])

    # Assign a machine to each part first, then independently permute its queue.
    minima = {}
    count = 0
    options = [[d for d in live if (n,d) in specs] for n in rows]
    for assignment in product(*options):
        bins={d:[] for d in live}
        for n,d in zip(rows,assignment):
            bins[d].append(n)
        for order in product(*(permutations(seq) for seq in bins.values())):
            count+=1
            v,_,_=replay(dict(zip(bins,order)))
            for mode in ("best","fastest","baseline"):
                if mode=="baseline" and any(list(seq)!=sorted(seq) for seq in order):
                    continue
                rank=score(v,mode)
                if mode not in minima or rank<minima[mode]:
                    minima[mode]=rank
    require(count==result["checked"] and count>0,"候选排法数量不一致")
    for mode in ("best","baseline","fastest","greedy"):
        route=result[mode]
        groups={d:[] for d in live}
        ids=[]
        for line in route["batches"]:
            n,d=line["part"],line["device"]
            require((n,d) in specs and n not in ids,"重复、已验收或不可加工的零件")
            ids.append(n)
            groups[d].append(n)
            if mode=="best":
                require(line.get("measurement")==choices[n,d],"切片记录不一致")
        require(set(ids)==set(rows),"缺件")
        if mode=="baseline":
            require(all(q==sorted(q) for q in groups.values()),"清单顺序不一致")
        v,lines,times=replay(groups)
        actual=[(b["part"],b["device"],b["start"],b["end"],b["earliest"],b["cost"],tuple(b["loads"]))
                for b in route["batches"]]
        require(sorted(actual)==sorted(lines),"设备时间、换盘间隔或批次数量不符")
        early={line[0]:line[4]+pickup for line in lines}
        first_full=max(early.values(),default=0)
        if once:
            early=dict.fromkeys(rows,first_full)
        if tasks:
            # A dependent step cannot start before its predecessors.
            first_kit=min(max((early.get(n,0) for n in task.get("parts",[])),default=0)
                          for task in tasks if not task.get("after"))
        else:
            first_kit=max((early[n] for n,r in rows.items() if r["needed"]),default=0)
        require(route["full_min"]==first_full and route["kit_min"]==first_kit,"最早开工或取齐时间不符")
        if mode=="best":
            require(result["ready_now"]==(v["kit"]==0),"开工状态不符")
        require(len(route["steps"])==len(times) and all(
            (s["start"],s["end"])==t and s["parts"]==sorted(set(src.get("parts",[])))
            and s["after"]==sorted(set(src.get("after",[]))) and s["minutes"]==src["minutes"]
            for s,t,src in zip(route["steps"],times,tasks)), "装配依赖或工时不符")
        require(all(route[k]==x for k,x in v.items()) and route["on_time"]==(v["finish"]<=due)
                and route["affordable"]==(v["cost"]<=limit),"交期或预算不符")
        if mode!="greedy":
            require(score(v,mode)==minima[mode],"存在更优候选")
    return dict(verified=True,candidates=count,pieces=sum(r["qty"] for r in rows.values()),
                routes=4,checks=["待打件与分盘","设备可用性与换盘","切片工时与费用","取件与工序依赖",
                "预算与交期标记","候选方案排序"],margin=due-result["best"]["finish"],
                budget_left=round(limit-result["best"]["cost"],2))
