const {chromium}=require("playwright"),assert=require("node:assert/strict");
(async()=>{
 const b=await chromium.launch({channel:"msedge"});
 try{
 const p=await b.newPage({viewport:{width:1366,height:880}}),errors=[];
 p.on("pageerror",e=>{errors.push(e.message);console.log(e.message)});
 p.setDefaultTimeout(16000);
 await p.goto(process.argv[2]||"http://127.0.0.1:18772/");
 const shot=async name=>{
   if(process.env.SHOTS)await p.screenshot({path:process.env.SHOTS+name+".png"});
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name);
 };
 await p.waitForSelector("#team-demo:enabled");await shot("home");
 await p.click(".tour-card");await p.waitForSelector("#finish-chart");
 await p.waitForTimeout(400);await shot("plan");
 const click=s=>p.click(s);
 assert.equal(await p.locator(".time-row").count(),2);
 assert.ok(!await p.locator("#finish-chart .error").count());
 await click(".test-trip");await p.waitForSelector("#team-apply");
 assert.ok(await p.evaluate(()=>pending.plan.one_trip&&pending.plan.best.finish===277));
 await click("#team-discard");
 await click("#walk-go");await p.waitForSelector('#walk-tabs button:nth-child(2)[aria-pressed=true]');
 await click("#walk-go");await click("#walk-go");
 assert.equal(await p.inputValue("#team-new-count"),"2");
 const replaceFirst=process.env.REPLACE_FIRST==="1";
 if(!replaceFirst)await click("#replacement-goal button:last-child");
 assert.equal(await p.inputValue("#team-new-count"),replaceFirst?"2":"1");
 await click("#team-new-example");await p.check("#team-new-confirm");
 await click("#team-new-preview");await p.waitForSelector("#team-apply");
 console.log(await p.innerText("#team-draft"));
 await click("#team-apply");await p.waitForFunction(()=>!working&&parts[1].file.name.includes("11mm"));
 assert.equal(await p.evaluate(()=>parts.reduce((s,v)=>s+v.qty,0)),replaceFirst?6:5);
 await p.waitForFunction(()=>!syncingSchool);
 await click("#walk-go");await click("#walk-go");await p.waitForSelector("#school-order[open]");
 console.log((await p.innerText("#school-order")).slice(0,140));await p.keyboard.press("Escape");
 await click("#walk-end");await click("#tour-toggle");await p.waitForSelector("#walk");
 await click('.wordmark');await click("#skip-tour");await p.reload();assert.ok(await p.isHidden("#launch"));
 await p.setViewportSize({width:375,height:812});await click("#tour-toggle");await p.evaluate(()=>scrollTo(0,0));await p.waitForTimeout(450);await shot("phone");
 await click(".tour-card:nth-child(3)");await p.waitForSelector("#walk");await p.waitForTimeout(400);await shot("phoneplan");
 assert.deepEqual(errors,[]);console.log("guide passed");
 }finally{await b.close()}
})();