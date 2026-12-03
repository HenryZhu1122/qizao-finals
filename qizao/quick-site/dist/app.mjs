import {compare,differences,schoolSnapshot} from "./planner.mjs";
import {decodeReference,encodeReference,reviewReference} from "./handoff.mjs";

const $=id=>document.getElementById(id);
const asShanghai=new Intl.DateTimeFormat("zh-CN",{
  timeZone:"Asia/Shanghai",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false
});
const local=value=>new Date(value+8*3600_000).toISOString().slice(0,16);
const stamp=value=>asShanghai.format(new Date(value));
let snapshot=null, current=null, currentKey="", syncing=false;
let hasLoaded=false;
let delayCeiling=null;
let changed=[];
const incoming=new URLSearchParams(location.hash.slice(1));
const reference=decodeReference(incoming.get("r"));

function el(tag,text="",cls=""){
  const node=document.createElement(tag);
  node.textContent=text;
  if(cls) node.className=cls;
  return node;
}

function request(){
  const hours=$("delay-hours").valueAsNumber;
  const due=Date.parse(`${$("due").value}+08:00`);
  return {material:$("material").value,color:$("color").value,period:$("period").value,
    due,pickup:$("pickup").valueAsNumber,
    allowColor:$("color-flex").checked,allowDelay:$("time-flex").checked,
    maxDelay:$("time-flex").checked && Number.isFinite(hours)
      ? Math.max(0,Math.floor(((delayCeiling??due+hours*3600_000)-due)/60_000)) : null};
}

function transferFields(input){
  return {m:input.material,c:input.color,d:$("due").value,p:input.period,t:String(input.pickup),
    ac:input.allowColor?"1":"0",at:input.allowDelay?"1":"0",mh:input.maxDelay===null?"":String($("delay-hours").valueAsNumber),
    ml:input.maxDelay===null?"":String(delayCeiling??input.due+input.maxDelay*60_000)};
}

function setDelayVisibility(){
  $("delay-group").hidden=!$("time-flex").checked;
  $("delay-hours").disabled=!$("time-flex").checked;
}

function reviewCard(result,input){
  if(!reference) return null;
  const card=el("section","","review");
  card.append(el("h3","复核队友的选点"));
  const same=Object.entries(transferFields(input)).every(([key,value])=>value===(incoming.get(key)??""));
  if(!same) {
    card.append(el("p","你已修改任务条件。下方显示这次的结果。"));
    return card;
  }
  const {changes,recommendationChanged}=reviewReference(reference,result);
  const before=reference.best.join("、") || "当时没有优先地点";
  const after=result.best?.join("、") || "当前没有优先地点";
  card.append(el("p",`链接内记录 ${stamp(reference.at)} · ${before}`),
    el("p",recommendationChanged?`当前选点已变化 · ${after}`:"这次优先联系地点与链接记录一致。"));
  card.append(el("p",changes.length?changes.join("；"):"排队、颜色可用性和取件窗口判断一致。","meta"));
  return card;
}

function choices(select,items,preferred,missingLabel){
  const rows=[...items];
  if(preferred && !rows.some(row=>row.id===preferred))
    rows.push({id:preferred,name:missingLabel});
  select.replaceChildren(...rows.map(row=>{
    const option=el("option",row.name);
    option.value=row.id;
    return option;
  }));
  if(rows.some(row=>row.id===preferred)) select.value=preferred;
  select.disabled=!rows.length;
}

function updateColors(preferred){
  const material=snapshot.materials.find(item=>item.id===$("material").value);
  choices($("color"),[{id:"",name:"不限颜色"},...(material?.colors||[])],preferred,"原选颜色目前无供应");
}

function showSnapshot(next){
  const material=$("material").value || incoming.get("m") || next.materials.find(item=>item.name==="PLA")?.id;
  const color=hasLoaded ? $("color").value : incoming.get("c") || "";
  choices($("material"),next.materials,material,"原选材料目前无供应");
  snapshot=next;
  hasLoaded=true;
  updateColors(color);
}

function duration(minutes){
  const days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60),rest=minutes%60;
  return [days?`${days} 天`:"",hours?`${hours} 小时`:"",rest?`${rest} 分钟`:""].filter(Boolean).join(" ");
}

function explain(edit){
  return [edit.colorChange?`换成${edit.colorChange.name}`:"",
    edit.delay?`最晚取件延后 ${duration(edit.delay)}，至 ${stamp(edit.deadline)}`:""].filter(Boolean).join("，");
}

