import assert from "node:assert/strict";
import {compare,differences,getWindow} from "./dist/planner.mjs";
import {decodeReference,encodeReference,reviewReference} from "./dist/handoff.mjs";
import {readFile} from "node:fs/promises";
import {compareDelivery} from "./dist/delivery.mjs";

const time=(s)=>Date.parse(s+"+08:00");
const A="学创C101", B="龙宾楼负一层B115";
const sample={
  materials:[{id:"1",name:"PLA",colors:[{id:"1",name:"随机",sites:[A,B]},{id:"2",name:"白色",sites:[A]}]}],
  sites:[{name:A,hours:"周一至周日 08:00-22:00",queue:52,processing:1000},
         {name:B,hours:"周一至周五 09:00-11:30, 13:00-16:30",queue:11,processing:1}],
};
const now=time("2026-11-20T17:00:00");
const request={material:"1",color:"2",due:time("2026-11-20T21:00:00"),pickup:15,period:"",
               allowColor:false,allowDelay:false};
const locked=compare(sample,request,now);
assert.deepEqual(locked.best,[A]);
assert.equal(locked.choices.length,0);
assert.equal(locked.denied[0].colorChange.id,"1");
assert.equal(locked.denied[0].deadline,time("2026-11-23T09:15:00"));
assert.equal(compare(sample,{...request,allowColor:true},now).choices.length,0);
const free=compare(sample,{...request,allowColor:true,allowDelay:true},now);
assert.equal(free.choices[0].site,B);
assert.equal(compare(sample,{...request,allowColor:true,allowDelay:true,maxDelay:24*60},now).choices.length,0);
assert.equal(compare(sample,{...request,allowColor:true,allowDelay:true,maxDelay:free.choices[0].delay},now).choices.length,1);
const edit=free.choices[0];
const applied=compare(sample,{...request,color:edit.colorChange.id,due:edit.deadline},now);
assert.deepEqual(applied.best,[B]);
assert.equal(applied.sites[1].window.to,time("2026-11-23T09:15:00"));
const refreshed=structuredClone(sample);
refreshed.sites[1].queue=66;
const updated=compare(refreshed,{...request,color:"1",due:edit.deadline},now);
assert.deepEqual(updated.best,[A]);
assert.match(differences(applied,updated)[0],/11 → 66/);
refreshed.sites[1].queue=null;
assert.deepEqual(compare(refreshed,{...request,color:"1",due:edit.deadline},now).best,[]);
assert.equal(getWindow(sample.sites[1].hours,time("2026-11-20T16:25:00"),request.due,15,"").next,time("2026-11-23T09:00:00"));
const seasonal="春季学期、秋季学期：周一至周日8:00-22:00\n寒暑假：周一至周日18:00-22:00";
assert.equal(getWindow(seasonal,now,now+30*60_000,15,"").state,"unknown");
assert.equal(getWindow(seasonal,now,now+30*60_000,15,"term").state,"open");
assert.equal(getWindow(seasonal,now,now+30*60_000,15,"break").delay,45);
const reference=decodeReference(encodeReference(applied,now),now);
assert.deepEqual(reviewReference(reference,applied),{changes:[],recommendationChanged:false});
const review=reviewReference(reference,updated);
assert.equal(review.recommendationChanged,true);
assert.match(review.changes[0],/11 → 66/);
const changedHours=structuredClone(applied);
changedHours.sites[1].hours="周一至周日 09:00-17:00";
assert.match(reviewReference(reference,changedHours).changes[0],/开放时间有变化/);
assert.equal(decodeReference(encodeReference(applied,now+900_000),now),null);
assert.equal(decodeReference(JSON.stringify([1,now,["other"],[]]),now),null);
const replay=JSON.parse(await readFile(new URL("./dist/core-evidence.json",import.meta.url),"utf8"));
const start=compareDelivery(replay,0);
assert.equal(start.best.first_upper,116);
assert.equal(start.reference.first_upper,166);
assert.equal(start.best.upper_minutes,start.reference.upper_minutes);
assert.equal(Number((start.best.cost-start.reference.cost).toFixed(2)),0.09);
assert.ok(compareDelivery(replay,9).best);
assert.equal(compareDelivery(replay,10).best,null);
assert.equal(compareDelivery(replay,10).extension,1);
assert.equal(replay.recovery.conditions.progress.accepted,2);
assert.equal(replay.recovery.route.upper_minutes,290);
assert.equal(replay.recovery.full_run,414);
console.log("Live quick planner decision cases passed.");
