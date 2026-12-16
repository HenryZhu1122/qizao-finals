// Offline integration: team plan -> campus windows -> exported iCalendar.
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const {webcrypto}=require("node:crypto");
const {readFileSync}=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const root=path.resolve(__dirname,"../..");
function webFunction(file,name,next,context={}){
  const src=readFileSync(path.join(root,"qizao/web",file),"utf8");
  const start=src.indexOf("function "+name+"(");
  const end=src.indexOf("function "+next+"(",start);
  assert.ok(start>=0&&end>start);
  return vm.runInNewContext(src.slice(start,end)+"\n"+name,context);
}
const fields=webFunction("team.js","teamSchoolFields","updateSchool");
const calendar=webFunction("studio.js","pickupCalendar","appendPickupActions",
  {crypto:webcrypto,TextEncoder,schoolUpload:"https://example.invalid/"});
const campus=`
from datetime import datetime
import json,sys
from qizao.campus import campus_plan
from qizao.engine import SHANGHAI
now=datetime(2026,11,20,10,tzinfo=SHANGHAI)
snapshot=dict(fetched_at=now.isoformat(),sites=[dict(name="工坊",hours="周一至周五 09:00-11:30, 13:00-16:30")],
    materials=[dict(id=1,name="PLA",price=12,colors=[dict(id=1,name="随机",sites=["工坊"])])])
request=dict(json.load(sys.stdin),pickup_minutes=10,material_id=1,color_id=1)
print(json.dumps(campus_plan(request,snapshot,now)))
`;
function exported(one_trip,first=20,last=70){
  const payload=fields([{qty:1,done:false},{qty:1,done:false}],{
    minutes:360,one_trip,pickup:10,best:{full:last+10,batches:[{part:1,end:first},{part:2,end:last}]},
    tasks:[{name:"预装",parts:[1],minutes:70},{name:"联调",parts:[2],minutes:10,after:[1]}]
  });
  const plan=JSON.parse(execFileSync("python",["-B","-X","utf8","-c",campus],
    {cwd:root,input:JSON.stringify(payload),encoding:"utf8"}));
  assert.ok(plan.sites[0].eligible_to_check);
  const ics=calendar(plan.sites[0],plan);
  assert.ok(ics.split("\r\n").every(line=>Buffer.byteLength(line)<=75));
  return ics.replace(/\r\n /g,"");
}
const split=exported(false);
assert.deepEqual(split.match(/DTSTART:\d+T\d+Z/g),["DTSTART:20261120T022000Z","DTSTART:20261120T031000Z"]);
assert.match(split,/核对1 号件取件/);
assert.match(split,/核对全量取件/);
assert.deepEqual(exported(true).match(/DTSTART:\d+T\d+Z/g),["DTSTART:20261120T031000Z"]);
assert.deepEqual(exported(false,85,240).match(/DTSTART:\d+T\d+Z/g),["DTSTART:20261120T050000Z","DTSTART:20261120T060000Z"]);
const partial=fields([{qty:2,done:true,name:"框"},{qty:3,done:false,name:"轮"}],{
  minutes:120,one_trip:true,pickup:10,best:{full:100,batches:[{part:2,end:90}]},
  tasks:[{name:"装框",parts:[1],minutes:60}]
});
assert.equal(partial.accepted,2);
assert.deepEqual(JSON.parse(JSON.stringify(partial.part_status)),[{qty:2,done:true},{qty:3,done:false}]);
assert.deepEqual(Object.keys(partial.arrivals),["2"]);
const site=JSON.parse(execFileSync("python",["-B","-X","utf8","-c",campus],
  {cwd:root,input:JSON.stringify(partial),encoding:"utf8"})).sites[0];
assert.equal(site.impact.steps[0].start,0);
assert.equal(site.impact.finish_at,site.impact.full_at);
console.log("Calendar checks passed: early pickup, one trip, lunch closure and parts in hand.");
