import {compareDelivery} from "./delivery.mjs";

const core=document.getElementById("delivery-result");
const controls=document.getElementById("delivery-controls");
const heading=document.getElementById("delivery-summary");
const tabs=[...controls.querySelectorAll("button")];
let evidence=null;

function el(tag,text="",className=""){
  const node=document.createElement(tag);
  node.textContent=text;
  if(className) node.className=className;
  return node;
}

function metrics(items){
  const deck=el("div","","core-metrics");
  for(const [label,value] of items) {
    const item=el("div","","core-metric");
    item.append(el("span",label),el("b",value));
    deck.append(item);
  }
  return deck;
}

function timeline(route,limit,firstLimit){
  const deck=el("div","","core-timeline");
  deck.append(el("p",firstLimit?"条纹是排队，数字是每盘件数，竖线标记首批限时。":"条纹是排队，数字是每盘件数。","meta"));
  const max=Math.max(limit,route.upper_minutes);
  const pct=n=>`${n/max*100}%`;
  for(const track of route.tracks){
    const lane=el("div","","core-lane");
    const queue=el("span","","core-queue");
    queue.style.width=pct(track.queue[1]);
    lane.append(queue);
    for(const batch of track.batches){
      const piece=el("span",String(batch.pieces),"core-plate");
      piece.style.left=pct(batch.latest_start);
      piece.style.width=pct(batch.latest_end-batch.latest_start);
      piece.title=`${batch.pieces} 件 · 第 ${batch.latest_end} 分钟齐备`;
      lane.append(piece);
    }
    if(firstLimit){
      const marker=el("span","","core-marker");
      marker.style.left=pct(firstLimit);
      marker.title=`首批限时 ${firstLimit} 分钟`;
      lane.append(marker);
    }
    deck.append(el("h4",track.name),lane,el("p",track.batches.map(batch=>
      `${batch.pieces} 件第 ${batch.latest_end} 分钟完成`).join(" · "),"meta"));
  }
  const details=el("details","","meta");
  details.append(el("summary","查看各盘真实切片时间"));
  for(const track of route.tracks) for(const measured of track.measurements)
    details.append(el("p",`${track.name} · ${measured.pieces} 件盘 · ${measured.seconds} 秒 · ${measured.grams} g`));
  deck.append(details);
  return deck;
}

function replay(key){
  for(const tab of tabs) tab.setAttribute("aria-pressed",String(tab.dataset.scenario===key));
  const {conditions}=evidence;
  if(key==="recovery"){
    const {route,conditions:updated,full_run}=evidence.recovery;
    const {accepted,remaining,spent}=updated.progress;
    heading.textContent=`B 停机后，保留已验收的 ${accepted} 件，由 A 补齐 ${remaining} 件`;
    core.replaceChildren(metrics([
      ["A 从头做 6 件",`${full_run} 分钟`],["只做剩余 4 件",`${route.upper_minutes} 分钟`],["剩余可用时间",`${updated.minutes} 分钟`]
    ]),el("p",`首批件数已齐。已花 ¥${spent.toFixed(2)}，新方案总估算 ¥${route.cost.toFixed(2)}。`),
    timeline(route,updated.minutes));
    return;
  }
  const delay=key==="delay"?10:0;
  const {best,fastest,reference,extension}=compareDelivery(evidence,delay);
  const route=best||fastest;
  heading.textContent=best ? `两台各做 3 件，先各开 1 件的小盘`
    : `B 多排 ${delay} 分钟后，首批至少要多给 ${extension} 分钟`;
  const stats=metrics([
    [best?"常规双机排盘首批":"原首批限时",`${best?reference.first_upper:conditions.milestone.minutes} 分钟`],
    ["当前路线首批",`${route.first_upper} 分钟`],["当前路线全量",`${route.upper_minutes} 分钟`]
  ]);
  const detail=best
    ? `两台仍分担相同件数，全量仍是 ${route.upper_minutes} 分钟。首批提前 ${reference.first_upper-route.first_upper} 分钟，估算多花 ¥${(route.cost-reference.cost).toFixed(2)}。`
    : `已在相同预算和全量期限下比较 ${evidence.routes.length} 条已测候选。预算和全量期限仍可覆盖，冲突发生在首批。`;
  core.replaceChildren(stats,el("p",detail),timeline(route,conditions.minutes,conditions.milestone.minutes));
}

document.querySelector('.hero a[href="#school"]').addEventListener("click",event=>{
  event.preventDefault();
  document.getElementById("school").scrollIntoView({block:"start"});
});

try {
  const response=await fetch("./core-evidence.json");
  if(!response.ok) throw new Error();
  evidence=await response.json();
  for(const tab of tabs){
    tab.disabled=false;
    tab.addEventListener("click",()=>replay(tab.dataset.scenario));
  }
  replay("original");
} catch {
  heading.textContent="暂时读不到切片记录，请刷新重试。";
}
