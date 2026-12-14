"use strict";
// A recovery is a proposal. The committed list and its journal change together on Apply.
let journal=[];
const recoveryBox=make("dialog");
recoveryBox.id="recovery-box";
recoveryBox.setAttribute("aria-labelledby","recovery-title");
document.body.append(recoveryBox);

function receipt(plan){
  const a=plan.audit;
  const box=make("details","","receipt");
  box.append(make("summary","独立复核通过　·　"+a.pieces+" 件待打　/　"+a.candidates+" 种排法"));
  const grid=make("div","","audit-grid");
  for(const label of a.checks)grid.append(make("span","✓ "+label));
  box.append(grid,make("p","按同一份切片数据重新分配设备、排列队列并复算工时。已核对推荐、逐件派单、清单顺序和最快取齐四种结果。复核通过不代表满足预算或校内交期。"),
    make("small","范围限本次可用样机与成功切片的组合，同款连续打。未验证实际设备、库存或实物配合。"));
  return box;
}

function deliveryTools(out,plan){
  $("live-list")?.remove();
  const overview=make("section");overview.id="live-list";
  overview.append(make("strong","零件进度"),make("small",plan.one_trip?"一次取齐":"允许分批取"));
  for(const [i,p] of parts.entries()){
    const row=make("div");
    const batch=plan.best.batches.find(b=>b.part===i+1);
    const prefix=p.done?"已拿齐":p.received?"已验 "+p.received+" · 余 "+p.qty+" 件":"待打 "+p.qty+" 件";
    row.append(make("b",String(i+1)),make("span",p.name),make("small",prefix),
      make("strong",batch?"机 "+labelOf(batch.device):"✓"));
    overview.append(row);
  }
  const running=journal.reduce((s,j)=>s+j.spent,0);
  if(journal.length)overview.append(make("p","累计登记 ¥"+decimal(running)+"　·　后续预计 ¥"+decimal(plan.best.cost)));
  teamField("chat").append(overview);
  const bar=make("div","","dispatch-bar");
  const recover=smartButton("报进度 / 设备故障",()=>openRecovery(plan),"primary");
  recover.id="report-event";
  const checked=receipt(plan);
  bar.append(checked,recover);
  out.querySelector(".case-name").after(bar);
  if(journal.length){
    const log=make("details","","events");
    log.append(make("summary","已确认 "+journal.length+" 次调整 · "+journal.at(-1).summary));
    journal.forEach((event,i)=>log.append(make("p",(i+1)+"　"+dayTime(event.time)+"　"+event.note)));
    log.append(make("small","本页暂存，导出比较记录可保留。"));
    bar.after(log);
  }
  const lanes=make("section","","machines");
  for(const [device,wait] of Object.entries(plan.waits)){
    const batches=plan.best.batches.filter(b=>b.device===device);
    const lane=make("div");
    lane.append(make("strong","样机 "+labelOf(device)),make("small","等 "+(wait[0]===wait[1]?wait[1]:wait.join("–"))+" 分"));
    const path=make("span",batches.map(b=>parts[b.part-1].name+" × "+parts[b.part-1].qty).join(" → ")||"无需分配");
    lane.append(path,make("b",batches.length?"第 "+batches.at(-1).end+" 分打完":"空闲"));
    lanes.append(lane);
  }
  if(plan.best.batches.length){
    const actions=make("footer");
    if(demoTeam&&plan.waits.small&&!plan.waits.large&&!journal.length){
      const toggle=smartButton("B 恢复，等 20 分钟 →",()=>propose({off_b:false,wait_b:20}),"quiet");
      toggle.id="enable-b";actions.append(toggle);
    }
    if(plan.fastest.full<plan.best.full&&plan.fastest.finish<=Math.max(plan.minutes,plan.best.finish)){
      actions.append(smartButton("最快取齐 "+plan.fastest.full+" 分 · 试算",()=>propose({goal:"full"}),"quiet"));
    }
    if(actions.children.length)lanes.append(actions);
    out.querySelector(".plan-metrics").after(lanes);
  }
}

function remainingSteps(tasks,finished,list){
  const keep=new Map(),next=[];
  tasks.forEach((t,k)=>{
    if(finished.has(k+1)){
      if(t.parts.some(i=>!list[i-1].done)||t.after.some(i=>!finished.has(i)))
        throw Error("请先确认「"+t.name+"」需要的零件已拿齐，前置工序也已完成。");
    }else{
      next.push({...t,after:t.after.filter(i=>!finished.has(i)).map(i=>keep.get(i))});
      keep.set(k+1,next.length);
    }
  });
  return next;
}

