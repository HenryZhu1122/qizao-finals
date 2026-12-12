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

    assert ask("那它如果要等 90 分钟呢？")["changes"]=={"wait_b":90}
    assert ask("改成等 2 小时呢")["changes"]=={"wait_b":120}
    assert not ask("不用等 90 分钟了")["changes"]
    assert not ask("联调要 90 分钟")["changes"]
    assert not ask("A 要等 90 分钟")["changes"]
    assert not ask("B 要等 90 分钟还是 20 分钟？")["changes"]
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
