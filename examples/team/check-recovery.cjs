// Run with node examples/team/check-recovery.cjs <base-url> [screenshot-prefix]
const assert=require("node:assert/strict"),{chromium}=require("playwright");
(async()=>{
 const browser=await chromium.launch({channel:"msedge"});
 try{
 const errors=[];
 const p=await browser.newPage({viewport:{width:1440,height:960}});
 p.on("pageerror",e=>{errors.push(e.message);console.error(e.message)});
 p.setDefaultTimeout(20000);
 const click=s=>p.locator(s).first().click(),test=fn=>p.waitForFunction(fn);
 const ready=()=>test(()=>teamPlan?.audit.verified&&!working&&!syncingSchool);
 const waitTrial=()=>test(()=>pending?.plan?.audit.verified&&!working);
 const shot=async(name,fullPage=false)=>{
   await p.waitForTimeout(420);
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name);
   if(process.argv[3])await p.screenshot({path:process.argv[3]+name+".png",fullPage});
 };
 const submit=async()=>{await p.check("#event-confirm");await click("#event-run")};
 const apply=async()=>{await click("#team-apply");await ready()};
 await p.goto(process.argv[2]);await p.waitForSelector("#team-demo:enabled");
 await p.waitForTimeout(1200);await shot("home",true);
 await click("#two-case");await click("#team-demo");await ready();
 const snap=()=>p.evaluate(()=>[teamPlan.best.full,teamPlan.best.finish,teamPlan.audit.pieces,teamPlan.audit.candidates]);
 assert.deepEqual(await snap(),[152,152,6,24]);await shot("dual");
 await click(".machines footer button");await waitTrial();
 assert.equal(await p.evaluate(()=>pending.plan.best.full),136);await apply();
 assert.deepEqual(await snap(),[136,153,6,24]);
 await click("#report-event");await p.selectOption("#state-a","off");await p.selectOption("#state-b","off");await submit();
 await p.getByText("两台都停机",{exact:false}).first().waitFor();
 await p.keyboard.press("Escape");assert.deepEqual(await snap(),[136,153,6,24]);
 await click("#report-event");await click("#recovery-box footer .secondary");
 await p.fill("#event-cost","1.59");await shot("event");await submit();await waitTrial();await shot("trial");
 assert.deepEqual(await snap(),[136,153,6,24]);await click("#team-discard");assert.equal(await p.evaluate(()=>journal.length),0);
 await click("#report-event");await click("#recovery-box footer .secondary");await p.fill("#event-cost","1.59");
 await submit();await waitTrial();await apply();
 assert.deepEqual(await p.evaluate(()=>[teamPlan.minutes,teamPlan.budget,teamPlan.audit.pieces,journal.length,teamPlan.best.batches.every(b=>b.device==="large"&&b.part!==2)]),[165,58.41,4,1,true]);
 console.log("fault recovery",await snap());
 await click("#report-event");await p.fill("#received-3","1");await p.fill("#event-time","20");await submit();await waitTrial();await apply();
 assert.deepEqual(await p.evaluate(()=>[teamPlan.minutes,parts[2].qty,parts[2].received,teamPlan.audit.pieces,journal.length]),[145,1,1,3,2]);
 await shot("saved");await click("#report-event");
 await p.fill("#received-3","1");await p.fill("#received-1","2");await p.selectOption("#state-b","off");await submit();await waitTrial();await apply();
 assert.deepEqual(await snap(),[0,60,0,1]);
 await p.setViewportSize({width:375,height:812});await click(".wordmark");await shot("mobile-home");
 await click("#one-case");await click("#team-demo");await ready();
 assert.deepEqual(await snap(),[217,217,6,6]);assert.equal(await p.evaluate(()=>journal.length),0);
 await shot("mobile");await click("#report-event");await shot("mobile-event");await p.keyboard.press("Escape");
 await click("#enable-b");await waitTrial();assert.equal(await p.evaluate(()=>pending.plan.best.finish),152);
 await apply();
 await p.evaluate(()=>propose({tasks:[
   {name:"装框",parts:[2],after:[],minutes:20},
   {name:"布线",parts:[],after:[],minutes:35},
   {name:"联调",parts:[3],after:[1,2],minutes:25}
 ]}));
 await waitTrial();await apply();
 await click("#report-event");
 await p.locator('#recovery-box label.check input').first().check();
 await submit();
 await p.getByText("需要的零件已拿齐",{exact:false}).first().waitFor();
 await p.fill("#event-time","100");await p.fill("#received-2","2");
 await submit();await waitTrial();await apply();
 assert.deepEqual(await p.evaluate(()=>teamPlan.tasks.map(t=>t.after)),[[],[1]]);
 assert.equal(await p.evaluate(()=>teamPlan.best.steps[1].start>=teamPlan.best.steps[0].end),true);
 await click(".wordmark");await click("#rush-case");await click("#team-demo");await ready();
 assert.deepEqual(await snap(),[236,238,6,24]);
 assert.deepEqual(await p.evaluate(()=>[teamPlan.greedy.full,teamPlan.greedy.finish,teamPlan.audit.margin]),[252,252,2]);
 await shot("rush");
 assert.deepEqual(errors,[]);console.log("Recovery and dual-device tests passed.");
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
