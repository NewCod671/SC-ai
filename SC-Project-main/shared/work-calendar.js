// Fixed Thai office closures. Maintain variable/substitute dates per year here.
export const extraClosures = new Set([]);
const annual = new Set(["01-01","04-06","04-13","04-14","04-15","05-04","06-03","07-28","08-12","10-13","10-23","12-05","12-10","12-31"]);
export function isWorkday(time){
  const date=new Date(time);
  if(!Number.isFinite(date.getTime()) || [0,6].includes(date.getUTCDay()))return false;
  const iso=date.toISOString().slice(0,10);
  return !annual.has(iso.slice(5)) && !extraClosures.has(iso);
}
export function auditSchedule(start,days){
  if(!Number.isInteger(days)||days<1||days>60)throw Error("Choose 1–60 audit working days.");
  let t=Date.parse(start+"T00:00:00Z");
  if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==start)throw Error("Choose a valid audit start date.");
  const dates=[];
  for(;dates.length<days;t+=86400000)if(isWorkday(t))dates.push(new Date(t).toISOString().slice(0,10));
  return dates;
}