function optionCard(option, key){
  const card=el("article","","option");
  card.append(el("h3",option.site),el("p",explain(option)),
    el("p",`校方排队 ${option.queue??"未返回"}${option.unverified?" · 开放时段需核对":""}`,"meta"));
  const apply=el("button","应用并重新比较","quiet-btn");
  apply.type="button";
  apply.addEventListener("click",async()=>{
    const input=request();
    if(syncing || !snapshot || key!==JSON.stringify(input)) return;
    apply.disabled=true;
    await refresh();
    if(!snapshot || key!==JSON.stringify(request())) return;
    const rechecked=compare(snapshot,input).choices.find(choice=>choice.site===option.site);
    if(!rechecked || explain(rechecked)!==explain(option)) {
      $("copied").textContent="校方数据已更新，请核对最新方案后再确认。";
      return;
    }
    if(option.colorChange) $("color").value=option.colorChange.id;
    if(option.delay) {
      if(input.maxDelay!==null) delayCeiling=delayCeiling??input.due+input.maxDelay*60_000;
      $("due").value=local(Math.ceil(option.deadline/60_000)*60_000);
    }
    render();
    $("results-title").scrollIntoView({block:"nearest"});
  });
  card.append(apply);
  return card;
}

function siteCard(site, best){
  const card=el("article","","site"+(best.includes(site.name)?" preferred":""));
  card.append(el("h3",site.name),el("p",`排队 ${site.queue??"未返回"} · 正在加工 ${site.processing??"未返回"}`));
  const window=site.window;
  if(!site.color) card.append(el("p",site.colors.length?"当前颜色在此点无供应。":"当前材料在此点无供应。","meta"));
  if(window.state==="open") card.append(el("p",`标注取件窗口 ${stamp(window.from)} 至 ${stamp(window.to)}`,"meta"));
  else if(window.state==="unknown") card.append(el("p","开放时间受校历影响，需向工坊核对。","meta"));
  else card.append(el("p",window.next ? `期限前没有足够的取件时间，下次标注开放从 ${stamp(window.next)} 起。`
    : "期限已过，或暂无可核对的取件时段。","meta"));
  if(site.hours) {
    const details=el("details","","meta");
    details.append(el("summary","学校标注时间"),el("p",site.hours));
    card.append(details);
  }
  return card;
}

function render(checkChanges=false){
  if(!snapshot) return;
  const input=request();
  const target=$("result");
  const ceiling=delayCeiling??input.due+input.maxDelay*60_000;
  $("delay-until").textContent=input.maxDelay!==null&&Number.isFinite(ceiling)
    ? `最晚可延至 ${stamp(ceiling)}` : "";
  if(!Number.isFinite(input.due)||!Number.isInteger(input.pickup)||input.pickup<1||input.pickup>120
      || !$("delay-hours").validity.valid) {
    target.replaceChildren(el("p","请核对最晚取件时间、取件预留与延期上限。","lead"));
    $("share").disabled=$("copy-brief").disabled=true;
    return;
  }
  const key=JSON.stringify(input);
  const result=compare(snapshot,input);
  if(key!==currentKey) changed=[];
  if(checkChanges && key===currentKey) changed=differences(current,result);
  current=result;
  currentKey=key;
  const heading=result.best?.length ? `优先联系${result.best.join("、")}`
    : result.feasible ? "有候选地点，排队数据仍需核对" : "原条件下当前没有候选地点";
  const lead=el("div","","lead");
  lead.append(el("h3",heading),el("p",result.best?.length?"这是联系顺序，完工与取件仍需加工方确认。":
    result.material?"查看各地点受限原因和可选调整。":"学校目录已变，请重新选择材料。"));
  if(changed.length) lead.append(el("p",`上次读取后：${changed.join("；")}`,"meta"));
  const review=reviewCard(result,input);
  target.replaceChildren(lead,...(review?[review]:[]),...result.sites.map(site=>siteCard(site,result.best||[])));
  if(result.choices.length){
    target.append(el("h3","可以考虑的调整","options-title"));
    for(const option of result.choices) target.append(optionCard(option,key));
  }
  if(result.denied.length){
    const text=result.denied.map(option=>`${option.site}需${explain(option)}`).join("；");
    target.append(el("p",`保留你锁定的条件和延期上限。${text}。`,"meta"));
  }
  $("share").disabled=$("copy-brief").disabled=false;
}

