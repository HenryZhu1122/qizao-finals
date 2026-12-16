"use strict";
const recordsBySupport={false:[],true:[]};
let activeSteps=[],activeRecords=recordsBySupport.false;
let parts=[], working=false, demoTeam=false, teamPlan=null;
const teamField=k=>$("team-"+k);
const numberFields=["minutes","work","budget","pickup","wait_a","wait_b"];
const teamChoice=()=>teamField("goal").value;
const labelOf=id=>id==="small"?"A":"B";
const supportMode=enabled=>enabled?"自动支撑":"无支撑";
function syncCalibration(){
  const support=teamField("support").checked;
  activeRecords=recordsBySupport[support];
  teamField("support-note").textContent="两种工艺的校准记录分开保留。当前"+supportMode(support)+"，沿用 "+activeRecords.length+" 条记录。切换后请重新计算。";
}
teamField("support").oninput=syncCalibration;
syncCalibration();

function teamSchoolFields(items=parts,plan=teamPlan){
  const sum=list=>list.reduce((n,p)=>n+p.qty,0);
  const quantity=sum(items), accepted=sum(items.filter(p=>p.done));
  if(plan?.tasks?.length){
    const arrivals=Object.fromEntries(plan.best.batches.map(b=>[b.part,plan.one_trip?plan.best.full-plan.pickup:b.end]));
    return {quantity,accepted,minutes:plan.minutes,ready_after:{"全量":Math.max(0,plan.best.full-plan.pickup)},
      tasks:plan.tasks,arrivals,part_status:items.map(({qty,done})=>({qty,done})),
      assembly:{deadline:plan.minutes,work:0,requires_kit:false}};
  }
  const count=sum(items.filter(p=>p.needed&&!p.done));
  const needed=count && plan?.one_trip?quantity-accepted:count;
  const minutes=plan?.minutes??teamField("minutes").valueAsNumber;
  const work=plan?.work??teamField("work").valueAsNumber;
  const kitDeadline=minutes-work;
  // Only the outstanding items count towards the next pickup.
  const due=needed===quantity-accepted && needed>0 ? kitDeadline : minutes;
  const ready_after=plan?{"全量":Math.max(0,plan.best.full-plan.pickup),
    "首批":Math.max(0,plan.best.kit-plan.pickup)}:{};
  return {quantity,accepted,minutes:Math.max(1,due),ready_after,assembly:{deadline:minutes,work,requires_kit:!!needed},milestone:
    needed>0 && needed<quantity-accepted ? {pieces:accepted+needed,minutes:Math.max(1,kitDeadline)}:null};
}

function updateSchool(){
  schoolPlan=null;
  schoolTaskKey="";
  $("campus-export").disabled=true;
  $("campus-options").replaceChildren();
  if(syncingSchool) schoolRefreshPending=true;
  else syncSchool();
}

function teamMode(on){
  $("resume-team").hidden=on||!parts.length;
  $("campus-pickup").parentElement.hidden=on;
  $("team").hidden=!on;
  $("single").hidden=on;
  $("trial").hidden=on || !current?.input.fit_minutes || !current.recommended || !!current.input.progress?.accepted || !!revisionContext;
  $("current-label").textContent=on?"当前任务":"当前模型";
  $("model-name").textContent=on?"多零件协作":$("file").files[0]?.name || "内置展示支架";
  if(!on) updateSchool();
}

function message(text,err=false){
  teamField("status").textContent=text;
  teamField("status").className=err?"error":"micro";
}
function lock(on){
  working=on;
  for(const el of document.querySelectorAll("#team button,#team input,#team textarea,#team select,#try-fit,#use-own,#team-demo,#team-own,#upload-all")) el.disabled=on||el.dataset.frozen==="1";
  if(!on){
    for(const letter of ["a","b"]) teamField("wait_"+letter).disabled=teamField("off_"+letter).checked;
    teamField("ask").disabled=$("brief-controls").hidden;
    teamField("add").disabled=parts.length>=5;
  }
}
function invalidate(){
  dropTrial();
  teamPlan=null;
  teamField("draft").replaceChildren();
  $("live-list")?.remove();
  teamField("result").hidden=true;
  schoolPlan=null;
  $("campus-export").disabled=true;
  $("campus-options").replaceChildren();
  $("campus-freshness").textContent="清单已变，请重新规划或读取学校数据。";
  message("清单有改动，点击计算按钮重新排程。");
  for(const letter of ["a","b"]) teamField("wait_"+letter).disabled=teamField("off_"+letter).checked;
}

const filePartName=file=>file.name.slice(0,-4).slice(0,80)||"零件";
function rows(){
  const list=teamField("list");
  list.replaceChildren();
  parts.forEach((part,i)=>{
    const row=make("div","","part-line");
    function field(key,title,type){
      const label=make("label",title,type==="checkbox"?"check":"");
      const c=make(type==="select"?"select":"input");
      if(type==="select"){
        for(const [value,text] of [["mm","毫米"],["cm","厘米"],["in","英寸"]]) c.add(new Option(text,value));
      } else c.type=type;
      c.id="team-"+key+"-"+(i+1);
      if(type==="checkbox"){c.checked=part[key];label.prepend(c)}
      else {
        if(type==="number"){c.min=1;c.max=16}
        c.maxLength=80;c.required=true;c.value=part[key];label.append(c);
      }
      c.addEventListener("input",()=>{
        if(key==="name")part.autoName=false;
        part[key]=type==="checkbox"?c.checked:type==="number"?c.valueAsNumber:c.value;
      });
      if(part.done&&part.received&&["qty","unit","done"].includes(key)){
        c.dataset.frozen="1";c.disabled=true;
      }
      row.append(label);
    }
    field("name",(i+1)+" 号零件","text"); field("qty",part.received&&!part.done?"余件":"件数","number");field("unit","单位","select");
    field("needed","开工必需","checkbox");field("done","已拿齐","checkbox");
    const remove=make("button","移除","quiet");
    remove.type="button";
    remove.onclick=()=>{activeSteps=[];parts.splice(i,1);clearTeamChat();rows();invalidate()};
    if(part.received){remove.dataset.frozen="1";remove.disabled=true;remove.textContent="已验 "+part.received;}
    row.append(remove);list.append(row);
  });
  teamField("add").disabled=parts.length>=5;
  teamField("story").textContent=demoTeam?
    "模拟交龙校内赛 · 4 小时后要验车。装配组等定位框和垫块，展示支架可以晚点拿。按下方样机状态和等待时间试算。":
    "开工前缺了它就没法装？勾选「开工必需」。一整类都拿到了？勾选「已拿齐」，起造会跳过这一类。";
  $("machine-options").open=demoTeam;
}

