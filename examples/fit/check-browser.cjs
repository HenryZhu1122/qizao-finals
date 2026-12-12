const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");

(async () => {
  const browser = await chromium.launch({ channel:process.env.BROWSER_CHANNEL || "msedge", headless:true });
  try {
    const page = await browser.newPage();
    const use = id => page.locator("#"+id);
    const file = width => path.resolve(__dirname,"frame-opening-"+width+"mm.stl");
    async function action(id, endpoint) {
      const response = page.waitForResponse(r => r.url().endsWith(endpoint), {timeout:90000});
      await use(id).click();
      return (await response).json();
    }
    await page.goto(process.argv[2] || "http://127.0.0.1:8796/");
    await page.click('nav a[href="#desk"]');
    await use("mesh-check").locator(".mesh-size").waitFor();
    await use("file").setInputFiles(file(9));
    await use("minutes").fill("360");
    await use("fit").check();
    await use("first-pieces").fill("1");
    const old = await action("run","/api/plan");
    assert.equal(old.input.quantity,6);
    assert.equal(old.mesh.opening.min_mm,9);
    await use("tab-width").fill("10.4");
    await use("gap-report").filter({hasText:"小了 1.4 mm"}).waitFor();
    await use("brief").fill("打六件，第一件试装发现尺寸不对，10毫米的插片塞不进。剩下五件还没开工，我要上传新版重新排。");
    const agent = await action("ask-agent","/api/agent");
    assert.equal(agent.tool,"revise_fit",JSON.stringify(agent));
    await use("revision-spent").fill("4");
    await use("revision-minutes").fill("280");
    await use("revision-confirm").check();
    await use("revision-file").setInputFiles(file(9));
    const duplicate = await action("revision-run","/api/revision");
    assert.match(duplicate.error,/相同/);
    await use("revision-file").setInputFiles(file(11));
    await use("fit-preview").filter({hasText:"总间隙 0.6 mm"}).waitFor();
    const next = await action("revision-run","/api/revision");
    assert.equal(next.revision.previous_sha256,old.mesh.sha256);
    assert.notEqual(old.mesh.sha256,next.mesh.sha256);
    assert.equal(next.input.progress.accepted,0);
    assert.equal(next.input.progress.spent,4);
    const route=next.routes.find(r=>r.id===next.recommended);
    assert.ok(route);
    assert.equal(route.tracks.reduce((sum,t)=>sum+t.quantity,0),5);
    assert.equal(route.cost,Math.round((4+route.remaining_cost)*100)/100);
    await page.waitForFunction(()=>document.querySelector("#assist-status").textContent.includes("已重新规划 5 件"));
    console.log(JSON.stringify({model:agent.model,old:old.mesh.sha256,new:next.mesh.sha256,route:route.name,
      tracks:route.tracks.map(t=>[t.name,t.quantity,t.plates]),cost:route.cost,minutes:route.upper_minutes,
      fresh:next.evaluation.fresh_slices,feedback:await use("assist-status").innerText()}));
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});


