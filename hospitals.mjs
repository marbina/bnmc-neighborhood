import {Neighborhood as N} from './community.mjs';
const CENTER={lat:42.8963,lng:-78.8689};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const error=message=>Object.assign(Error(message),{status:400});
export const ANCHOR_KINDS={hospital:'Hospital',clinic:'Doctor’s office / clinic',university:'University property',research:'Research institute',business:'Business',other:'Other'};
export const isHospital=h=>!h.kind||h.kind==='hospital';
export const ACCESS_KINDS={main_entrance:'Main entrance',emergency:'Emergency department',drop_off:'Patient drop-off',visitor_parking:'Visitor parking',accessible_entrance:'Accessible entrance',other:'Other access point'};
export function validateAccessPoints(list){
 if(list===undefined||list===null)return [];
 if(!Array.isArray(list)||list.length>12)throw error('Use up to 12 access points.');
 const ids=new Set();
 return list.map(a=>{
  if(!a||typeof a!=='object'||Array.isArray(a))throw error('Invalid access point.');
  if(typeof a.id!=='string'||!/^[a-z0-9-]{1,40}$/.test(a.id)||ids.has(a.id))throw error('Each access point needs a unique short ID.');ids.add(a.id);
  if(!Object.hasOwn(ACCESS_KINDS,a.kind))throw error('Choose an access point type.');
  const name=typeof a.name==='string'?a.name.trim():'';if(!name||name.length>120)throw error('Give each access point a name of up to 120 characters.');
  if(!Number.isFinite(a.lat)||!Number.isFinite(a.lng)||N.meters(CENTER,a)>4828.032)throw error('Access points must be within three miles of campus.');
  const level=a.level??'',notes=a.notes??'';if(typeof level!=='string'||level.length>20)throw error('Use a level of up to 20 characters, such as 1, G or P2.');if(typeof notes!=='string'||notes.length>300)throw error('Keep access point notes to 300 characters.');
  return {id:a.id,kind:a.kind,name,lat:a.lat,lng:a.lng,level:level.trim(),notes:notes.trim()};
 });
}
// Messages raised on purpose by BNMC's database functions that are safe to show staff as-is.
const FRIENDLY=[/^No account uses that email\./,/^Keep at least one active general approver\./,/^Enter a display name/,/^Choose housing, food, events or parking/,/^Provide a name/,/^Hospital not found$/];
const friendly=m=>typeof m==='string'&&FRIENDLY.some(r=>r.test(m))?(/^No account uses that email/.test(m)?'No account uses that email. Create it in Supabase → Authentication → Add user (tick Auto Confirm), or ask the person to sign in once, then try again.':m):null;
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
 clean.aliases=[...new Set(aliases.map(a=>a.trim()))];const points=validateAccessPoints(p.access_points);if(points.length)clean.access_points=points;if(p.kind!==undefined&&p.kind!=='hospital'){if(!Object.hasOwn(ANCHOR_KINDS,p.kind))throw error('Choose a type: hospital, doctor’s office, university property, research institute, business or other.');clean.kind=p.kind;}clean.accessibility=N.metadata({accessibility:p.accessibility}).accessibility;
 return clean;
}
export function publicHospitals(rows){return rows.filter(r=>r.is_published===true&&r.data&&Number.isFinite(r.data.lat)&&Number.isFinite(r.data.lng)&&N.meters(CENTER,r.data)<=4828.032).map(r=>({id:r.id,revision:r.revision,...r.data,last_verified_at:r.last_verified_at}));}
export async function readHospitals(sb){
 const [rows,contacts]=await Promise.all([sb('/rest/v1/hospitals?is_published=eq.true&select=id,data,revision,is_published,last_verified_at&order=id&limit=1000'),sb('/rest/v1/rpc/hospital_contact_cards').catch(()=>[])]);
 const cards=Array.isArray(contacts)?contacts:[];
 return publicHospitals(rows).map(h=>({...h,maintained_by:cards.filter(c=>c.hospital_id===h.id).map(c=>({name:String(c.display_name),title:String(c.title||''),organization:String(c.organization||'')}))}));
}
export function validateContact(p){
 if(!p||typeof p!=='object'||!uuid.test(p.hospital_id||''))throw error('Choose a hospital.');
 const out={hospital_id:p.hospital_id};
 for(const [k,max,req] of [['email',254,true],['display_name',100,true],['title',100,false],['organization',120,false]]){const v=p[k]??'';if(typeof v!=='string'||v.trim().length>max||req&&!v.trim())throw error(k==='email'?'Enter the person\'s sign-in email.':k==='display_name'?'Enter the name to show on the card.':'Shorten the '+k+'.');out[k]=v.trim();}
 if(!/^\S+@\S+\.\S+$/.test(out.email))throw error('Enter the person\'s sign-in email.');
 return out;
}
export const hospitalOrigins=items=>items.flatMap(h=>[{id:'hospital/'+h.id,name:h.name,aliases:h.aliases,lat:h.lat,lng:h.lng},...(h.access_points||[]).map(a=>({id:'hospital/'+h.id+'/'+a.id,name:h.name+' · '+a.name+(a.level?' (level '+a.level+')':''),aliases:[],kind:a.kind,lat:a.lat,lng:a.lng}))]);
// Access points nearest the origin first; a requested kind (e.g. emergency) is listed first.
export function accessPointsFor(h,origin,kind=''){return (h.access_points||[]).map(a=>({...a,label:ACCESS_KINDS[a.kind],walking:N.walking(origin,a)})).sort((a,b)=>(kind?(b.kind===kind)-(a.kind===kind):0)||a.walking.minutes-b.walking.minutes);}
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
 // Appointed contacts: general approvers manage; anyone signed in can see which hospitals they look after.
 if(path==='/api/hospital-contacts'&&req.method==='GET'){
  const mine=new URL(req.url,'http://localhost').searchParams.get('mine')==='1';
  if(!mine&&!await sb('/rest/v1/rpc/is_hospital_reviewer',{method:'POST',token:bearer,body:{}})){send(403,{error:'A general BNMC approver account is required.'});return true;}
  send(200,await sb('/rest/v1/hospital_contacts?is_active=eq.true&select=id,hospital_id,user_id,display_name,title,organization,created_at'+(mine?'&user_id=eq.'+encodeURIComponent((await sb('/auth/v1/user',{token:bearer})).id):'')+'&order=created_at',{token:bearer}));return true;
 }
 if(path==='/api/hospital-contacts'&&req.method==='POST'){
  const c=validateContact(await body());
  let id;try{id=await sb('/rest/v1/rpc/appoint_hospital_contact',{method:'POST',token:bearer,body:{p_hospital:c.hospital_id,p_email:c.email,p_name:c.display_name,p_title:c.title,p_org:c.organization}});}catch(e){if(e.upstream===400)throw error(friendly(e.dbMessage)||'Could not appoint this person. Check the email and try again.');throw e;}send(201,{id});return true;
 }
 // People & roles: general approvers only (enforced again in the database).
 if(path==='/api/people'&&req.method==='GET'){send(200,await sb('/rest/v1/rpc/people_and_roles',{method:'POST',token:bearer,body:{}}));return true;}
 if(path==='/api/people'&&req.method==='POST'){
  const p=await body();const email=typeof p?.email==='string'?p.email.trim():'',name=typeof p?.display_name==='string'?p.display_name.trim():'';
  if(!/^\S+@\S+\.\S+$/.test(email)||email.length>254)throw error('Enter the person\'s sign-in email.');
  if(!name||name.length>100)throw error('Enter a display name of up to 100 characters.');
  const cats=p.categories??[];if(!Array.isArray(cats)||cats.some(c=>!['housing','food','events','parking'].includes(c)))throw error('Choose housing, food, events or parking, or none for a general approver.');
  if(typeof p.is_active!=='boolean')throw error('Choose active or inactive.');
  try{await sb('/rest/v1/rpc/set_approver',{method:'POST',token:bearer,body:{p_email:email,p_name:name,p_categories:[...new Set(cats)],p_active:p.is_active}});}
  catch(e){if(e.upstream===400)throw error(friendly(e.dbMessage)||'Could not save. Check the email and try again.');throw e;}
  send(200,{ok:true});return true;
 }
 const contact=path.match(/^\/api\/hospital-contacts\/([0-9a-f-]{36})$/);
 if(contact&&uuid.test(contact[1])&&req.method==='DELETE'){await sb('/rest/v1/rpc/remove_hospital_contact',{method:'POST',token:bearer,body:{p_contact:contact[1]}});send(200,{ok:true});return true;}
 const match=path.match(/^\/api\/hospital-requests\/([0-9a-f-]{36})\/review$/);
 if(match&&uuid.test(match[1])&&req.method==='POST'){
  const p=await body();if(!['approve','reject'].includes(p?.decision)||typeof p.comment!=='string'||p.comment.trim().length<10||p.comment.length>1000||p.decision==='approve'&&p.verified!==true)throw error('Confirm the source check and provide a review note of 10–1,000 characters.');
  const result=await sb('/rest/v1/rpc/review_hospital_request',{method:'POST',token:bearer,body:{p_request:match[1],p_decision:p.decision,p_comment:p.comment.trim(),p_verified:p.verified===true}});send(200,{status:result});return true;
 }
 return false;
}
