import {differences} from "./planner.mjs";

const STATES = new Set(["open","short","unknown","expired"]);
const name = value => typeof value==="string" && value.length>0 && value.length<=64;

function hoursSignature(hours="") {
  let code=0;
  for(const ch of hours) code=(Math.imul(code,31)+ch.codePointAt(0))>>>0;
  return code;
}

export function encodeReference(result, at) {
  const sites=result.sites.filter(site=>name(site.name)).slice(0,12);
  return JSON.stringify([
    1,at,(result.best||[]).filter(site=>sites.some(row=>row.name===site)),
    sites.map(site=>[site.name,site.queue,Boolean(site.color),site.window.state,hoursSignature(site.hours)])
  ]);
}

export function decodeReference(raw, now=Date.now()) {
  if (!raw || raw.length>2500) return null;
  try {
    const [version,at,best,rows] = JSON.parse(raw);
    if (version!==1 || !Number.isSafeInteger(at) || at<=0 || at>now+300_000 ||
        !Array.isArray(best) || best.length>12 || !best.every(name) ||
        !Array.isArray(rows) || rows.length>12 ||
        !rows.every(row=>Array.isArray(row) && row.length===5 && name(row[0]) &&
          (row[1]===null || Number.isSafeInteger(row[1]) && row[1]>=0) &&
          typeof row[2]==="boolean" && STATES.has(row[3]) &&
          Number.isSafeInteger(row[4]) && row[4]>=0 && row[4]<=0xffffffff) ||
        new Set(rows.map(row=>row[0])).size!==rows.length || !best.every(site=>rows.some(row=>row[0]===site))) return null;
    return {at,best,sites:rows.map(([site,queue,matching,state,hours])=>({
      name:site,queue,color:matching,window:{state},hours
    }))};
  } catch {
    return null;
  }
}

export function reviewReference(reference,current) {
  const changes=differences(reference,current);
  const before=reference.best.filter(site=>!(current.best||[]).includes(site));
  const currentSites=new Set(current.sites.map(site=>site.name));
  for (const site of reference.sites)
    if (!currentSites.has(site.name)) changes.push(`${site.name}已从本次校方目录中消失`);
  const oldSites=new Map(reference.sites.map(site=>[site.name,site]));
  for (const site of current.sites) {
    const old=oldSites.get(site.name);
    if (!old) changes.push(`${site.name}出现在本次校方目录中`);
    else if(old.hours!==hoursSignature(site.hours)) changes.push(`${site.name}标注的开放时间有变化`);
  }
  return {changes, recommendationChanged:before.length>0 || reference.best.length!==(current.best||[]).length};
}