function settings(){
  const data={goal:teamChoice(),tasks:activeSteps,records:activeRecords};
  for(const k of numberFields) data[k]=teamField(k).value===""?null:teamField(k).valueAsNumber;
  for(const k of ["off_a","off_b","one_trip","support"]) data[k]=teamField(k).checked;
  return data;
}
async function calculate(){
  if(working || !teamField("form").reportValidity()) return;
  dropTrial();
  const opts=settings();
  if(!parts.length || (!opts.tasks.length&&!parts.some(p=>p.needed))) return message("请添加零件，并勾选开工必需件。",true);
  if(parts.some(p=>!p.name.trim())) return message("请填写零件名称。",true);
  if(parts.reduce((s,p)=>s+(p.done?0:p.file.size),0)>2.9*1024*1024) return message("待打文件总量超过 2.9 MiB，请精简网格。",true);
  if(parts.reduce((s,p)=>s+p.qty,0)>16)return message("清单总件数不能超过 16，请分批规划。",true);
  lock(true);
  teamPlan=null;schoolPlan=null;
  $("live-list")?.remove();
  teamField("result").hidden=true;
  message("正在逐件检查网格、调用切片器、比较加工顺序…");
  teamField("status").scrollIntoView({block:"center"});
  try{
    const plan=await computeTeam(parts,opts);
    teamPlan=plan;
    showTeam(plan);
    updateSchool();
    message("");
    teamField("result").scrollIntoView({block:"start"});
  }catch(e){message(e.message,true)}
  finally{lock(false)}
}
function comparisonFor(plan){
  return Object.keys(plan.waits).length===2?["逐件派单",plan.greedy]:["清单顺序",plan.baseline];
}
function showTeam(plan){
  const {best,baseline,fastest,minutes,budget,work,pickup}=plan;
  teamChat.record("当前排程",trialSummary(plan)+"\n"+JSON.stringify({零件:partSummary(parts),条件:settings(),结果:teamDigest(plan)},null,2));
  const out=teamField("result"), name=i=>parts[i-1].name;
  $("team").classList.remove("editing");
  out.hidden=false;
  out.replaceChildren();
  const inTime=best.on_time&&best.affordable;
  const head=make("h2");
  const [ref,against]=planComparison(plan);
  const gain=against.finish-best.finish;
  head.textContent=!best.affordable?"预算不足，还差 ¥"+decimal(best.cost-budget):
    !best.on_time?"样机预计晚 "+(best.finish-minutes)+" 分钟":
    !best.batches.length?"零件已拿齐，剩余工时 "+best.finish+" 分钟":
    gain>0?(ref==="清单顺序"?"调整打印顺序，提前 "+gain+" 分钟完工":"比「"+ref+"」早 "+gain+" 分钟完工"):"预计 "+best.finish+" 分钟完成打印和装配";
  out.append(make("div",(demoTeam?"交龙校内赛":"我的零件")+"　/　样机估算 · 限时 "+minutes+" 分钟 · "+supportMode(plan.support),"case-name"),head);
  const stats=make("div","","plan-metrics");
  for(const [title,val] of [["装配开工",best.kit+" 分"],["全部取齐",best.full+" 分"],["全队完工",best.finish+" 分"],["样机估价","¥"+decimal(best.cost)]]){
    const tile=make("div");tile.append(make("small",title),make("strong",val));stats.append(tile);
  }
  const detailed=!!plan.tasks.length;
  out.append(make("p",whyThisPlan(plan,parts),"case-desc"));
  out.append(stats);
  for(const warning of plan.stats.warnings) out.append(make("p",warning,"error"));
  const clockAt=n=>campusClock.format(new Date(Date.parse(plan.generated_at)+n*60000)).slice(0,-3);
  const clockLine=make("p","假设打完即可取件　"+clockAt(best.kit)+" 开工　·　"+clockAt(best.full)+" 取齐　·　"+clockAt(best.finish)+" 完成","micro");
  const compare=(v,subject)=>subject+(v===0?"不变":(v>0?"提前 ":"推迟 ")+Math.abs(v)+" 分钟");
  const lead=make("p","","lead");
  const summary=[];
  if(!best.affordable) summary.push("最低还差 "+(best.cost-budget).toFixed(2)+" 元预算。");
  if(!best.on_time) summary.push("按当前预算选择的方案晚 "+(best.finish-minutes)+" 分钟。");
  if(best.batches.length){
    const first=best.batches.filter(b=>parts[b.part-1].needed).sort((a,b)=>a.end-b.end);
    if(plan.one_trip)summary.push("仅取一次，请待全部打完后取齐。");
    else if(first.length) summary.push("先取 "+first.map(b=>name(b.part)+" × "+parts[b.part-1].qty).join("、")+"。");
    summary.push("与各机按清单顺序打印相比，"+compare(baseline.kit-best.kit,"开工")+ "，"+compare(baseline.finish-best.finish,"完成时间")+"。");
    const delta=best.cost-baseline.cost;
    summary.push(Math.abs(delta)<0.005?"费用相同。":"费用"+(delta<0?"少 ":"多 ")+"¥"+decimal(Math.abs(delta))+"。");
    if(best.full>best.kit && work) summary.push("装配和等余件可重叠 "+Math.min(work,best.full-best.kit)+" 分钟。");
  }else summary.push("不用再下打印单。");
  if(inTime) summary.push("不计闭馆等待，余 "+(minutes-best.finish)+" 分钟。");
  const kit=best.batches.filter(b=>parts[b.part-1].needed);
  const firstNames=kit.map(b=>name(b.part)+" × "+parts[b.part-1].qty).join("、");
  const when=plan.ready_now?"必需件已经拿齐，现在就可以装配。":plan.one_trip?"所有零件一起取，第 "+best.kit+" 分钟开始装配。":
    firstNames?"先取 "+firstNames+"，第 "+best.kit+" 分钟开工。":"按排程取件。";
  const rest=best.batches.filter(b=>!parts[b.part-1].needed).map(b=>name(b.part)).join("、");
  lead.append(make("strong",when),make("span",(!plan.one_trip&&best.full>best.kit&&work?"等"+rest+"时可装配 "+Math.min(work,best.full-best.kit)+" 分钟。":"")+
     "校内交付时间以顶部时段核对为准。"));
  if(detailed){
    summary.splice(0,summary.length,...best.steps.map((t,i)=>stepText(t,i,parts)));
    lead.replaceChildren(make("strong","按工序安排 · 可并行的步骤需有人手"),...summary.map(t=>make("span",t)));
  }
  if(detailed)out.append(lead);
  const more=make("details","","more-plan");
  more.append(make("summary","查看每台机器的打印顺序和方案对比"),clockLine,make("p",summary.join(" ")));
  out.append(more);
  const routeLines=[];
  function fileLabel(batch){
    const {name,file,qty,unit}=parts[batch.part-1];
    return name+" × "+qty+"（"+file.name+"，"+unit+"，SHA-256 "+batch.measurement.sha256.slice(0,12)+"）";
  }
  const table=make("table","","team-table");
  const header=table.createTHead().insertRow();
  for(const t of ["计划","开工","取齐","完成","估算费用"]) header.append(make("th",t));
  const body=table.createTBody();
  for(const [title,r] of [["本次推荐",best],["逐件派单",plan.greedy],["清单顺序",baseline],["最快取齐",fastest]]){
    const row=body.insertRow();
    for(const v of [title,r.kit+" 分",r.full+" 分",r.finish+" 分","¥"+decimal(r.cost)]) row.insertCell().textContent=v;
  }
  out.append(table,make("small","四种方案共用设备、等待和预算。按等待上界展示。全队完工取全部到手和装配完成中较晚的时刻。"));
  const max=Math.max(1,best.finish);
  function timeline(label,blocks,cls){
    const entry=make("div","","team-bar"),track=make("div");
    for(const b of blocks){
      const bar=make("b",b.part?String(b.part):"装配",cls||(parts[b.part-1].needed?"need":""));
      bar.style.left=b.start/max*100+"%";
      bar.style.width=(b.end-b.start)/max*100+"%";
      bar.title=(b.part?name(b.part):"装配")+" · "+b.start+"–"+b.end+" 分钟";
      track.append(bar);
    }
    entry.append(make("span",label),track);out.append(entry);
  }
  const ol=make("ol");
  for(const id of ["small","large"]){
    const batch=best.batches.filter(b=>b.device===id);
    if(!batch.length) continue;
    timeline("样机 "+labelOf(id),batch);
    for(const b of batch){
      const line="样机 "+labelOf(id)+" · "+b.part+" 号 "+fileLabel(b)+
        "　"+b.loads.length+" 盘，旋转 "+b.measurement.angle+"°，预计第 "+b.earliest+"–"+b.end+" 分钟打完，¥"+decimal(b.cost);
      routeLines.push(line);ol.append(make("li",line));
    }
  }
  if(work&&!detailed) timeline("装配组",[{start:best.kit,end:best.kit+work}],"assembly");
  out.append(ol);
  for(const [device,wait] of Object.entries(detailed?{}:plan.waits)){
    const batches=best.batches.filter(b=>b.device===device);
    if(!batches.length)continue;
    const spare=Math.min(...batches.map(b=>minutes-pickup-b.end-((parts[b.part-1].needed||plan.one_trip&&!plan.ready_now)?work:0)));
    const next="样机 "+labelOf(device)+" · "+(spare>=0?
      "若等候超过 "+(wait[1]+spare)+" 分钟，这份排法就会超时。当前最多还能多等 "+spare+" 分钟。":
      "按此顺序，至少要追回 "+(-spare)+" 分钟。");
    out.append(make("p",next,"progress-reading"));routeLines.push(next);
  }
  const sites=make("p",best.batches.length?"正在按预计打完时间核对学校取件窗口…":"本次无需取件。","micro");
  sites.id="team-sites";
  const campusPanel=make("div","","team-pickup");
  campusPanel.append(sites,Object.assign(make("a","查看取件安排 →"),{href:"#campus-live-title"}));
  stats.after(campusPanel);
  out.append(make("small",plan.source+"。同种零件同机连续打，换盘 5 分钟。"+(plan.one_trip?"全部打完后取一次":"队友可分批取件")+"，每次路程 "+pickup+" 分钟。学校地点单数与样机等待分开显示。"));
  const details=make("details");
  details.append(make("summary","查看 "+plan.checked+" 种排法的比较依据 · 新切片 "+plan.stats.fresh+" 次，复用 "+plan.stats.cached+" 次"));
  for(const [title,r] of [["本次推荐",best],["逐件派单",plan.greedy],["清单顺序",baseline],["最快取齐",fastest]]){
    details.append(make("p",title+"　"+r.batches.map(b=>labelOf(b.device)+" / "+name(b.part)).join(" → ")));
  }
  details.append(make("small","预算内先减少超时，再按所选目标排序。清单顺序允许分机但各机保持原顺序。最快取齐仅优化最后一件到手时间。"));
  out.append(details);
  const actions=make("div","","team-actions"), save=make("button","下载队友分工单","primary"),audit=make("button","导出比较记录","secondary");
  const list=parts.map(({file,autoName,...row})=>({...row,filename:file.name}));
  save.onclick=()=>download(["起造 · 队伍加工清单",plan.generated_at,plan.source,"切片工艺  "+supportMode(plan.support),...plan.stats.warnings,
    ...summary,sites.innerText,"意向取件点："+($("campus-site").value||"待确认"),
    ...routeLines,"开工上界 "+best.kit+" 分钟，取齐上界 "+best.full+" 分钟，预计完成 "+best.finish+" 分钟，合计 ¥"+decimal(best.cost),
    plan.one_trip?"请与工坊确认等待、一次取齐时间和实际报价。":"请与工坊确认等待、能否分批取件和实际报价。"].join("\r\n"),"text/plain;charset=utf-8","起造-队伍分工单.txt");
  audit.onclick=()=>download(JSON.stringify({parts:list,plan,journal,school:schoolPlan,selected_site:$("campus-site").value||null},null,2),"application/json","起造-多零件排程.json");
  const revise=make("button","问起造或反馈试装","secondary"),change=make("button","改清单和排队时间","quiet");
  revise.onclick=()=>{teamField("text").scrollIntoView({block:"center"});teamField("text").focus({preventScroll:true})};
  change.onclick=()=>{$("team").classList.add("editing");$("team").scrollIntoView({block:"start"})};
  while(more.nextSibling) more.append(more.nextSibling);
  if(!detailed)more.prepend(lead);
  more.append(audit);
  change.textContent="修改清单和排队时间";
  actions.append(save,change,revise);
  out.append(actions);
  smartActions(out,plan);
  deliveryTools(out,plan);
  const compact=make("section","","priority");
  head.before(compact);
  compact.append(head,...out.querySelectorAll(":scope > .case-desc,:scope > .dispatch-note"),stats);
  compact.after(campusPanel);
  campusPanel.after(out.querySelector(".dispatch-bar"));
  const next=smartButton("调整条件",()=>change.click(),"quiet");
  const actionsTop=make("span","","edit-actions");
  const share=smartButton("复制分工",async()=>{
    if(teamPlan!==plan)return;
    const list=[demoTeam?"交龙案例 · 模拟计划":"起造 · 打印计划"];
    for(const k of Object.keys(plan.waits)){
      const batches=best.batches.filter(b=>b.device===k);
      if(batches.length)list.push("样机 "+labelOf(k)+"　"+batches.map(fileLabel).join(" → "));
    }
    list.push(whyThisPlan(plan,parts),trialSummary(plan),sites.innerText);
    const text=list.join("\n");
    try{await navigator.clipboard.writeText(text);share.textContent="已复制";setTimeout(()=>share.textContent="复制分工",1800)}
    catch{
      const pane=make("dialog","","copy-plan"),field=make("textarea");
      field.value=text;field.readOnly=true;field.rows=12;field.setAttribute("aria-label","队伍分工");
      pane.append(make("h3","选中下方文字复制"),field,smartButton("关闭",()=>pane.close()));
      pane.onclose=()=>pane.remove();document.body.append(pane);pane.showModal();field.select();
    }
  },"quiet");
  actionsTop.append(next,share);
  out.querySelector(".case-name").append(actionsTop);
  const ready=$("team-chat").querySelectorAll("[data-chat]");
  const only=plan.one_trip;
  ready[2].textContent=only?"能分两次取呢？":"只能取一次呢？";
  ready[2].dataset.chat=only?"如果允许分批取件，能早多少？请先试算。":"如果只能一次取齐呢？请先试算。";
  const longWait=plan.waits.large?.[0]===120&&plan.waits.large[1]===120;
  ready[1].textContent=longWait?"B 只等 20 分钟呢？":plan.waits.large?"B 要等两小时呢？":"B 恢复了呢？";
  ready[1].dataset.chat=longWait?"假如 B 只需等 20 分钟，先试算看看。":plan.waits.large?"假如 B 要等 120 分钟，先试算看看。":"假如 B 恢复接单，还要等 20 分钟，和现在比能早多少？先试算。";
}

