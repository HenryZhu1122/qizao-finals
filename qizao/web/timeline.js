"use strict";

// Both views replay the exact batches returned by the verified scheduler.
function spanText(min){
  if(min<60)return min+" 分钟";
  return Math.floor(min/60)+" 小时"+(min%60?" "+min%60+" 分":"");
}

function planComparison(plan){
  const [base,other]=comparisonFor(plan);
  if(plan.goal==="finish"&&other.finish===plan.best.finish&&plan.fastest.full<plan.best.full
      &&plan.fastest.finish>plan.best.finish&&plan.fastest.affordable){
    return ["最快取齐",plan.fastest];
  }
  return [base,other];
}

function whyThisPlan(plan,list){
  const {best:r,work,one_trip}=plan;
  const [base,prev]=planComparison(plan);
  const label=n=>list[n-1].name;
  if(!r.batches.length)return "零件已全部拿齐，接下来只需安排剩余工序。";
  if(plan.tasks.length)return "按零件到手时间和前置工序安排，能并行的步骤需要不同队员负责。";
  if(one_trip&&!plan.ready_now)return "只能跑一趟，第 "+r.full+" 分钟才能拿齐。"+(work?"之后还要装配 "+spanText(work)+"。":"");
  if(base==="最快取齐")return "另一种排法能早 "+(r.full-prev.full)+" 分钟拿齐零件，但全队会晚 "+(prev.finish-r.finish)+" 分钟装完。";
  const needed=r.batches.filter(b=>list[b.part-1].needed).map(b=>label(b.part));
  const overlap=Math.max(0,Math.min(work,r.full-r.kit));
  const start=needed.length?"先取"+needed.join("和")+"。":"必需件已齐。";
  if(r.full<prev.full&&r.kit>prev.kit){
    const last=r.batches.reduce((a,b)=>a.end>b.end?a:b);
    return "把"+label(last.part)+"安排给 "+labelOf(last.device)+" 机。虽晚 "+(r.kit-prev.kit)+" 分钟开工，却能早 "+(prev.full-r.full)+" 分钟取齐。";
  }
  if(r.full===prev.full&&overlap&&prev.finish>r.finish){
    if(overlap===work&&r.kit+work<=r.full&&prev.finish-r.finish===work)
      return start+"第 "+r.kit+" 分钟开工。两种排法都在第 "+r.full+" 分钟取齐，起造这时已装完。";
    return start+"第 "+r.kit+" 分钟开始装配，等余件时可先装 "+spanText(overlap)+"。";
  }
  return start+(overlap?"余件还没到手时，可先装 "+spanText(overlap)+"。":work?"还要留出 "+spanText(work)+" 装配。":"取齐后即可交付。");
}

