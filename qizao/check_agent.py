"""Exercise model-selected tools with a test HTTP provider and the real slicer."""

import json
import os
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from .server import Handler, LocalServer


def run():
    calls = []
    replies = deque()

    class Provider(BaseHTTPRequestHandler):
        def do_POST(self):
            assert self.path == "/v1/chat/completions"
            assert self.headers["Authorization"] == "Bearer test-only"
            calls.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            data = json.dumps({"choices":[{"message":{"content":json.dumps(replies.popleft())}}]}).encode()
            self.send_response(200)
            self.end_headers()
            self.wfile.write(data)

    with ThreadingHTTPServer(("127.0.0.1",0),Provider) as model, LocalServer(("127.0.0.1",0),Handler) as agent:
        for service in (model,agent):
            Thread(target=service.serve_forever,daemon=True).start()
        config = {"QIZAO_MODEL_URL":f"http://127.0.0.1:{model.server_port}/v1/chat/completions",
                  "QIZAO_MODEL_NAME":"test-model","QIZAO_MODEL_KEY":"test-only"}
        fields = {"quantity":6,"budget":60,"minutes":260,"parallel":True,
                  "milestone":{"pieces":2,"minutes":125},"delays":{"large":10}}

        def post(question, **params):
            http = Request(f"http://127.0.0.1:{agent.server_port}/api/agent",
                           data=json.dumps({**fields,**params,"question":question}).encode(),
                           headers={"Content-Type":"application/json"})
            try:
                response = urlopen(http,timeout=100)
            except HTTPError as exc:
                response = exc
            with response:
                return response.status,json.load(response)

        try:
            with patch.dict(os.environ,config):
                replies.append({"tool":"inspect_model"})
                status, inspected = post("这个模型能放进设备吗？")
                assert status==200 and inspected["inspection"]["size"]==[142,37,15]
                assert "plan" not in inspected
                replies.append({"tool":"campus_service"})
                status, campus = post("学校打印入口在哪里？")
                assert status==200 and campus["tool"]=="campus_service" and "plan" not in campus
                replies.append({"tool":"unexpected_command"})
                assert post("非法工具请求")[0]==503

                replies.extend([{"tool":"plan_delivery"},{"id":"parallel-3-3-early-1-2_1-2"}])
                status, decision = post("请看能否按时交，如果需要只调整首批期限。")
                assert status==200 and decision["plan"]["recommended"] is None
                assert decision["plan"]["evaluation"]["fresh_slices"]>0
                assert decision["plan"]["input"]["milestone"]["minutes"]==125
                option = next(r for r in decision["plan"]["tradeoffs"] if r["id"]==decision["suggested_id"])
                assert option["extra_first_minutes"]==1 and option["extra_budget"]==option["extra_minutes"]==0
                readback = json.loads(calls[-1]["messages"][-1]["content"])
                assert set(readback)=={"question","options"} and readback["options"]==decision["plan"]["tradeoffs"]

                replies.extend([{"tool":"plan_delivery"},{"id":"made-up-option"}])
                status, ignored = post("检查是否能交付。")
                assert status==200 and "suggested_id" not in ignored and ignored["plan"]["tradeoffs"]
                replies.append({"tool":"plan_delivery"})
                status, replanned = post("我确认首批改为 126 分钟，按现在的表单复算。",
                                         milestone={"pieces":2,"minutes":126})
                assert status==200 and replanned["plan"]["recommended"]==option["id"]
                replies.extend([{"tool":"update_progress"},{"accepted":2,"spent":14,"large_status":"offline",
                                                               "minutes":320,"large_ready":-1,"unexpected":1}])
                status, update = post("已验收两件，花了14元，B停机，离全量还剩320分钟，请重排。")
                assert status==200 and update["update"]=={"accepted":2,"spent":14,"minutes":320,"large_offline":True}
                assert "plan" not in update
                replies.extend([{"tool":"update_progress"},{"accepted":0,"minutes":70,
                                                               "large_status":"offline"}])
                status, update = post("A恢复接单了，B还要等70分钟。")
                assert status==200 and update["update"]=={"small_offline":False,"large_ready":70}

            with patch.dict(os.environ,{**config,"QIZAO_MODEL_KEY":"",
                                       "QIZAO_MODEL_URL":"https://models.sjtu.edu.cn/api/v1/chat/completions"}):
                before = len(calls)
                assert post("能按时交吗？")[0]==503 and len(calls)==before
        finally:
            agent.shutdown()
            model.shutdown()
    print("9 assistant scenarios passed with a test model endpoint and the real PrusaSlicer.")


if __name__=="__main__":
    run()
