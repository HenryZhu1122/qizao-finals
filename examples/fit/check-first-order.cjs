// Real local slicing and scheduling. Stub only campus data and note extraction.
const {chromium}=require("playwright");
const assert=require("node:assert/strict"),fs=require("node:fs/promises"),path=require("node:path");

(async()=>{
  const site=process.argv[2]||"http://127.0.0.1:8796/";
  const original=process.argv[3]||path.join(__dirname,"frame-opening-9mm.stl");
  const revision=process.argv[4]||path.join(__dirname,"frame-opening-11mm.stl");
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||"msedge"});
  try{
    const p=await browser.newPage(),errors=[];
    p.setDefaultTimeout(30000);
    p.on("pageerror",e=>errors.push(e.message));
    const name="测试工坊",color="白色",at=new Date().toISOString();
    const sites=[{name,matches_color:true,windows:[],option:{}}];
    const materials=[{id:1,name:"PLA",colors:[{id:1,name:color,sites:[name]}]}];
    await p.route("**/api/campus",r=>{
      if(r.request().method()==="GET")return r.fulfill({json:{fetched_at:at,sites,materials}});
      const {quantity,accepted}=r.request().postDataJSON();
      return r.fulfill({json:{snapshot_at:at,sites,material:"PLA",color,remaining:quantity-accepted,
        priority_to_check:[],checkpoints:[]}});
    });
    await p.route("**/api/order-note",r=>r.fulfill({json:{note:"一次取齐，孔朝上"}}));
    await p.goto(site);
    await p.waitForFunction(()=>checkedModel&&!busy&&!working&&!syncingSchool);
    const dialog=p.locator("#school-order");
    async function plan(button="#run",api="plan"){
      const [r]=await Promise.all([p.waitForResponse(r=>r.url().endsWith("/api/"+api)),p.click(button)]);
      const data=await r.json();
      assert.ok(r.ok(),data.error);
      await p.waitForFunction(()=>!busy&&!working&&!syncingSchool&&schoolPlan&&schoolTaskKey===JSON.stringify(schoolFields()));
      await p.getByRole("button",{name:"准备学校表单"}).click();
      await dialog.waitFor();
      return data;
    }
    async function check(files,held=0,extra=""){
      const draft=await dialog.evaluate(d=>JSON.parse(d.dataset.draft));
      const preview=await dialog.locator("pre").textContent();
      assert.deepEqual(Object.fromEntries(draft.files.map(x=>[x.name,x.qty])),files);
      for(const [name,qty] of Object.entries(files))assert.ok(preview.includes(name+" × "+qty+" (mm)"));
      if(held){
        assert.match(draft.note,/试装/);
        assert.ok(draft.note.includes(held+" 件")&&draft.note.includes("验收"),draft.note);
      }else assert.equal(draft.note,extra);
      assert.ok(draft.note.endsWith(extra)&&draft.note.length<=80);
      assert.ok(preview.endsWith(draft.note));
      const [download]=await Promise.all([p.waitForEvent("download"),dialog.getByText("导出填表文件").click()]);
      assert.deepEqual(JSON.parse(await fs.readFile(await download.path(),"utf8")),draft);
    }
    const close=()=>dialog.getByText("关闭",{exact:true}).click();
    async function fill(){
      await dialog.locator("textarea").first().fill("一次取齐，孔朝上");
      await dialog.getByText("让 DeepSeek 填草稿").click();
      await dialog.locator("pre").filter({hasText:"一次取齐，孔朝上"}).waitFor();
    }
    const old=path.basename(original),next=path.basename(revision);
    await p.setInputFiles("#unified",original);
    await p.fill("#quantity","6");await p.fill("#budget","100");await p.fill("#minutes","720");
    await p.check("#milestone");await p.fill("#first-pieces","1");await p.check("#fit");
    const first=await plan();
    assert.equal(first.routes.find(x=>x.id===first.recommended).tracks[0].batches[0].pieces,1);
    await check({[old]:1},5);
    await fill();await check({[old]:1},5,"一次取齐，孔朝上");
    await dialog.locator("textarea").last().fill("去支撑");
    await check({[old]:1},5,"去支撑");await close();

    await p.click("#trial-pass");await p.fill("#spent","4");await p.fill("#minutes","600");
    await plan();await check({[old]:5});await close();
    await p.uncheck("#recovery");await plan();await check({[old]:6});await close();

    await p.click("#manual-fit");await p.setInputFiles("#revision-file",revision);
    await p.fill("#revision-spent","4");await p.fill("#revision-minutes","600");
    await p.check("#revision-confirm");await p.check("#retest");
    await plan("#revision-run","revision");await check({[next]:1},4);await close();
    await p.setInputFiles("#unified",[original,revision]);
    await p.fill("#team-qty-1","2");await p.check("#team-one_trip");
    await plan("#team-run","team");await fill();await check({[old]:2,[next]:1},0,"一次取齐，孔朝上");
    assert.deepEqual(errors,[]);
    console.log("通过：试装、补充备注、验收、非试装、换版复测、队伍取件。预览、助手和 JSON 一致。");
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