function earliestSite(planned){
  return planned.sites.filter(s=>s.impact).sort((a,b)=>b.impact.margin-a.impact.margin)[0];
}
function campusOutcome(s){
  return s?"按 "+s.name+" 开放时段，最早 "+dayTime(s.impact.finish_at)+" 全队完成，"+
    (s.impact.margin<0?"超时 "+(-s.impact.margin)+" 分钟":"余 "+s.impact.margin+" 分钟"):"还需确认可用地点与时段";
}
function showTeamSites(planned,invalid){
  const target=$("team-sites");
  if(!target || !teamPlan?.best.batches.length)return;
  if(!planned){target.textContent=invalid||"请刷新学校数据，再核对取件窗口。";return}
  const checks=planned.sites.map(s=>{
    const state=!s.matches_color?"无此颜色":s.windows.some(w=>w.status==="verify")?"需核对校历":
      !s.eligible_to_check?"赶不上取件":"有取件窗口";
    return s.name+" 排队 "+(s.queue_count??"未知")+" 单 · "+state;
  });
  const first=earliestSite(planned);
  const heading=first?(first.impact.margin<0?"按工坊时段，预计赶不上":"按工坊时段，预计来得及")+" · "+first.name:"暂时无法判断校内交付时间";
  target.title=checks.join(" / ");
  target.parentElement.classList.toggle("missed",!!first&&first.impact.margin<0);
  target.replaceChildren(make("strong",heading));
  if(first){
    const t=first.impact;
    const steps=make("span","","handoff-time");
    const events=[];
    if(!teamPlan.tasks.length&&teamPlan.best.kit<teamPlan.best.full&&!teamPlan.ready_now)events.push(["首批到手",t.kit_at]);
    events.push(["全部取齐",t.full_at],["全队完成",t.finish_at]);
    for(const [what,at] of events){
      const step=make("span");
      step.append(make("small",what),make("b",dayTime(at)));steps.append(step);
    }
    target.append(steps);
  }
  target.append(make("span",(first?(first.impact.margin<0?"预计晚 ":"预计还剩 ")+Math.abs(first.impact.margin)+" 分钟。":"")+"按样机工时推算，排队单数不折算为分钟，实际排队请向工坊确认。"));
}

