"use strict";
let parts=[], working=false, demoTeam=false, teamPlan=null;
const teamField=k=>$("team-"+k);
const numberFields=["minutes","work","budget","pickup","wait_a","wait_b"];
const teamChoice=()=>teamField("goal").value;
const labelOf=id=>id==="small"?"A":"B";

function teamSchoolFields(){
  const sum=list=>list.reduce((n,p)=>n+p.qty,0);
  const quantity=sum(parts), accepted=sum(parts.filter(p=>p.done));
  const needed=sum(parts.filter(p=>p.needed&&!p.done));
  const minutes=teamField("minutes").valueAsNumber;
  const kitDeadline=minutes-teamField("work").valueAsNumber;
  // Only the outstanding items count towards the next pickup.
  const due=needed===quantity-accepted && needed>0 ? kitDeadline : minutes;
  const ready_after=teamPlan?{"全量":Math.max(0,teamPlan.best.full-teamPlan.pickup),
    "首批":Math.max(0,teamPlan.best.kit-teamPlan.pickup)}:{};
  return {quantity,accepted,minutes:Math.max(1,due),ready_after,milestone:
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
  for(const el of document.querySelectorAll("#team button,#team input,#team textarea,#team select,#try-fit,#use-own,#team-demo,#team-own")) el.disabled=on;
  if(!on){
    for(const letter of ["a","b"]) teamField("wait_"+letter).disabled=teamField("off_"+letter).checked;
    teamField("ask").disabled=$("brief-controls").hidden;
    teamField("add").disabled=parts.length>=5;
  }
}
function invalidate(){
  teamPlan=null;
  teamField("draft").replaceChildren();
  teamField("result").hidden=true;
  schoolPlan=null;
  $("campus-export").disabled=true;
  $("campus-options").replaceChildren();
  $("campus-freshness").textContent="清单已变，请重新规划或读取学校数据。";
  message("清单有改动，点击比较按钮重新排程。");
  for(const letter of ["a","b"]) teamField("wait_"+letter).disabled=teamField("off_"+letter).checked;
}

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
        part[key]=type==="checkbox"?c.checked:type==="number"?c.valueAsNumber:c.value;
      });
      row.append(label);
    }
    field("name",(i+1)+" 号零件","text"); field("qty","件数","number");field("unit","单位","select");
    field("needed","开工必需","checkbox");field("done","已拿齐","checkbox");
    const remove=make("button","移除","quiet");
    remove.type="button";
    remove.onclick=()=>{parts.splice(i,1);rows();invalidate()};
    row.append(remove);list.append(row);
  });
  teamField("add").disabled=parts.length>=5;
  teamField("story").textContent=demoTeam?
    "模拟交龙校内赛 · 4 小时后要验车。装配组等定位框和垫块，展示支架可以晚点拿。先按只有 A 能接单来算。":
    "勾选开工前必须拿齐的品类，其余件可在装配期间打印。已拿齐的品类不再切片和计费。";
}

