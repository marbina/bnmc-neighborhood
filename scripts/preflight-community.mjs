if(process.env.DEMO_MODE==='true'){console.log('Browser-only demo mode; shared database preflight skipped.');}else{
// Run inside the existing container: it already has the correct environment.
const url=process.env.SUPABASE_URL?.replace(/\/$/,'');
if(!url||!process.env.SUPABASE_PUBLISHABLE_KEY)throw Error('Supabase must be configured before deploying the shared-data version.');
// BNMC lives in the bnmc schema after migration 016 (and once "bnmc" is exposed); public before that.
const inBnmc=(await fetch(url+'/rest/v1/listings?select=id&limit=0',{headers:{apikey:process.env.SUPABASE_PUBLISHABLE_KEY,'Accept-Profile':'bnmc'},signal:AbortSignal.timeout(10000)}).catch(()=>({ok:false}))).ok;
const P=inBnmc?{'Accept-Profile':'bnmc','Content-Profile':'bnmc'}:{};
console.log('BNMC data schema: '+(inBnmc?'bnmc':'public'));
const r=await fetch(url+'/rest/v1/listings?select=expires_at,event_end_at,accessibility,last_confirmed_at&limit=0',{headers:{...P,apikey:process.env.SUPABASE_PUBLISHABLE_KEY},signal:AbortSignal.timeout(10000)});
if(!r.ok)throw Error('Database preflight failed. Apply supabase/009_community_lifecycle.sql first, then check database connectivity and permissions.');
console.log('Community migration columns are available.');
const hospital=await fetch(url+'/rest/v1/hospitals?select=id,data,revision,is_published,last_verified_at&limit=0',{headers:{...P,apikey:process.env.SUPABASE_PUBLISHABLE_KEY},signal:AbortSignal.timeout(10000)});
if(!hospital.ok)throw Error('Hospital database preflight failed. Apply supabase/010_hospital_directory.sql before deploying 0.4.0 or later.');
console.log('Hospital migration 010 is available.');
const points=await fetch(url+'/rest/v1/rpc/valid_hospital_access_points',{method:'POST',headers:{...P,apikey:process.env.SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'},body:'{"p":[]}',signal:AbortSignal.timeout(10000)});
if(!points.ok)throw Error('Hospital access point preflight failed. Apply supabase/012_hospital_access_points.sql before deploying 0.5.0.');
console.log('Hospital access point migration 012 is available.');
const contacts=await fetch(url+'/rest/v1/rpc/hospital_contact_cards',{headers:{...P,apikey:process.env.SUPABASE_PUBLISHABLE_KEY},signal:AbortSignal.timeout(10000)});
if(!contacts.ok)throw Error('Hospital contact preflight failed. Apply supabase/013_hospital_contacts.sql before deploying 0.5.3.');
console.log('Hospital contact migration 013 is available.');
const roles=await fetch(url+'/rest/v1/role_audit?select=id&limit=0',{headers:{...P,apikey:process.env.SUPABASE_PUBLISHABLE_KEY},signal:AbortSignal.timeout(10000)});
if(roles.status===404)throw Error('Roles preflight failed. Apply supabase/014_roles_and_anchors.sql before deploying 0.6.0.');
console.log('Roles and anchors migration 014 is available.');
const staffFn=await fetch(url+'/rest/v1/rpc/bnmc_is_staff',{method:'POST',headers:{...P,apikey:process.env.SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(10000)});
if(staffFn.status===404)throw Error('Staff check preflight failed. Apply supabase/015_bnmc_staff_check.sql before deploying 0.6.1.');
console.log('BNMC staff check migration 015 is available.');
const kinds=await fetch(url+'/rest/v1/rpc/valid_hospital_data',{method:'POST',headers:{...P,apikey:process.env.SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'},body:JSON.stringify({p:{kind:'clinic',name:'Check',aliases:[],address:'1 Test St',website:'https://example.org/',source_url:'https://example.org/',phone:'',lat:42.9012,lng:-78.866,entrance_notes:'',parking_notes:'',accessibility:{}}}),signal:AbortSignal.timeout(10000)});
if(!kinds.ok||await kinds.json()!==true)throw Error('Place kinds preflight failed. Apply supabase/017_more_place_kinds.sql before deploying 0.9.0.');
console.log('Place kinds migration 017 is available.');
const owners=await fetch(url+'/rest/v1/rpc/owner_managed_listings',{method:'POST',headers:{...P,apikey:process.env.SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(10000)});
if(!owners.ok)throw Error('Business owner preflight failed. Apply supabase/018_listing_owners.sql before deploying 0.11.0.');
console.log('Business owner migration 018 is available.');

}