function demoSettings(){
  const dual=$("two-case").getAttribute("aria-pressed")==="true";
  const rush=$("rush-case").getAttribute("aria-pressed")==="true";
  return {off_b:!dual&&!rush,wait_a:rush?120:null,wait_b:rush?120:dual?20:null,one_trip:$("only-once").checked};
}
let exampleFiles;
async function demoParts(){
  if(!exampleFiles)exampleFiles=Promise.all(["sample","frame-opening-9mm","spacer"].map(async key=>{
    const resp=await fetch("/"+key+".stl");
    if(!resp.ok) throw Error("示例文件加载失败，请重试。");
    const file=new File([await resp.blob()],key+".stl");
    sampleFiles.add(file);
    return file;
  })).catch(e=>{exampleFiles=null;throw e});
  return (await exampleFiles).map((file,i)=>({file,name:["展示支架","定位框","垫块"][i],unit:"mm",qty:2,done:false,needed:i>0}));
}
async function demo(){
  if(working) return;
  clearTeamChat();
  teamMode(true);lock(true);
  activeSteps=[];
  teamField("form").reset();
  syncCalibration();
  teamPlan=null;
  journal=[];
  for(const [key,value] of Object.entries(demoSettings())){
    if(typeof value==="boolean")teamField(key).checked=value;
    else teamField(key).value=value??"";
  }
  teamField("text").value="";
  $("live-list")?.remove();
  teamField("result").hidden=true;
  teamField("draft").replaceChildren();
  message("正在载入 3 份模型…");
  try{
    parts=await demoParts();
    demoTeam=true;
    rows();
  }catch(error){message(error.message,true);return}
  finally{lock(false)}
  await calculate();
}