function settings(){
  const data={goal:teamChoice()};
  for(const k of numberFields) data[k]=teamField(k).value===""?null:teamField(k).valueAsNumber;
  for(const k of ["off_a","off_b"]) data[k]=teamField(k).checked;
  return data;
}
async function calculate(){
  if(working || !teamField("form").reportValidity()) return;
  const opts=settings();
  if(!parts.length || !parts.some(p=>p.needed)) return message("请添加零件，并勾选开工必需件。",true);
  if(parts.some(p=>!p.name.trim())) return message("请填写零件名称。",true);
  if(parts.reduce((s,p)=>s+(p.done?0:p.file.size),0)>2.9*1024*1024) return message("待打文件总量超过 2.9 MiB，请精简网格。",true);
  if(parts.reduce((s,p)=>s+p.qty,0)>16)return message("清单总件数不能超过 16，请分批规划。",true);
  lock(true);
  teamField("result").hidden=true;
  message("正在逐件检查网格、调用切片器、比较加工顺序…");
  teamField("status").scrollIntoView({block:"center"});
  try{
    const items=await Promise.all(parts.map(async({file,qty,unit,done,needed})=>({
      qty,unit,done,needed,stl:done?null:await toBase64(file)
    })));
    const plan=await post("/api/team",{...opts,items});
    teamPlan=plan;
    showTeam(plan);
    updateSchool();
    message("");
    teamField("result").scrollIntoView({block:"start"});
  }catch(e){message(e.message,true)}
  finally{lock(false)}
}
function showTeam(plan){
  const {best,baseline,fastest,minutes,budget,work,pickup}=plan;
  const out=teamField("result"), name=i=>parts[i-1].name;
  out.hidden=false;
  out.replaceChildren();
  const inTime=best.on_time&&best.affordable;
  const head=make("h2",!inTime?"当前方案超出限制":plan.ready_now?"必需件已拿齐，现在就能开工":
    "预计第 "+best.kit+" 分钟开工，第 "+best.finish+" 分钟完成");
  out.append(head);
  const clockAt=n=>campusClock.format(new Date(Date.parse(plan.generated_at)+n*60000)).slice(0,-3);
  out.append(make("p","按样机等待上界　"+clockAt(best.kit)+" 开工　·　"+clockAt(best.full)+" 取齐　·　"+clockAt(best.finish)+" 完成","micro"));
  const compare=(v,subject)=>subject+(v===0?"不变":(v>0?"提前 ":"推迟 ")+Math.abs(v)+" 分钟");
  const lead=make("p","","lead");
  const summary=[];
  if(!best.affordable) summary.push("最低还差 "+(best.cost-budget).toFixed(2)+" 元预算。");
  if(!best.on_time) summary.push("按当前预算选择的方案晚 "+(best.finish-minutes)+" 分钟。");
  if(best.batches.length){
    const first=best.batches.filter(b=>parts[b.part-1].needed).sort((a,b)=>a.end-b.end);
    if(first.length) summary.push("先取 "+first.map(b=>name(b.part)+" × "+parts[b.part-1].qty).join("、")+"。");
    summary.push("与各机按清单顺序打印相比，"+compare(baseline.kit-best.kit,"开工")+ "，"+compare(baseline.finish-best.finish,"完成时间")+"。");
    const delta=best.cost-baseline.cost;
    summary.push(Math.abs(delta)<0.005?"费用相同。":"费用"+(delta<0?"少 ":"多 ")+"¥"+decimal(Math.abs(delta))+"。");
    if(best.full>best.kit && work) summary.push("装配和等余件可重叠 "+Math.min(work,best.full-best.kit)+" 分钟。");
  }else summary.push("不用再下打印单。");
  if(inTime) summary.push("截止前还剩 "+(minutes-best.finish)+" 分钟。");
  lead.textContent=summary.join(" ");out.append(lead);
  const routeLines=[];
  const table=make("table","","team-table");
  const header=table.createTHead().insertRow();
  for(const t of ["计划","开工","取齐","完成","估算费用"]) header.append(make("th",t));
  const body=table.createTBody();
  for(const [title,r] of [["本次推荐",best],["清单顺序",baseline],["最快取齐",fastest]]){
    const row=body.insertRow();
    for(const v of [title,r.kit+" 分",r.full+" 分",r.finish+" 分","¥"+decimal(r.cost)]) row.insertCell().textContent=v;
  }
  out.append(table,make("small","三种方案共用设备、等待和预算。按等待上界展示。完成时间取“全部到手”和“必需件到手 ＋ 装配联调”中较晚的一个。"));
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
      const line="样机 "+labelOf(id)+" · "+b.part+" 号 "+name(b.part)+" × "+parts[b.part-1].qty+
        "　"+b.loads.length+" 盘，预计第 "+b.earliest+"–"+b.end+" 分钟打完，¥"+decimal(b.cost);
      routeLines.push(line);ol.append(make("li",line));
    }
  }
  if(work) timeline("装配组",[{start:best.kit,end:best.kit+work}],"assembly");
  out.append(ol);
  for(const [device,wait] of Object.entries(plan.waits)){
    const batches=best.batches.filter(b=>b.device===device);
    if(!batches.length)continue;
    const spare=Math.min(...batches.map(b=>minutes-pickup-b.end-(parts[b.part-1].needed?work:0)));
    const next="样机 "+labelOf(device)+" · "+(spare>=0?
      "若等候超过 "+(wait[1]+spare)+" 分钟，这份排法就会超时。当前最多还能多等 "+spare+" 分钟。":
      "按此顺序，至少要追回 "+(-spare)+" 分钟。");
    out.append(make("p",next,"progress-reading"));routeLines.push(next);
  }
  const sites=make("p",best.batches.length?"正在按预计打完时间核对学校取件窗口…":"本次无需取件。","micro");
  sites.id="team-sites";out.append(sites);
  out.append(make("small",plan.source+"。同种零件同机连续打，换盘 5 分钟。假设可以分批取件，每次路程 "+pickup+" 分钟，有队友能分别取件。学校地点单数与样机等待分开显示。"));
  for(const warning of plan.stats.warnings) out.append(make("p",warning,"error"));
  const details=make("details");
  details.append(make("summary","查看 "+plan.checked+" 种排法的比较依据 · 新切片 "+plan.stats.fresh+" 次，复用 "+plan.stats.cached+" 次"));
  for(const [title,r] of [["本次推荐",best],["清单顺序",baseline],["最快取齐",fastest]]){
    details.append(make("p",title+"　"+r.batches.map(b=>labelOf(b.device)+" / "+name(b.part)).join(" → ")));
  }
  details.append(make("small","预算内先减少超时，再按所选目标排序。清单顺序允许分机但各机保持原顺序。最快取齐仅优化最后一件到手时间。"));
  out.append(details);
  const actions=make("div","","team-actions"), save=make("button","下载队友分工单","primary"),audit=make("button","导出比较记录","secondary");
  const list=parts.map(({file,...row})=>row);
  save.onclick=()=>download(["起造 · 队伍加工清单",plan.generated_at,plan.source,...summary,sites.textContent,
    ...routeLines,"开工上界 "+best.kit+" 分钟，取齐上界 "+best.full+" 分钟，预计完成 "+best.finish+" 分钟，合计 ¥"+decimal(best.cost),
    "请与工坊确认等待、能否分批取件和实际报价。"].join("\r\n"),"text/plain;charset=utf-8","起造-队伍分工单.txt");
  audit.onclick=()=>download(JSON.stringify({parts:list,plan},null,2),"application/json","起造-多零件排程.json");
  const revise=make("button","队友有新消息","secondary"),change=make("button","改清单和排队时间","quiet");
  revise.onclick=()=>{teamField("text").scrollIntoView({block:"center"});teamField("text").focus({preventScroll:true})};
  change.onclick=()=>$("team").scrollIntoView({block:"start"});
  actions.append(revise,change,save,audit,Object.assign(make("a","查学校排队及开放时间"),{href:"#campus-live-title"}));
  out.append(actions);
}

