const {chromium}=require("playwright"),assert=require("node:assert/strict");
(async()=>{
 const b=await chromium.launch({channel:'msedge'});try{
 const p=await b.newPage({viewport:{width:1366,height:820}}),errs=[];
 p.on("pageerror",e=>{console.log(e.message);errs.push(e.message)});
 p.setDefaultTimeout(23000);
 const go=async(s,api)=>{const [r]=await Promise.all([p.waitForResponse(r=>r.url().endsWith('/api/'+api)),p.locator(s).first().click()]);const d=await r.json();assert.ok(r.ok(),d.error);return d};
 const ready=()=>p.waitForFunction(()=>!working&&!syncingSchool&&schoolPlan&&teamPlan&&schoolTaskKey===JSON.stringify(schoolFields()));
 await p.goto(process.argv[2]||'http://127.0.0.1:18766/');
 const base=await go('#team-demo','team');assert.equal(base.best.finish,217);await ready();
 console.log('start',base.best.finish,base.suggestions);
 await p.click('.ideas button');await p.waitForSelector('#team-apply');assert.equal(await p.evaluate(()=>pending.plan.best.finish),277);
 await p.click('#team-discard');
 await p.click('#task-example');
 const d=await go('#team-ask','team-draft');console.log(d.model,d.changes,d.answer);assert.equal(d.changes.tasks.length,3);
 await p.waitForSelector('#team-apply');const steps=await go('#team-apply','team');await ready();console.log('steps',steps.best.steps,steps.best.finish,await p.innerText('#team-sites'));
 assert.equal(steps.best.steps[1].start,0);
 assert.ok(steps.best.steps[2].start>=steps.best.steps[0].end);
 await p.click('.calibration summary');
 const q=p.locator('.cal-fields input');const pred=Number(await q.first().inputValue());await q.last().fill(String(Math.round(pred*1.4)));
 await p.locator('.calibration button').first().click();await p.waitForSelector('#team-apply');
 const cal=await go('#team-apply','team');await ready();console.log('cal',cal.factors,cal.best.finish);
 assert.ok(cal.factors.small>1);assert.equal(cal.tasks.length,3);
 await p.getByText("准备学校表单",{exact:true}).filter({visible:true}).first().click();
 await p.locator("#school-order textarea").first().fill("学创C101，白色，孔朝上，想分批取件");
 const draft=await go('#school-order .primary','order-note');console.log("draft",draft,await p.innerText('#school-order pre'));assert.ok(draft.note);
 await p.click('#school-order .quiet');await p.setViewportSize({width:390,height:844});assert.ok(await p.evaluate(()=>document.body.scrollWidth<=innerWidth+1));
 assert.deepEqual(errs,[]);
 }finally{await b.close()}
})().catch(e=>{console.log(e);process.exitCode=1})