teamField("demo").onclick=demo;
teamField("own").onclick=()=>{teamField("files").dataset.mode="replace";teamField("files").click()};
teamField("add").onclick=()=>{teamField("files").dataset.mode="add";teamField("files").click()};
teamField("files").onchange=event=>{
  const input=event.target,files=[...input.files],add=input.dataset.mode==="add";
  input.value="";
  if(!files.length)return;
  teamMode(true);
  $("team").scrollIntoView({block:"start"});
  if(files.length+(add?parts.length:0)>5 || files.some(f=>!f.name.toLowerCase().endsWith(".stl")||f.size>2*1024*1024)){
    message("请选 1–5 份 STL，单份不超过 2 MiB。",true);
    teamField("status").scrollIntoView({block:"center"});return;
  }
  activeSteps=[];
  if(!add){journal=[];parts=[];teamField("form").reset();syncCalibration();teamField("text").value=""}
  clearTeamChat();
  demoTeam=false;
  teamPlan=null;
  for(const file of files) parts.push({file,name:filePartName(file),autoName:true,unit:"mm",qty:1,done:false,needed:parts.length===0});
  rows();invalidate();lock(false);
};
teamField("back").onclick=()=>{teamMode(false);$("single").scrollIntoView({block:"start"})};
$("resume-team").onclick=()=>{
  if(working||busy)return;
  teamMode(true);updateSchool();
  (teamPlan?teamField("result"):$("team")).scrollIntoView({block:"start"});
};
for(const id of ["try-fit","use-own"]) $(id).addEventListener("click",()=>{if(!$("team").hidden)teamMode(false)},true);
for(const id of ["demo","own"]) teamField(id).addEventListener("click",e=>{
  if(busy){e.stopImmediatePropagation();status("请等待当前规划结束。")}
},true);
teamField("form").oninput=invalidate;
teamField("form").onsubmit=e=>{e.preventDefault();calculate()};
const teamChat=conversationLog("team-log");
let pending=null;
const goals={full:"优先拿齐全部零件",finish:"尽早完成联调",cost:"预算优先",kit:"装配组先开工"};
const changeLabels={support:"自动支撑",one_trip:"只能一次取齐",minutes:"剩余分钟",work:"装配分钟",budget:"剩余预算（元）",pickup:"取件分钟",
  wait_a:"A 等待分钟",wait_b:"B 等待分钟",off_a:"A 停用",off_b:"B 停用",goal:"优先目标"};

function dropTrial(){
  pending=null;
  teamField("draft").replaceChildren();
  teamField("replacement").hidden=true;
  teamField("new-file").value="";
  teamField("new-confirm").checked=false;
}
function clearTeamChat(){
  teamChat.clear();
  dropTrial();
  teamField("text").value="";
}
teamField("clear").onclick=clearTeamChat;
chatEnter("team-text","team-ask");
function teamDigest(plan){
  if(!plan)return null;
  const summarize=r=>({装配开工:r.kit,零件全部取齐:r.full,整队任务完成:r.finish,费用:r.cost,
    加工顺序:r.batches.map(b=>labelOf(b.device)+"打"+b.part+"号，第"+b.end+"分钟打完")});
  const r=plan.best,prior=plan.baseline;
  const cmp=(a,b)=>a===b?"时间不变":(a<b?"提前":"延后")+Math.abs(a-b)+"分钟";
  return {本次推荐:summarize(r),清单顺序:summarize(prior),
    相对清单顺序:"装配开工"+cmp(r.kit,prior.kit)+"，零件取齐"+cmp(r.full,prior.full)+
      "，整队完成"+cmp(r.finish,prior.finish)+"。",
    实际工序:r.steps,完成条件:plan.tasks.length?"工序全部完成且零件取齐":plan.one_trip?"未取的件全部打完后一次取齐，必需件已齐时可立即装配。":"零件全部取齐且装配联调结束。装配可与余件打印重叠。",
    队列等待分钟:plan.waits,截止分钟:plan.minutes,预算内:r.affordable,仅样机工期达标未计闭馆:r.on_time};
}
function partSummary(list){
  return list.map(({qty,done,needed,unit},i)=>({id:i+1,qty,done,needed,unit}));
}
function teamContext(){
  const ctx={recent:teamChat.recent(),current:{settings:settings(),items:partSummary(parts),plan:teamDigest(teamPlan)}};
  if(pending)ctx.trial={settings:{...pending.opts},items:partSummary(pending.list),plan:teamDigest(pending.plan),
    相比原计划:teamPlan?deltaText(pending.plan.best,teamPlan.best):null,revision:pending.note,试算取件:pending.campus};
  if(schoolPlan && schoolTaskKey===JSON.stringify(schoolFields())){
    ctx.campus={read:schoolPlan.snapshot_at,material:schoolPlan.material,color:schoolPlan.color,
      sites:schoolPlan.sites.map(s=>({name:s.name,queue:s.queue_count,color:s.matches_color,
        address:s.address,按开放时段推演:s.impact,windows:s.windows.map(w=>[w.label,w.status,w.from,w.to,w.next_from])}))};
  }
  for(const block of [ctx.current,ctx.trial])if(block)delete block.settings.records;
  return ctx;
}

