// Business owners: claim a listing, propose hours/photo/website/phone, staff approve (migration 018).
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const error=(message,status=400)=>Object.assign(Error(message),{status});
const text=(v,max,label,required=false)=>{if(v===undefined||v===null)v='';if(typeof v!=='string'||v.trim().length>max||required&&!v.trim())throw error(label);return v.trim();};

export function validateClaim(p){
 return {
  p_name:text(p?.contact_name,100,'Enter your name (up to 100 characters).',true),
  p_title:text(p?.role_title,100,'Shorten your role or title.'),
  p_phone:(()=>{const v=text(p?.business_phone,40,'Enter a valid business phone number.');if(v&&!/^[+0-9(). xX-]{5,40}$/.test(v))throw error('Enter a valid business phone number.');return v;})(),
  p_evidence:(()=>{const v=text(p?.evidence,1000,'Tell staff how to confirm you manage this business (10–1,000 characters).',true);if(v.length<10)throw error('Tell staff how to confirm you manage this business (10–1,000 characters).');return v;})()
 };
}
export function validateOwnerChanges(p){
 if(!p||typeof p!=='object'||Array.isArray(p))throw error('Nothing to update.');
 const out={};
 if(p.hours!==undefined)out.hours=text(p.hours,120,'Keep hours to 120 characters.');
 if(p.phone!==undefined){out.phone=text(p.phone,40,'Enter a valid phone number.');if(out.phone&&!/^[+0-9(). xX-]{5,40}$/.test(out.phone))throw error('Enter a valid phone number.');}
 if(p.website!==undefined){out.website=text(p.website,500,'Use a website address starting with https://.');if(out.website&&!/^https:\/\/[^/@\s]+([/:?#]\S*)?$/.test(out.website))throw error('Use a website address starting with https://.');}
 if(p.image_url!==undefined){out.image_url=text(p.image_url,500,'Use a photo link starting with https://.');if(out.image_url&&(!/^https:\/\/\S+$/.test(out.image_url)||/\.svg(\?|#|$)/i.test(out.image_url)))throw error('Use a photo link starting with https:// (PNG, JPEG, WebP or GIF).');}
 if(!Object.keys(out).length)throw error('Nothing to update.');
 return out;
}
const decision=d=>{if(!['approve','reject','revoke'].includes(d))throw error('Choose approve or reject.');return d;};
// Database messages raised on purpose by migration 018 are written for people; pass them through.
async function call(sb,path,options){try{return await sb(path,options);}catch(e){if(e.upstream===400&&e.dbMessage)throw error(e.dbMessage);throw e;}}

export async function ownerRoutes({path,req,send,body,sb,bearer,publicRead=false}){
 if(path==='/api/owner/managed'&&req.method==='GET'){
  let ids=[];try{ids=(await sb('/rest/v1/rpc/owner_managed_listings',{method:'POST',body:{}}))||[];}catch{ids=[];}
  send(200,ids.map(r=>typeof r==='string'?r:r.owner_managed_listings).filter(Boolean));return true;
 }
 if(publicRead)return false;
 const claim=path.match(/^\/api\/listings\/([0-9a-f-]{36})\/claim$/);
 if(claim&&uuid.test(claim[1])&&req.method==='POST'){
  const id=await call(sb,'/rest/v1/rpc/submit_listing_claim',{method:'POST',token:bearer,body:{p_listing:claim[1],...validateClaim(await body())}});send(201,{id});return true;
 }
 if(path==='/api/owner/claims'&&req.method==='GET'){send(200,await sb('/rest/v1/rpc/my_listing_claims',{method:'POST',token:bearer,body:{}}));return true;}
 const update=path.match(/^\/api\/owner\/listings\/([0-9a-f-]{36})\/update$/);
 if(update&&uuid.test(update[1])&&req.method==='POST'){
  const id=await call(sb,'/rest/v1/rpc/submit_owner_update',{method:'POST',token:bearer,body:{p_listing:update[1],p_changes:validateOwnerChanges(await body())}});send(201,{id});return true;
 }
 if(path==='/api/owner/review'&&req.method==='GET'){send(200,await sb('/rest/v1/rpc/owner_review_queue',{method:'POST',token:bearer,body:{}}));return true;}
 const review=path.match(/^\/api\/owner\/(claims|updates)\/([0-9a-f-]{36})\/review$/);
 if(review&&uuid.test(review[2])&&req.method==='POST'){
  const p=await body();const d=decision(p?.decision);const note=text(p?.note,1000,'Keep the note to 1,000 characters.');
  if(d!=='approve'&&!note)throw error('Add a note explaining the decision.');
  if(review[1]==='updates'&&d==='revoke')throw error('Choose approve or reject.');
  const fn=review[1]==='claims'?'review_listing_claim':'review_owner_update';
  const result=await call(sb,'/rest/v1/rpc/'+fn,{method:'POST',token:bearer,body:{[review[1]==='claims'?'p_claim':'p_update']:review[2],p_decision:d,p_note:note||null}});
  send(200,{ok:true,result});return true;
 }
 return false;
}