async function refresh(){
  if(syncing) return;
  syncing=true;
  $("refresh").disabled=true;
  $("status").textContent="正在读取学校数据…";
  try {
    const next=await schoolSnapshot();
    showSnapshot(next);
    $("status").textContent=`校方数据读取于 ${stamp(next.at)} · 页面可见时每分钟更新`;
    render(true);
  } catch(error) {
    $("status").textContent=error.name==="TimeoutError"||error instanceof TypeError
      ? "暂时连不上学校，请重试或打开学校原页面。"
      : error.message;
    $("result").replaceChildren();
    $("share").disabled=$("copy-brief").disabled=true;
    current=null;
    snapshot=null;
  } finally {
    syncing=false;
    $("refresh").disabled=false;
  }
}

function shortcut(days,hour){
  const today=local(Date.now()).slice(0,10);
  const midnight=Date.parse(`${today}T00:00:00+08:00`);
  $("due").value=local(midnight+days*86400_000+hour*3600_000);
  delayCeiling=null;
  render();
}

function restore(){
  const date=incoming.get("d");
  $("due").value=/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(date||"")?date:local(Date.now()+3*3600_000);
  const period=incoming.get("p");
  if(["term","break"].includes(period)) $("period").value=period;
  const pickup=Number(incoming.get("t"));
  if(Number.isInteger(pickup)&&pickup>=1&&pickup<=120) $("pickup").value=pickup;
  $("color-flex").checked=incoming.get("ac")==="1";
  $("time-flex").checked=incoming.get("at")==="1";
  const hours=Number(incoming.get("mh"));
  if(Number.isInteger(hours)&&hours>=1&&hours<=168) {
    $("delay-hours").value=hours;
    const max=Number(incoming.get("ml")), due=Date.parse(`${$("due").value}+08:00`);
    if(Number.isSafeInteger(max)&&max>=due&&max<=due+hours*3600_000) delayCeiling=max;
  }
  setDelayVisibility();
}

async function copy(value,success){
  const feedback=$("copied");
  try {
    await navigator.clipboard.writeText(value);
    feedback.textContent=success;
  } catch {
    const address=el("textarea");
    address.readOnly=true;
    address.value=value;
    address.setAttribute("aria-label","待复制内容");
    feedback.replaceChildren(address);
    address.select();
  }
}

function shareReady(){
  if(!snapshot || !current || Date.now()-snapshot.at>90_000 || syncing){
    refresh();
    return false;
  }
  if(currentKey!==JSON.stringify(request())) render();
  return !$("share").disabled;
}

$("share").addEventListener("click",()=>{
  if(!shareReady()) return;
  const url=new URL(location.href);
  url.hash=new URLSearchParams({...transferFields(request()),r:encodeReference(current,snapshot.at)}).toString();
  copy(url.href,"已复制复核链接。队友打开时会用相同条件读取最新学校数据。");
});
$("copy-brief").addEventListener("click",()=>{
  if(!shareReady()) return;
  const input=request();
  const material=current.material?.name || "待确认";
  const color=$("color").selectedOptions[0]?.textContent || "待确认";
  const lines=["起造 · 校园打印核对单",
    `需求 ${material}，${color}，希望在 ${stamp(input.due)} 前取件（上海时间），预留 ${input.pickup} 分钟`,
    `公开数据读取于 ${stamp(snapshot.at)}`,
    `建议先联系 ${current.best?.join("、")||"待确认"}`,
    ...current.sites.map(site=>`${site.name} · 排队 ${site.queue??"未返回"} · ${!site.color
      ? "当前材料或颜色不可用" : site.window.from
        ? `取件时段 ${stamp(site.window.from)} 至 ${stamp(site.window.to)}`
        : site.window.next ? `下次标注开放 ${stamp(site.window.next)}` : "取件时段待核对"}`),
    "请核对实际接单、预计完工和能否取件。"];
  copy(lines.join("\n"),"已复制核对单，可转给工坊确认。");
});
$("today").addEventListener("click",()=>shortcut(0,21));
$("tomorrow").addEventListener("click",()=>shortcut(1,16));
$("job").addEventListener("submit",event=>{event.preventDefault();refresh();});
$("delay-hours").addEventListener("input",()=>{
  delayCeiling=null;
  render();
});
$("job").addEventListener("change",event=>{
  if(event.target.id==="material" && snapshot) updateColors("");
  if(event.target.id==="time-flex") setDelayVisibility();
  if(["due","time-flex","delay-hours"].includes(event.target.id)) delayCeiling=null;
  render();
});
document.addEventListener("visibilitychange",()=>{
  if(!document.hidden && (!snapshot || Date.now()-snapshot.at>=60_000)) refresh();
});
setInterval(()=>{if(!document.hidden) refresh();},60_000);
restore();
refresh();