async function computeTeam(list,opts,preview=false){
  if(list.reduce((sum,p)=>sum+p.qty,0)>16)throw Error("合计超过 16 件，请分批规划。");
  if(list.reduce((sum,p)=>sum+(p.done?0:p.file.size),0)>2.9*1024*1024)throw Error("待打文件合计超过 2.9 MiB。");
  const items=await Promise.all(list.map(async({file,qty,unit,done,needed})=>({
    qty,unit,done,needed,stl:done?null:await toBase64(file)
  })));
  const plan=await post("/api/team",{...opts,items},preview);
  if(!plan.audit?.verified)throw Error("未取得独立复核结果，请刷新后重算。");
  return plan;
}

function makeTrial(changes){
  const list=(pending?.list||parts).map(p=>({...p}));
  const opts={...(pending?.opts||settings())};
  for(const [k,v] of Object.entries(changes)){
    if(k==="tasks"||k==="records")opts[k]=v;
    else if(k==="needed") list.forEach((p,i)=>p.needed=v.includes(i+1));
    else if(k==="done") v.forEach(i=>list[i-1].done=true);
    else if(k==="quantities") for(const [id,qty] of Object.entries(v)){
      const item=list[Number(id)-1];
      if(item.received&&item.done)throw Error("已验收的品类已锁定，追加请另建任务。");
      item.qty=qty;
    }
    else if(Object.hasOwn(changeLabels,k)) opts[k]=v;
  }
  if(Object.hasOwn(changes,"support")&&opts.support!==(pending?.opts.support??settings().support)){
    opts.records=recordsBySupport[opts.support].slice();
  }
  if(Object.hasOwn(changes,"work")&&!changes.tasks)opts.tasks=[];
  return {list,opts,note:pending?.note||"",event:pending?.event};
}
function differences(trial){
  const diff=[],old=settings();
  if(JSON.stringify(old.tasks)!==JSON.stringify(trial.opts.tasks))diff.push(trial.opts.tasks.length?"按工序排程":"恢复单段装配");
  if(JSON.stringify(old.records)!==JSON.stringify(trial.opts.records))diff.push("校准样本 "+trial.opts.records.length+" 条");
  const show=x=>typeof x==="boolean"?(x?"是":"否"):(goals[x]??x??"默认");
  for(const [key,label] of Object.entries(changeLabels)){
    if(old[key]===trial.opts[key])continue;
    if(key==="support")diff.push(supportMode(old.support)+" → "+supportMode(trial.opts.support));
    else if(key==="one_trip")diff.push(trial.opts[key]?"可分批取件 → 一次取齐":"一次取齐 → 可分批取件");
    else if(key.startsWith("off_"))diff.push("样机 "+key.slice(-1).toUpperCase()+(trial.opts[key]?" 停用":" 恢复接单"));
    else diff.push(label+" "+show(old[key])+" → "+show(trial.opts[key]));
  }
  trial.list.forEach((p,i)=>{
    const a=parts[i];
    if((p.received||0)>(a.received||0))diff.push(p.name+" 累计验收 "+p.received+" 件");
    if(a.done!==p.done)diff.push(p.name+(p.done?" 已拿齐":" 重新排程"));
    if(a.needed!==p.needed)diff.push(p.name+(p.needed?" 改为必需":" 可延后"));
    if(a.qty!==p.qty)diff.push(p.name+" "+a.qty+" → "+p.qty+" 件");
    if(p.file!==a.file)diff.push(a.name+" 换为 "+p.file.name+"（"+p.unit+"）");
  });
  return diff;
}
function trialSummary(plan){
  const r=plan.best;
  const margin=plan.minutes-r.finish;
  return (plan.one_trip?"一次取齐":"可分批取件")+" · "+supportMode(plan.support)+"。每趟取件 "+plan.pickup+" 分钟，不计闭馆等待。第 "+r.kit+" 分钟开工，第 "+r.full+" 分钟取齐，第 "+r.finish+" 分钟完成，估算 ¥"+decimal(r.cost)+
    "。样机工期"+(margin<0?"超时 "+(-margin)+" 分钟。":"余量 "+margin+" 分钟。")+
    (r.affordable?"":"超预算 ¥"+decimal(r.cost-plan.budget)+"。");
}
function deltaText(r,base){
  if(!base)return "";
  const min=base.finish-r.finish,cost=r.cost-base.cost;
  return (min===0?"完成时间相同":(min>0?"早 ":"晚 ")+Math.abs(min)+" 分钟")+
    (Math.abs(cost)<0.005?"，费用相同。":(cost>0?"，多花 ¥":"，少花 ¥")+decimal(Math.abs(cost))+"。");
}
function renderTrial(){
  const draft=teamField("draft");
  draft.replaceChildren();
  if(!pending)return;
  const preview=pending;
  const {best,minutes,waits,pickup}=preview.plan;
  const margin=minutes-best.finish;
  const verdict=margin<0?"超时 "+(-margin)+" 分钟":margin?"还剩 "+margin+" 分钟":"刚好赶上";
  const changes=differences(preview);
  draft.append(make("small","本次试算 · 原计划未变"),
    make("strong","按样机估算，"+verdict,margin<0?"trial-verdict late":"trial-verdict"),
    make("p",changes.join("，")||"与当前条件一致"));
  const machines=Object.entries(waits).filter(([id])=>!preview.opts["off_"+labelOf(id).toLowerCase()])
    .map(([id,[a,b]])=>labelOf(id)+" 等 "+(a===b?a:a+"–"+b)+" 分");
  draft.append(make("small",[supportMode(preview.plan.support),...machines,"每趟取件 "+pickup+" 分",preview.plan.one_trip?"一次取齐":"分批可取"].join(" · ")));
  if(teamPlan){
    const elapsed=preview.event?.elapsed||0;
    const old=teamPlan.best,after=preview.plan.best;
    const grid=make("div","","diff-cards");
    for(const [label,before,next] of [["取齐",old.full,after.full],["全队完工",old.finish,after.finish]]){
      const cell=make("div"),v=next+elapsed-before;
      cell.append(make("small",label+" · "+(v===0?"不变":(v>0?"晚 ":"早 ")+Math.abs(v)+" 分")),make("strong",before+" → "+(next+elapsed)+" 分"));
      grid.append(cell);
    }
    draft.append(grid);
    if(elapsed)draft.append(make("small","上表从上次确认时算起，已计入过去的 "+elapsed+" 分钟。"));
  }
  if(preview.note)draft.append(make("p",preview.note));
  if(preview.campus)draft.append(make("strong",preview.campus));
  draft.append(make("p","第 "+best.kit+" 分钟可开工 · 预计 ¥"+decimal(best.cost)+(best.affordable?"":" · 超预算 ¥"+decimal(best.cost-preview.plan.budget))));
  for(const warning of preview.plan.stats.warnings)draft.append(make("p",warning,"error"));
  for(const [i,t] of preview.plan.best.steps.entries())draft.append(make("p",stepText(t,i,preview.list)));
  if(preview.plan.tasks.length)draft.append(make("small","分步工时替代原装配时长。并行步骤假设有独立人手。"));
  const apply=make("button","确认变更并重算","primary"),discard=make("button","保留原计划","quiet");
  apply.id="team-apply";discard.id="team-discard";
  apply.onclick=async()=>{
    if(working||pending!==preview)return;
    lock(true);
    try{
      const plan=await computeTeam(preview.list,preview.opts);
      if(JSON.stringify(plan.best)!==JSON.stringify(preview.plan.best)){
        await previewTeam(preview);
        teamChat.add("assistant","切片或排程结果有变化，请核对新试算后再确认。","排程工具");
        return;
      }
      if(preview.event){
        const event={...preview.event,time:plan.generated_at};
        event.note+="。"+differencesBefore;
        journal.push(event);
        teamChat.record("已确认恢复",event.note);
      }
      parts=preview.list;
      if(parts.some(p=>!sampleFiles.has(p.file)))demoTeam=false;
      for(const [key,value] of Object.entries(preview.opts)){
        if(key==="tasks"){activeSteps=value;continue}
        if(key==="records"){recordsBySupport[preview.opts.support]=value;continue}
        if(key.startsWith("off_")||key==="one_trip"||key==="support") teamField(key).checked=value;
        else teamField(key).value=value??"";
      }
      syncCalibration();
      teamChat.add("assistant","已采用："+differencesBefore+"。"+trialSummary(plan),"排程工具");
      dropTrial();
      rows();teamPlan=plan;
      showTeam(plan);updateSchool();message("");
      teamField("result").scrollIntoView({block:"start"});
    }catch(e){teamChat.add("assistant","未采用变更，原计划保留。"+e.message,"排程工具")}
    finally{lock(false)}
  };
  const differencesBefore=differences(preview).join("，");
  discard.onclick=()=>{dropTrial();teamChat.add("assistant","已取消试算，保留原计划。","排程工具")};
  draft.append(apply,discard);
}
async function previewTeam(trial){
  if(!differences(trial).length){
    dropTrial();teamChat.add("assistant",(trial.opts.one_trip?"一次取齐":"可分批取件")+"。条件与当前清单相同，保留现有计划。","排程工具");return;
  }
  const previous=pending?.plan;
  trial.plan=await computeTeam(trial.list,trial.opts);
  if(trial.plan.best.batches.length){
    const fields=teamSchoolFields(trial.list,trial.plan);
    try{
      const check=await post("/api/campus",{...schoolRequest(fields),
        deadline_anchor:trial.plan.generated_at,pickup_minutes:Math.max(1,trial.plan.pickup)});
      trial.campus=check.material+" · "+check.color.split("（")[0]+"　"+campusOutcome(earliestSite(check));
    }catch{
      trial.campus="暂未核对校园开放时间，采用后请刷新取件安排。";
    }
  }
  const r=trial.plan.best;
  const order=r.batches.map(b=>labelOf(b.device)+" 打"+trial.list[b.part-1].name).join("，");
  const sentence=(trial.event?trial.note+"。\n":"")+trialSummary(trial.plan)+(teamPlan&&!trial.event?" 和已确认方案比，"+deltaText(r,teamPlan.best):"")+
    (previous?" 和上次试算比，"+deltaText(r,previous.best):"")+(order?"\n"+order+"。":"");
  pending=trial;
  teamChat.record("未采用的试算",JSON.stringify({变更:differences(trial),换版:trial.note,排程:teamDigest(trial.plan),校内核对:trial.campus},null,2));
  teamChat.add("assistant",sentence,trial.model?trial.model+" · 排程试算":"换版试算");
  renderTrial();
  teamField("draft").scrollIntoView({block:"nearest"});
}