function scheduleGraphic(plan,list,mini=false){
  const {best,minutes,pickup,work,tasks,one_trip}=plan;
  const [ref,other]=planComparison(plan);
  const max=Math.max(1,best.finish,other.finish);
  const wrap=make("div","","race");
  const legend=make("div","","race-key");
  legend.append(make("span","等零件"),make("span",tasks.length?"做工序":"装配"),make("small","从现在算起"));
  const checked=[];
  const lines=[];
  const jobs=r=>tasks.length?r.steps:[{start:r.kit,end:r.kit+work}];
  for(const [name,r] of [[ref,other],["起造",best]]){
    const row=make("div","",mini?"quick-row":"time-row");
    const ruler=make("div","","lane");
    const rect=(from,to,cls,title)=>{
      if(to<=from)return;
      const block=make("i","",cls);
      block.style.left=100*from/max+"%";
      block.style.width=100*(to-from)/max+"%";
      block.title=title+" · 第 "+from+"–"+to+" 分钟";
      ruler.append(block);
    };
    rect(0,r.full,"need","等待全部取齐");
    for(const j of jobs(r))rect(j.start,j.end,"build",j.name||"装配");
    if(minutes<=max){
      const deadline=make("i","","cut");
      deadline.style.left=100*minutes/max+"%";deadline.title="截止时间 "+minutes+" 分钟";
      ruler.append(deadline);
    }
    row.append(make("span",name),ruler,make("b",r.finish+" 分"));
    row.setAttribute("aria-label",name+"，第 "+r.kit+" 分开始，第 "+r.full+" 分取齐，第 "+r.finish+" 分完成");
    lines.push(row);
    const full=Math.max(0,...r.batches.map(b=>b.end+pickup));
    const arrivals=r.batches.filter(b=>list[b.part-1].needed).map(b=>one_trip?full:b.end+pickup);
    const kit=tasks.length?Math.min(...jobs(r).map(j=>j.start)):Math.max(0,...arrivals);
    const finish=Math.max(full,...jobs(r).map(j=>j.end));
    checked.push([full===r.full&&kit===r.kit&&finish===r.finish,
      name+" · 第 "+kit+" 分开工，第 "+full+" 分取齐，第 "+finish+" 分完工"]);
  }
  if(minutes<=max)legend.lastChild.textContent="虚线为 "+minutes+" 分钟截止";
  wrap.append(legend,...lines);
  if(mini)return wrap;

  // The cursor describes a hypothetical minute, never advances actual acceptance state.
  const replay=make("div","","replay");
  const range=make("input");
  range.type="range";range.min=0;range.max=max;range.value=best.kit;range.step=1;
  range.setAttribute("aria-label","拖动查看两种方案在同一分钟的进度");
  const moment=make("strong"),status=make("div","","paired");
  status.setAttribute("aria-live","polite");
  const tick=make("div","","tick");
  tick.append(moment,range);
  const pins=make("div","","pins");
  function report(r,n){
    if(n>=r.finish)return "已完工";
    const running=jobs(r).filter(s=>s.start<=n&&s.end>n);
    const held=r.batches.filter(b=>n>=(one_trip?r.full:b.end+pickup)).map(b=>list[b.part-1].name);
    const active=r.batches.filter(b=>n>=b.start&&n<b.end).map(b=>list[b.part-1].name);
    const state=[];
    if(running.length)state.push(tasks.length?"进行中 · "+running.map(j=>j.name).join("、"):"正在装配");
    else if(n<r.kit)state.push("还不能开工");
    else if(!tasks.length&&work)state.push("装配已完成");
    if(n>=r.full)state.push("零件已齐");
    else if(held.length)state.push("已取"+held.join("、"));
    if(active.length)state.push("在打"+active.join("、"));
    if(!active.length&&n<r.full)state.push(n>=r.full-pickup?"等待取件":"排队或准备中");
    return state.join("，");
  }
  function update(){
    const n=+range.value;
    moment.textContent="第 "+n+" 分钟";
    range.setAttribute("aria-valuetext",moment.textContent);
    wrap.style.setProperty("--pos",100*n/max+"%");
    status.replaceChildren();
    for(const [label,r] of [[ref,other],["起造",best]]){
      const item=make("div");item.append(make("b",label),make("span",report(r,n)));status.append(item);
    }
    for(const b of pins.children)b.setAttribute("aria-pressed",String(+b.value===n));
  }
  for(const [t,name] of [[best.kit,"开工"],[best.full,"取齐"],[best.finish,"完工"],[other.finish,"对照完工"]]){
    const known=[...pins.children].find(b=>+b.value===t);
    if(known){if(name!=="对照完工")known.textContent+=" / "+name;continue}
    const b=smartButton(name,()=>{range.value=t;update()},"quiet");
    b.value=t;pins.append(b);
  }
  range.oninput=update;update();
  replay.append(tick,pins,status);
  if(max>1)wrap.append(replay);
  const definition=ref==="逐件派单"?"逐件派单先安排急件，每次选能最早打完当前零件的机器。":
    ref==="最快取齐"?"最快取齐优先考虑什么时候能拿到最后一件。":"清单顺序指每台机器按清单从上到下打印。";
  wrap.append(make("p",definition,"reference-key"));
  const audit=make("details");
  const ok=checked.every(([v])=>v);
  audit.append(make("summary",ok?"查看时间复算 · "+plan.checked+" 种排法参与比较":"时间复算不一致，请重新规划"));
  for(const [,t] of checked)audit.append(make("p",t));
  audit.append(make("p","完工取最后一件到手和最后一道工序结束的较晚时刻。按样机等待上限计算，不含闭馆等待。"));
  if(!ok){audit.open=true;audit.className="error"}
  wrap.append(audit);
  return wrap;
}
