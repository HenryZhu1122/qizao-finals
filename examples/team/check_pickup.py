"""Run from repo root with python -m examples.team.check_pickup."""
from qizao.team import pickup_rule, team_draft, pickup_note

for expected, cases in [
    (True, ["不可分批取件","不可以分批取件","不能分批去取","只能去取一次","不允许分批取件","不可分批取件，能否赶上？","禁止分开拿","我只跑一趟","一次取齐"]),
    (False, ["允许分批取件","可以分批取件","能分批去取","不用一次取齐","我想分开拿"]),
]:
    for phrase in cases:
        result = team_draft({"names":["框"],"text":phrase},lambda *_: {"one_trip":not expected})
        assert result["changes"]=={"one_trip":expected}, (phrase,result)
        assert pickup_note(phrase,"孔朝上，分批取件")==("一次取齐" if expected else "可分批取件")+"，孔朝上"
for phrase in ["可以分批取件吗","是否可以分批取件","不是不可以分批取件","分批打印","不能分批打印"]:
    assert pickup_rule(phrase) is None,phrase
assert pickup_rule("不可分批取件，可以分批取件")=="conflict"
print("pickup checks passed")