function targetChanged(){
  const i=Number(teamField("target").value)-1;
  const p=(pending?.list||parts)[i];
  if(!p)return;
  const opts=pending?.opts||settings();
  const count=teamField("new-count");
  count.value=p.qty;
  const choices=$("replacement-goal");
  const other=(pending?.list||parts).reduce((n,row,k)=>n+(k===i||row.done?0:row.qty),0);
  choices.replaceChildren(make("strong","如果首件报废，余件还没开打"));
  function choose(n){
    count.value=n;
    teamField("new-confirm").checked=false;
    for(const el of choices.querySelectorAll("button"))el.setAttribute("aria-pressed",String(+el.value===Number(n)));
  }
  for(const [n,title] of [[p.qty,"补足合格件"],[p.qty-1,"不补首件"]]){
    if(n<1)continue;
    const btn=smartButton(title+" · 本款 "+n+" 件，共打 "+(other+n)+" 件",()=>choose(n));
    btn.value=n;choices.append(btn);
  }
  count.oninput=()=>choose(count.value);
  choose(p.qty);
  teamField("new-unit").value=p.unit;
  teamField("new-budget").value=opts.budget;
  teamField("new-minutes").value=opts.minutes;
  teamField("new-file").value="";
  teamField("new-example").hidden=!sampleFiles.has(p.file)||p.file.name!=="frame-opening-9mm.stl";
  teamField("new-confirm").checked=false;
}
function replacement(index){
  if(pending?.event){teamChat.add("assistant","请先确认现场进度或保留原计划。");return}
  const select=teamField("target");
  select.replaceChildren(...parts.map((p,i)=>new Option((i+1)+" 号 · "+p.name,String(i+1))));
  select.value=String(index||1);targetChanged();
  teamField("replacement").hidden=false;
  teamField("replacement").scrollIntoView({block:"center"});
}
teamField("target").onchange=targetChanged;
teamField("revise").onclick=()=>{if(parts.length)replacement(demoTeam&&parts[1]?.name==="定位框"?2:1)};
teamField("new-cancel").onclick=()=>{teamField("replacement").hidden=true;renderTrial()};
teamField("new-example").onclick=async()=>{
  lock(true);
  try{await loadFrame(11,teamField("new-file"));teamField("new-unit").value="mm"}
  catch(e){teamChat.add("assistant",e.message,"文件预检")}
  finally{lock(false)}
};
teamField("new-preview").onclick=async()=>{
  if(working)return;
  lock(true);
  try{
    const i=Number(teamField("target").value)-1,trial=makeTrial({});
    const p=trial.list[i],file=teamField("new-file").files[0];
    if(p.done&&p.received)throw Error("该款已验收。追加需求请另建任务。");
    const qty=teamField("new-count").valueAsNumber,unit=teamField("new-unit").value;
    if(!file||!teamField("new-confirm").checked)throw Error("请上传新版，并确认余盘状态。");
    if(!Number.isInteger(qty)||qty<1||qty>16)throw Error("请填写 1–16 的待打数量。");
    const [original,stl]=await Promise.all([toBase64(parts[i].file),toBase64(file)]);
    const after=await post("/api/inspect",{stl,unit,previous_stl:original,previous_unit:parts[i].unit});
    if(after.same_as_previous)throw Error("与原版网格相同，请重新导出修改后的文件。");
    const openings=after.previous_opening && after.opening?
      "中心开口采样 "+after.previous_opening.min_mm+" → "+after.opening.min_mm+" mm，实际配合需试装。":
      "没有可直接比较的中心开口，请另行核对配合尺寸。";
    trial.note=p.name+" · "+openings;
    if(p.autoName)p.name=filePartName(file);
    Object.assign(p,{file,qty,unit,done:false});
    trial.opts.budget=teamField("new-budget").valueAsNumber;
    trial.opts.minutes=teamField("new-minutes").valueAsNumber;
    await previewTeam(trial);
    teamField("replacement").hidden=true;
    teamField("draft").scrollIntoView({block:"center"});
  }catch(e){teamChat.add("assistant",e.message,"换版检查");teamField("log").scrollIntoView({block:"nearest"})}
  finally{lock(false)}
};
teamField("example").onclick=()=>{
  teamField("text").value="B 能接单了，还要等 20 分钟，离截止还有 180 分钟。现在优先尽快联调。";
};
for(const button of document.querySelectorAll("[data-chat]")) button.onclick=()=>{
  teamField("text").value=button.dataset.chat;
  teamField("ask").click();
};
teamField("ask").onclick=async()=>{
  if(working)return;
  if(pending?.event){teamChat.add("assistant","请先确认现场进度或保留原计划，再继续对话。");return}
  const text=teamField("text").value.trim();
  if(!text){teamField("text").focus();return}
  if(/(代填|填好|填写|生成|帮我填|准备).{0,10}(工艺|备注|申请|下单|表单|订单)/.test(text)&&teamPlan){
    teamField("text").value="";openOrder(true,text);return;
  }
  const dialog=teamContext(),draft=teamField("draft");
  teamChat.add("user",text);teamField("text").value="";
  lock(true);
  draft.textContent="正在结合这份计划分析…";
  try{
    const source=pending?.plan||teamPlan;
    const school=source?{...schoolRequest(teamSchoolFields(pending?.list||parts,source)),
      deadline_anchor:source.generated_at,pickup_minutes:Math.max(1,source.pickup)}:null;
    const data=await post("/api/team-draft",{names:parts.map(p=>p.name),text,dialog,school});
    teamChat.record("系统理解 · "+data.model,JSON.stringify(data,null,2));
    if(data.answer&&!Object.keys(data.changes).length&&!data.replace_part){
      const tag=data.check_pickup?(pending?" · 试算取件":" · 校园取件"):"";
      teamChat.add("assistant",data.answer,data.model+tag);
    }
    if(data.discard){dropTrial();teamChat.add("assistant","试算已取消。","排程工具");return}
    if(Object.keys(data.changes).length){
      draft.textContent="已识别变更，正在调用切片和排程工具试算…";
      await previewTeam({...makeTrial(data.changes),model:data.model});
    }else{
      renderTrial();
      if(!data.answer&&!data.replace_part)teamChat.add("assistant","请说一下你想调整的零件、时间或设备。",data.model);
    }
    if(data.replace_part){
      teamChat.add("assistant","准备为 "+data.replace_part+" 号"+parts[data.replace_part-1].name+
        "换版。请确认其余件尚未开打，上传新版并核对待打件数。其余品类保持原安排，确认后统一重算。",data.model+" · 换版");
      replacement(data.replace_part);
    }
  }catch(e){
    renderTrial();teamChat.add("assistant","未更改计划。"+e.message,"起造");
    teamField("text").value=text;
  }finally{lock(false)}
};
function teamReady(){
  teamField("demo").disabled=!slicerReady;
  teamField("own").disabled=false;
  teamField("ask").disabled=$("brief-controls").hidden;
  if($("brief-controls").hidden) teamField("hint").textContent="模型暂未配置，可直接编辑上方清单并重新计算。";
}
if(!$("job").inert) teamReady();
else new MutationObserver((_,observer)=>{if(!$("job").inert){observer.disconnect();teamReady()}}).observe($("job"),{attributes:true,attributeFilter:["inert"]});
