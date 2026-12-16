// Real multi-turn test. Requires a configured endpoint, Playwright and Edge.
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const path=require("node:path");
(async()=>{
  const b=await chromium.launch({channel:process.env.BROWSER_CHANNEL||"msedge"});
  const p=await b.newPage({viewport:{width:1240,height:880}});
  const el=id=>p.locator("#"+id);
  const errors=[];
  p.on("pageerror",e=>{console.log(e.message);errors.push(e.message)});
  p.setDefaultTimeout(25000);
  const snap=async name=>{
    if(process.env.CAPTURE)await p.screenshot({path:path.join(process.env.CAPTURE,"chat-"+name+".png")});
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  };
  async function act(id,endpoint){
    const [r]=await Promise.all([p.waitForResponse(r=>r.url().endsWith("/api/"+endpoint),{timeout:90000}),el(id).click()]);
    const body=await r.json();
    assert.ok(r.ok(),body.error);
    return body;
  }
  async function say(text){
    await el("team-text").fill(text);
    const data=await act("team-ask","team-draft");
    console.log(data.model,data.answer,JSON.stringify(data.changes),data.replace_part);
    await p.waitForFunction(()=>!document.getElementById("team-ask").disabled);
    return data;
  }
  try{
    await p.goto(process.argv[2]||"http://127.0.0.1:8796/");
    // The home preview also calls /api/team. Wait for it before observing the full plan.
    await p.waitForFunction(()=>!document.querySelector("#glance").hasAttribute("aria-busy"));
    const start=await act("team-demo","team");
    await p.waitForFunction(()=>teamPlan&&!working&&!document.querySelector("#team").classList.contains("loading-demo"));
    await p.waitForFunction(()=>{
      const rect=document.querySelector("#team-text").getBoundingClientRect();
      return document.querySelector("#chat-jump").hidden===(rect.height>0&&rect.bottom>0&&rect.top<innerHeight);
    });
    if (await el("chat-jump").isVisible()) await el("chat-jump").click();
    await el("team-text").waitFor();
    const why=await say("为什么要先打定位框和垫块？和清单顺序相比具体能省多少时间？");
    assert.ok(why.answer && !Object.keys(why.changes).length);
    assert.match(why.answer,/60|一小时|1小时|124/);
    const a=await say("假如 B 恢复接单，还要等 20 分钟，比现在能早多少？只试算。");
    assert.equal(a.changes.wait_b,20);
    assert.equal(a.changes.off_b,false);
    assert.ok(await el("team-off_b").isChecked());
    await el("team-apply").waitFor();
    const c=await say("那它如果要等 90 分钟呢？");
    assert.equal(c.changes.wait_b,90);
    assert.match(await el("team-log").innerText(),/上次试算/);
    await el("team-chat").evaluate(e=>e.scrollIntoView());
    await snap("follow");
    await el("team-discard").click();
    assert.ok(await el("team-off_b").isChecked());
    assert.equal(await el("team-wait_b").inputValue(),"");
    const rev=await say("2 号定位框第一件装不上，其他没打。帮我换新版 STL。");
    assert.equal(rev.replace_part,2);
    assert.equal(await el("team-target").inputValue(),"2");
    const frame=w=>path.resolve(__dirname,"../fit/frame-opening-"+w+"mm.stl");
    await el("team-new-file").setInputFiles(frame(9));
    await el("team-new-confirm").check();
    await el("team-new-preview").click();
    await el("team-log").getByText(/原版网格相同/).waitFor();
    await el("team-new-file").setInputFiles(frame(11));
    await el("team-new-count").fill("1");
    await el("team-new-budget").fill("56");
    await el("team-new-minutes").fill("190");
    assert.equal(await el("team-new-confirm").isChecked(),false);
    await el("team-new-confirm").check();
    const trial=await act("team-new-preview","team");
    await el("team-draft").getByText(/9 → 11 mm/).waitFor();
    assert.equal(await el("team-qty-2").inputValue(),"2");
    await p.setViewportSize({width:390,height:844});
    await el("team-draft").evaluate(e=>e.scrollIntoView({block:"center"}));
    await snap("preview");
    const applied=await act("team-apply","team");
    assert.equal(applied.best.cost,trial.best.cost);
    const hash=(plan,i)=>plan.best.batches.find(r=>r.part===i).measurement.sha256;
    assert.notEqual(hash(start,2),hash(applied,2));
    for(const i of [1,3])assert.equal(hash(start,i),hash(applied,i));
    assert.equal(applied.minutes,190);assert.equal(applied.budget,56);
    await p.getByText("修改清单和排队时间",{exact:true}).click();
    await el("team-back").click();
    await act("try-fit","plan");
    await el("brief").fill("为什么要先打一件？和直接打印相比，相差多少分钟？");
    const explanation=await act("ask-agent","agent");
    console.log("single",explanation.tool,explanation.answer);
    assert.ok(explanation.answer);
    await el("single-log").getByText(/为什么要先打/).waitFor();
    await el("resume-team").click();
    assert.equal(await el("team-qty-2").inputValue(),"1");
    assert.ok((await el("team-log").innerText()).includes("已采用"));
    await el("team-clear").click();assert.equal(await el("team-log").innerText(),"");
    assert.deepEqual(errors,[]);
    console.log("chat, simulated alternatives, discard, replacement, separate sessions OK");
  }catch(e){
    console.log((await el("team-log").textContent()).slice(-380));
    throw e;
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
