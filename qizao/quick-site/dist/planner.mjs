export const SOURCE = "https://make.sjtu.edu.cn/thdprint/upload";
const API = "https://make.sjtu.edu.cn/api/config/thdprint";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SHANGHAI_OFFSET = 8 * 60 * MINUTE;

export function catalogue(result) {
  const materials = [];
  const sites = new Map();
  for (const group of result) {
    if (!group.active) continue;
    for (const material of group.consumable_list) {
      if (!material.active) continue;
      const colors = [];
      for (const color of material.colors) {
        const eligible = [];
        for (const site of color.locations) {
          if (!site.active || site.location_type !== "school") continue;
          sites.set(site.name, {name:site.name, hours:site.open_hours || ""});
          eligible.push(site.name);
        }
        if (eligible.length) colors.push({id:String(color.id), name:color.name, sites:[...new Set(eligible)]});
      }
      if (colors.length) materials.push({id:String(material.id), name:material.name, colors});
    }
  }
  if (!materials.length || !sites.size) throw new Error("学校当前没有返回可用的校内材料目录。");
  return {materials, sites:[...sites.values()]};
}

async function read(endpoint, body) {
  const init = {credentials:"omit", cache:"no-store", signal:AbortSignal.timeout(9000)};
  if (body) Object.assign(init,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const response = await fetch(`${API}/${endpoint}`,init);
  if (!response.ok) throw new Error("学校暂时未返回可用数据，请稍后重试。");
  const content = await response.json();
  if (!Array.isArray(content.result)) throw new Error("学校返回的数据格式有变化，请打开原页面核对。");
  return content.result;
}

export async function schoolSnapshot() {
  const {materials,sites} = catalogue(await read("options"));
  const stats = await read("location-stats",{locations:sites.map(site=>site.name)});
  const byName = new Map(stats.map(row=>[row.location,row]));
  const count = (row,key) => Number.isInteger(row?.[key]) && row[key]>=0 ? row[key] : null;
  return {at:Date.now(),materials,sites:sites.map(site=>({
    ...site, queue:count(byName.get(site.name),"queue_count"),
    processing:count(byName.get(site.name),"processing_count")
  }))};
}

function weeklySchedule(hours,period) {
  if (/学期|寒假|暑假|寒暑假|春节|节假/.test(hours)) {
    const label = {term:"学期",break:"寒暑假"}[period];
    if (!label) return null;
    const line = hours.split(/\r?\n/).find(row=>row.includes(label) && row.includes("周"));
    hours = line?.slice(line.indexOf("周")) || "";
  }
  const days = /^\s*周([一二三四五六日])至周([一二三四五六日])(?=\s*\d)/.exec(hours);
  const times = [...hours.matchAll(/(\d{1,2}):(\d{2})\s*[-–—]\s*(\d{1,2}):(\d{2})/g)];
  if (!days || !times.length) return null;
  const week = "日一二三四五六";
  const startDay=week.indexOf(days[1]), endDay=week.indexOf(days[2]);
  const periods=times.map(match=>{
    const [h1,m1,h2,m2]=match.slice(1).map(Number);
    return [h1*60+m1,h2*60+m2];
  }).filter(([start,end])=>start>=0 && end<=1440 && start<end).sort((a,b)=>a[0]-b[0]);
  return periods.length ? {startDay,endDay,periods} : null;
}

export function getWindow(hours, now, due, pickup, period) {
  const schedule = weeklySchedule(hours,period);
  if (!schedule) return {state:due<=now?"expired":"unknown",next:null,delay:null};
  const duration = pickup*MINUTE;
  const midnight = Math.floor((now+SHANGHAI_OFFSET)/DAY)*DAY-SHANGHAI_OFFSET;
  for (let day=midnight;day<midnight+8*DAY;day+=DAY) {
    const weekday=new Date(day+SHANGHAI_OFFSET).getUTCDay();
    const {startDay,endDay,periods}=schedule;
    if (!(startDay<=endDay ? weekday>=startDay&&weekday<=endDay : weekday>=startDay||weekday<=endDay)) continue;
    for (const [start,end] of periods) {
      const from=Math.max(now,day+start*MINUTE), to=day+end*MINUTE;
      if (from+duration>to) continue;
      const delay=Math.max(0,Math.ceil((from+duration-due)/MINUTE));
      return delay ? {state:due<=now?"expired":"short",next:from,delay}
        : {state:"open",from,to:Math.min(to,due),delay:0};
    }
  }
  return {state:due<=now?"expired":"unknown",next:null,delay:null};
}

function dominates(a,b) {
  // A missing counter cannot establish dominance.
  if (a.queue===null || b.queue===null) return false;
  const left=[Number(Boolean(a.colorChange)),a.delay,a.queue,a.unverified];
  const right=[Number(Boolean(b.colorChange)),b.delay,b.queue,b.unverified];
  return left.every((value,index)=>value<=right[index]) && left.some((value,index)=>value<right[index]);
}

export function compare(snapshot, request, now=Date.now()) {
  const material = snapshot.materials.find(item=>item.id===request.material);
  if (!material) return {sites:[],choices:[],denied:[],best:null};
  const rows = snapshot.sites.map(site=>{
    const colors=material.colors.filter(color=>color.sites.includes(site.name));
    const color=request.color ? colors.find(item=>item.id===request.color) : colors[0];
    const window=getWindow(site.hours,now,request.due,request.pickup,request.period);
    const withinWindow=window.state==="open" || window.state==="unknown";
    const alternative=colors.find(c=>c.name.includes("随机")) || colors[0];
    const change=color ? null : alternative;
    const validColor=Boolean(color||change);
    const reachable=withinWindow || (window.delay!==null && window.delay<=7*24*60);
    const edits=validColor && reachable ? {
      colorChange:change,delay:window.delay || 0,queue:site.queue,unverified:Number(window.state==="unknown"),
      site:site.name,deadline:request.due+(window.delay||0)*MINUTE
    } : null;
    return {...site,color,colors,window,edits,eligible:Boolean(color)&&withinWindow};
  });
  const choices=rows.filter(row=>row.edits && (row.edits.colorChange || row.edits.delay)).map(row=>row.edits);
  const canUse=option=>(request.allowColor || !option.colorChange) &&
    (!option.delay || request.allowDelay && option.delay<=(request.maxDelay??Infinity));
  const permitted=choices.filter(canUse);
  const feasible=rows.filter(row=>row.eligible);
  const baseline=feasible.map(row=>row.edits);
  const frontier=permitted.filter(option=>![...baseline,...permitted].some(other=>dominates(other,option)));
  frontier.sort((a,b)=>Number(Boolean(a.colorChange))-Number(Boolean(b.colorChange)) || a.delay-b.delay ||
    (a.queue??Infinity)-(b.queue??Infinity));
  const verified=feasible.filter(row=>row.window.state==="open");
  const shortlist=verified.length ? verified : feasible;
  const known=shortlist.every(row=>row.queue!==null);
  const lowest=known && shortlist.length ? Math.min(...shortlist.map(site=>site.queue)) : null;
  const best=lowest!==null ? shortlist.filter(site=>site.queue===lowest).map(site=>site.name) : [];
  return {sites:rows,choices:frontier,denied:choices.filter(option=>!canUse(option)),best,
    feasible:feasible.length,material};
}

export function differences(previous,current) {
  if (!previous) return [];
  const changes=[];
  const before=new Map(previous.sites.map(site=>[site.name,site]));
  for (const site of current.sites) {
    const last=before.get(site.name);
    if (!last) continue;
    if (last.queue!==null && site.queue!==null && last.queue!==site.queue)
      changes.push(`${site.name}排队 ${last.queue} → ${site.queue}`);
    if ((last.queue===null)!==(site.queue===null))
      changes.push(`${site.name}的排队数据${site.queue===null?"暂缺":"已恢复"}`);
    if (Boolean(last.color)!==Boolean(site.color))
      changes.push(`${site.name}${site.color?"新增":"暂停"}所选颜色的供应`);
    if (last.window.state!==site.window.state)
      changes.push(`${site.name}的取件窗口判断已变化`);
  }
  return changes;
}
