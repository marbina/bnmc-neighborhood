import {Neighborhood as N} from './community.mjs';
const CENTER={lat:42.8963,lng:-78.8689};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const error=message=>Object.assign(Error(message),{status:400});
export function safeWebsite(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&Boolean(u.hostname)&&value.length<=500;}catch{return false;}}
export function validateHospital(p){
 if(!p||typeof p!=='object'||Array.isArray(p))throw error('Invalid hospital information.');
 const clean={};
 for(const [key,max,required] of [['name',120,true],['address',200,true],['website',500,true],['source_url',500,true],['phone',40,false],['entrance_notes',500,false],['parking_notes',500,false]]){
  const v=p[key]??'';if(typeof v!=='string'||v.length>max||required&&!v.trim())throw error('Please provide a valid '+key.replaceAll('_',' ')+'.');clean[key]=v.trim();
 }
 if(!safeWebsite(clean.website)||!safeWebsite(clean.source_url))throw error('Use HTTPS website and source links without embedded credentials.');
 if(clean.phone&&!/^[+0-9(). x-]{5,40}$/i.test(clean.phone))throw error('Enter a public telephone number.');
 if(!Number.isFinite(p.lat)||!Number.isFinite(p.lng)||N.meters(CENTER,p)>4828.032)throw error('Hospital locations must be within three miles of campus.');
 clean.lat=p.lat;clean.lng=p.lng;
 const aliases=p.aliases??[];if(!Array.isArray(aliases)||aliases.length>10||aliases.some(a=>typeof a!=='string'||!a.trim()||a.length>120))throw error('Use up to 10 alternate names, each at most 120 characters.');
 clean.aliases=[...new Set(aliases.map(a=>a.trim()))];clean.accessibility=N.metadata({accessibility:p.accessibility}).accessibility;
 return clean;
}
export function publicHospitals(rows){return rows.filter(r=>r.is_published===true&&r.data&&Number.isFinite(r.data.lat)&&Number.isFinite(r.data.lng)&&N.meters(CENTER,r.data)<=4828.032).map(r=>({id:r.id,revision:r.revision,...r.data,last_verified_at:r.last_verified_at}));}
export async function readHospitals(sb){return publicHospitals(await sb('/rest/v1/hospitals?is_published=eq.true&select=id,data,revision,is_published,last_verified_at&order=id&limit=1000'));}
export const hospitalOrigins=items=>items.map(h=>({id:'hospital/'+h.id,name:h.name,aliases:h.aliases,lat:h.lat,lng:h.lng}));
export function searchHospitals(items,p,origin,radius){
 const normalize=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const terms=normalize(p.query||'').split(' ').filter(Boolean);
 return items.filter(h=>N.meters(CENTER,h)<=radius&&terms.every(t=>normalize([h.name,h.address,...h.aliases||[]].join(' ')).includes(t))&&(!p.max_walk||N.walking(origin,h).minutes<=p.max_walk)&&(!p.step_free||h.accessibility?.step_free==='yes')).sort((a,b)=>N.walking(origin,a).minutes-N.walking(origin,b).minutes);
}
export async function hospitalRoutes({path,req,send,body,sb,bearer,publicRead=false}){
 if(path==='/api/hospitals'&&req.method==='GET'){send(200,await readHospitals(sb));return true;}
 if(publicRead)return false;
 if(path==='/api/hospital-requests'&&req.method==='GET'){
  const mine=new URL(req.url,'http://localhost').searchParams.get('mine')==='1';
  if(!mine&&!await sb('/rest/v1/rpc/is_hospital_reviewer',{method:'POST',token:bearer,body:{}})){send(403,{error:'A general BNMC approver account is required.'});return true;}
  const data=await sb('/rest/v1/rpc/hospital_request_queue',{method:'POST',token:bearer,body:{p_mine:mine}});send(200,data);return true;
 }
 if(path==='/api/hospital-requests'&&req.method==='POST'){
  const p=await body();if(!p||!['upsert','unpublish','report'].includes(p.action)||p.hospital_id!==null&&p.hospital_id!==undefined&&!uuid.test(p.hospital_id)||!Number.isInteger(p.expected_revision??0)||(p.expected_revision??0)<0)throw error('Invalid hospital request.');
  if(typeof p.note!=='string'||p.note.trim().length<10||p.note.length>1000)throw error('Explain the change or problem in 10–1,000 characters.');
  const payload=p.action==='upsert'?validateHospital(p.data):{};
  const id=await sb('/rest/v1/rpc/submit_hospital_request',{method:'POST',token:bearer,body:{p_hospital:p.hospital_id||null,p_revision:p.expected_revision??0,p_action:p.action,p_payload:payload,p_note:p.note.trim()}});send(201,{id});return true;
 }
 const match=path.match(/^\/api\/hospital-requests\/([0-9a-f-]{36})\/review$/);
 if(match&&uuid.test(match[1])&&req.method==='POST'){
  const p=await body();if(!['approve','reject'].includes(p?.decision)||typeof p.comment!=='string'||p.comment.trim().length<10||p.comment.length>1000||p.decision==='approve'&&p.verified!==true)throw error('Confirm the source check and provide a review note of 10–1,000 characters.');
  const result=await sb('/rest/v1/rpc/review_hospital_request',{method:'POST',token:bearer,body:{p_request:match[1],p_decision:p.decision,p_comment:p.comment.trim(),p_verified:p.verified===true}});send(200,{status:result});return true;
 }
 return false;
}
