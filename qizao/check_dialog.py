"""Regression checks for model output, ambiguity, context boundaries and unit conversion."""
import json
from .team import team_draft


def run():
    context = {"current":{"settings":{"wait_a":None,"wait_b":None}},
               "trial":{"settings":{"wait_a":None,"wait_b":20,"off_b":False}}}
    sent = []

    def answer(prompt,payload):
        sent.append(json.loads(payload))
        return {"answer":"等待多久？"}

    def ask(message,provider=answer):
        return team_draft({"dialog":context,"text":message,"names":["定位框","垫块"],
                           "stl":"must never reach the model"},provider)

    silent=lambda *_: {"check_pickup":True}
    example="预算加到 95 元、时限延长到 900 分钟，并打开自动支撑，先试算给我看。"
    assert ask(example,silent)["changes"]=={"support":True,"budget":95,"minutes":900}
    assert ask("关闭自动支撑",lambda *_:{"support":True})["changes"]=={"support":False}
    assert ask("先不要打开自动支撑",silent)["changes"]=={"support":False}
    for msg in ("需要开自动支撑吗？","只给1号加支撑","打开支撑，然后关闭支撑","为什么要开支撑？"):
        assert not ask(msg,lambda *_:{"support":True})["changes"]
    for msg in ("每趟取件要35分钟，还来得及吗？","把取件路程改为 35 分钟","从工坊走回车间每趟要35分钟"):
        result=ask(msg,silent)
        assert result["changes"]=={"pickup":35} and not result["check_pickup"]
    for msg in ("35分钟后出发","取件要35分钟后才能去","B机能用吗？","为什么取件要35分钟？"):
        assert not ask(msg,silent)["changes"]
    assert ask("只能去一次，B机能用，还是四小时验车，怎么安排？",silent)["changes"]=={"one_trip":True,"off_b":False}
    assert ask("B机不能用，每次取件要25分钟",silent)["changes"]=={"off_b":True,"pickup":25}
    assert ask("那它如果要等 90 分钟呢？")["changes"]=={"wait_b":90}
    assert ask("改成等 2 小时呢")["changes"]=={"wait_b":120}
    assert not ask("不用等 90 分钟了")["changes"]
    assert not ask("联调要 90 分钟")["changes"]
    assert not ask("A 要等 90 分钟")["changes"]
    assert not ask("B 要等 90 分钟还是 20 分钟？")["changes"]
    # A model can quote an instruction as a tool argument while explaining a pending trial.
    def noisy_answer(prompt,payload):
        assert "本轮明确变更" not in json.loads(payload)
        return {"answer":"这是取件限制。","one_trip":True,"wait_b":90,"discard":True,"replace_part":1}
    for text in ("只解释为什么只能取一次，别改清单","为什么不能分批取件？",
                 "只解释 1 号件换版后为什么要一次取齐","只说明一次取齐和可以分批取件的区别"):
        assert ask(text,noisy_answer)=={"answer":"这是取件限制。","changes":{},"replace_part":None,
                                        "discard":False,"check_pickup":False}
    for text in ("是否可以分批取件","可以分批取件吗？","只能取一次吗？","不是不可以分批取件"):
        assert not ask(text,lambda *_:{"one_trip":False})["changes"]
    assert ask("不可以分批取件",lambda *_:{"one_trip":False})["changes"]=={"one_trip":True}
    assert ask("如果只能取一次呢？")["changes"]=={"one_trip":True}
    assert ask("不可以分批取件，别改预算")["changes"]=={"one_trip":True}
    assert ask("只能取一次，先试算，别改清单")["changes"]=={"one_trip":True}
    assert ask("别改清单，查一下按开放时段来得及吗？",noisy_answer)["check_pickup"]
    assert ask("取消试算，撤回只能取一次",lambda *_:{"discard":True})["discard"]
    wait_only=lambda *_:{"wait_b":20}
    assert ask("B 恢复接单，再等20分钟",wait_only)["changes"]=={"wait_b":20,"off_b":False}
    assert "off_b" not in ask("B 没恢复接单，再等20分钟",wait_only)["changes"]
    assert ask("2号垫块已经全部拿到了。B 恢复接单，预计再等 20 分钟，离验车还有 180 分钟。")["changes"]=={
        "done":[2],"off_b":False,"wait_b":20,"minutes":180}
    assert not ask("2号垫块没拿齐，B 也没恢复接单。")["changes"]
    context["trial"]["settings"]["wait_a"]=45
    assert not ask("那它等 60 分钟呢？")["changes"]
    assert all("stl" not in msg for msg in sent)
    assert ask("改定位框",lambda *_:{"replace_part":1,"untrusted":1})["replace_part"]==1
    for label in ("2号","2",[2],"垫块"):
        assert ask("换零件",lambda *_:{"replace_part":label})["replace_part"]==2
    assert ask("2号垫块第一件装不上，换新版",lambda *_:{"replace_part":True})["replace_part"]==2
    assert ask("1号定位框和2号垫块都装不上",lambda *_:{"replace_part":2})["replace_part"] is None
    assert ask("2号垫块装不上",lambda *_:{"done":[2]})["changes"]=={}
    for invalid in ({"replace_part":3},{"quantities":{"1":17}},{"wait_a":-1},{"done":[0]}):
        try:
            ask("调整",lambda *_:invalid)
        except ValueError:
            continue
        raise AssertionError(invalid)
    print("Dialog validation passed.")


if __name__=="__main__":
    run()