function openRecovery(plan){
  if(working||plan!==teamPlan)return;
  if(pending){teamField("draft").scrollIntoView({block:"center"});teamChat.add("assistant","请先确认或放弃当前试算，再登记进度。");return}
  const box=recoveryBox;
  const form=make("form");
  const title=make("h2","现场有变化？");title.id="recovery-title";
  const close=smartButton("关闭",()=>box.close(),"quiet");
  const head=make("header");head.append(title,close);
  form.append(head,make("p","从上次确认的计划开始计算。已验收的零件不再安排，正在打印的批次请等结束或确认停机后再登记。"));
  const grid=make("div","","recover-grid");
  function num(parent,id,label,value,max,step=1){
    const input=make("input");input.type="number";input.id=id;
    input.min=0;input.max=max;input.step=step;input.value=value;input.required=true;
    smartLabel(parent,label,input);return input;
  }
  const elapsed=num(grid,"event-time","已过时间 / 分",0,plan.minutes-1);
  const spent=num(grid,"event-cost","本阶段已花 / 元",0,plan.budget,0.01);
  const waits={};
  for(const letter of ["a","b"]){
    const key=letter==="a"?"small":"large";
    const selector=make("select");selector.id="state-"+letter;
    selector.add(new Option("可接单","on"));selector.add(new Option("停机 / 暂停接单","off"));
    selector.value=plan.waits[key]?"on":"off";
    smartLabel(grid,"样机 "+letter.toUpperCase(),selector);
    const field=num(grid,"remaining-"+letter,"从现在再等 / 分",settings()["wait_"+letter]??"",1440);
    field.required=false;field.placeholder=letter==="a"?"默认 15–35":"默认 20–55";
    selector.onchange=()=>field.disabled=selector.value==="off";selector.onchange();
    waits[letter]=[selector,field];
  }
  form.append(grid,make("h3","新拿到的合格件"));
  const qty=make("div","","recover-grid");
  const added=parts.map((p,i)=>{
    if(p.done){qty.append(make("span",p.name+" · 已拿齐"));return null}
    return num(qty,"received-"+(i+1),p.name+" / 待打 "+p.qty,0,p.qty);
  });
  form.append(qty);
  const done=[];
  let work;
  if(plan.tasks.length){
    form.append(make("h3","已完成工序"));
    for(const task of plan.tasks){
      const field=make("input");field.type="checkbox";done.push(field);
      const label=make("label",task.name,"check");label.prepend(field);form.append(label);
    }
  }else work=num(qty,"remaining-work","剩余装配 / 分",plan.work,720);
  const check=make("input");check.type="checkbox";check.required=true;check.id="event-confirm";
  const confirm=make("label","已核对合格数、剩余等待和费用，待排零件均未在打印。","check");confirm.prepend(check);
  const error=make("p","","error");error.setAttribute("role","alert");
  const footer=make("footer"),submit=make("button","复核并试算","primary");submit.id="event-run";submit.type="submit";
  if(demoTeam&&parts.length===3&&!journal.length&&!parts[1].done&&plan.minutes>75&&plan.budget>3&&plan.waits.small&&plan.waits.small[1]<=35){
    footer.append(smartButton("模拟 A 停机，B 可用",()=>{
      elapsed.value=75;spent.value=plan.best.batches.find(b=>b.part===2)?.cost??2;added[1].value=parts[1].qty;
      waits.a[0].value="off";waits.b[0].value="on";
      waits.a[0].onchange();waits.b[0].onchange();waits.b[1].value=10;
      check.checked=false;
    }));
  }
  footer.append(submit);form.append(confirm,error,footer);
  box.replaceChildren(form);box.showModal();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(plan!==teamPlan||working||pending)return;
    lock(true);form.inert=true;box.oncancel=e=>e.preventDefault();error.textContent="正在核对进度与剩余可用设备…";
    try{
      const trial=makeTrial({}),o=trial.opts;
      const duration=elapsed.valueAsNumber,charge=spent.valueAsNumber;
      o.minutes=plan.minutes-duration;
      o.budget=Math.floor((plan.budget-charge)*100+0.00001)/100;

      for(const [letter,[status,delay]] of Object.entries(waits)){
        o["off_"+letter]=status.value==="off";
        o["wait_"+letter]=delay.value===""?null:delay.valueAsNumber;
      }
      const confirmed=[];
      trial.list.forEach((item,i)=>{
        const n=added[i]?.valueAsNumber||0;
        if(!n)return;
        confirmed.push(item.name+" × "+n);
        item.received=(item.received||0)+n;
        if(n===item.qty){item.done=true;item.qty=item.received}
        else item.qty-=n;
      });
      const remaining=trial.list.reduce((s,p)=>s+(p.done?0:p.qty),0);
      if(remaining&&o.off_a&&o.off_b)throw Error("两台都停机，无法安排余件。原计划已保留，确认恢复时间后请选可接单并填写等待分钟。");
      const finished=new Set(done.flatMap((c,i)=>c.checked?[i+1]:[]));
      if(done.length){
        o.tasks=remainingSteps(plan.tasks,finished,trial.list);
        if(!o.tasks.length){
          o.work=0;
          if(!trial.list.some(p=>p.needed))trial.list[0].needed=true;
        }
      }else o.work=work.valueAsNumber;
      if(!differences(trial).length)throw Error("请先登记一项变化。");
      const summary="还需打印 "+remaining+" 件 · 剩余 "+o.minutes+" 分钟";
      const note=["已过 "+duration+" 分，已花 ¥"+decimal(charge)+"，可用预算 ¥"+o.budget,
        confirmed.length?"新验收 "+confirmed.join("、"):"",
        ...[...finished].map(k=>"完成 "+plan.tasks[k-1].name),summary].filter(Boolean).join("。");
      trial.note=note;trial.event={summary,note,elapsed:duration,spent:charge,confirmed};
      await previewTeam(trial);
      box.close();teamField("draft").scrollIntoView({block:"center"});
    }catch(e){error.textContent=e.message}
    finally{form.inert=false;box.oncancel=null;lock(false)}
  };
}