function showTeamSites(planned,invalid){
  const target=$("team-sites");
  if(!target || !teamPlan?.best.batches.length)return;
  if(!planned){target.textContent=invalid||"请刷新学校数据，再核对取件窗口。";return}
  const checks=planned.sites.map(s=>{
    const state=!s.matches_color?"无此颜色":!s.eligible_to_check?"赶不上取件":
      s.windows.some(w=>w.status==="verify")?"需核对校历":"有取件窗口";
    return s.name+" 排队 "+(s.queue_count??"未知")+" 单 · "+state;
  });
  target.textContent=planned.material+" / "+planned.color+"　"+checks.join("　｜　")+"。按样机预计完工后筛选，校方未承诺交期。";
}

async function demo(){
  if(working) return;
  teamMode(true);lock(true);
  teamField("form").reset();
  teamPlan=null;
  teamField("off_b").checked=true;
  teamField("text").value="";
  teamField("result").hidden=true;
  teamField("draft").replaceChildren();
  message("正在载入 3 份模型…");
  try{
    const files=await Promise.all(["sample","frame-opening-9mm","spacer"].map(async key=>{
      const resp=await fetch("/"+key+".stl");
      if(!resp.ok) throw Error("示例文件加载失败，请重试。");
      return new File([await resp.blob()],key+".stl");
    }));
    parts=files.map((file,i)=>({file,name:["展示支架","定位框","垫块"][i],unit:"mm",qty:2,done:false,needed:i>0}));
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
  if(!add){parts=[];teamField("form").reset();teamField("text").value=""}
  demoTeam=false;
  teamPlan=null;
  for(const file of files) parts.push({file,name:file.name.slice(0,-4).slice(0,80)||"零件",unit:"mm",qty:1,done:false,needed:parts.length===0});
  rows();invalidate();lock(false);
};
teamField("back").onclick=()=>{teamMode(false);$("single").scrollIntoView({block:"start"})};
for(const id of ["try-fit","use-own"]) $(id).addEventListener("click",()=>{if(!$("team").hidden)teamMode(false)},true);
for(const id of ["demo","own"]) teamField(id).addEventListener("click",e=>{
  if(busy){e.stopImmediatePropagation();status("请等待当前规划结束。")}
},true);
teamField("form").oninput=invalidate;
teamField("form").onsubmit=e=>{e.preventDefault();calculate()};
teamField("example").onclick=()=>{
  teamField("text").value="B 能接单了，还要等 20 分钟，离截止还有 180 分钟。现在优先尽快联调。";
  teamField("draft").replaceChildren();
};
teamField("text").oninput=()=>teamField("draft").replaceChildren();
teamField("ask").onclick=async()=>{
  if(working)return;
  const draft=teamField("draft");
  lock(true);teamField("text").disabled=true;
  draft.textContent="模型正在整理变更…";
  try{
    const {changes,model}=await post("/api/team-draft",{names:parts.map(p=>p.name),text:teamField("text").value});
    const labels={minutes:"离截止（分）",work:"联调（分）",budget:"预算（元）",wait_a:"A 等待（分）",wait_b:"B 等待（分）",
      off_a:"A 停用",off_b:"B 停用",needed:"开工必需",done:"已拿齐",goal:"优先目标"};
    const display=v=>Array.isArray(v)?v.map(i=>parts[i-1].name).join("、"):
      (typeof v==="boolean"?(v?"是":"否"):({finish:"尽早完成联调",cost:"预算优先",kit:"装配组先开工"}[v]??v));
    const lines=Object.entries(changes).map(([k,v])=>labels[k]+"改为 "+display(v));
    if(!lines.length){draft.textContent="未识别到明确变更，请说明零件编号、机器状态或剩余分钟数。";return}
    draft.textContent=model+" 建议　"+lines.join("，")+"。其余条件保持不变。请核对剩余时间。 ";
    const apply=make("button","确认变更并重算","primary");
    apply.id="team-apply";
    apply.onclick=()=>{
      for(const [k,v] of Object.entries(changes)){
        if(k==="needed") parts.forEach((p,i)=>p.needed=v.includes(i+1));
        else if(k==="done") v.forEach(i=>parts[i-1].done=true);
        else if(k.startsWith("off_")) teamField(k).checked=v;
        else teamField(k).value=v;
      }
      rows();invalidate();calculate();
    };
    draft.append(apply);
  }catch(e){draft.textContent=e.message}
  finally{teamField("text").disabled=false;lock(false)}
};
function teamReady(){
  teamField("demo").disabled=!slicerReady;
  teamField("own").disabled=false;
  teamField("ask").disabled=$("brief-controls").hidden;
  if($("brief-controls").hidden) teamField("hint").textContent="模型暂未配置，可直接编辑上方清单并重新计算。";
}
if(!$("job").inert) teamReady();
else new MutationObserver((_,observer)=>{if(!$("job").inert){observer.disconnect();teamReady()}}).observe($("job"),{attributes:true,attributeFilter:["inert"]});
