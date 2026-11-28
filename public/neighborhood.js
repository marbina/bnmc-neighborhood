/* Shared, dependency-free listing lifecycle, walking estimates and calendar helpers. */
(function(root){
  const ACCESS={step_free:'Step-free entrance',accessible_bathroom:'Accessible restroom',accessible_parking:'Accessible parking',elevator:'Elevator',quiet_space:'Quiet space'};
  const DAYS={housing:30,parking:30,food:90};
  const escapeICal=s=>String(s??'').replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/;/g,'\\;').replace(/,/g,'\\,');
  const utc=s=>new Date(s).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
  function metadata(body){
    const accessibility={};const source=body.accessibility??{};
    if(!source||Array.isArray(source)||typeof source!=='object')throw Error('Invalid accessibility information.');
    for(const key of Object.keys(ACCESS)){const value=source[key]??'unknown';if(!['yes','no','unknown'].includes(value))throw Error('Choose yes, no or not known for accessibility.');accessibility[key]=value;}
    if(source.notes!==undefined&&(typeof source.notes!=='string'||source.notes.length>500))throw Error('Accessibility notes must be 500 characters or fewer.');
    accessibility.notes=(source.notes||'').trim();
    let event_end_at=null;
    if(body.category==='events'&&body.event_end_at){const start=Date.parse(body.event_at),end=Date.parse(body.event_end_at);if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>31*864e5)throw Error('Event end must be after the start and within 31 days.');event_end_at=new Date(end).toISOString();}
    return {accessibility,event_end_at};
  }
  function expiry(l){if(l.expires_at)return Date.parse(l.expires_at);if(l.category==='events'&&l.event_at)return Date.parse(l.event_end_at||new Date(Date.parse(l.event_at)+2*36e5).toISOString());const published=l.published_at||l.created_at;return published?Date.parse(published)+(DAYS[l.category]||30)*864e5:Infinity;}
  function active(l,now=Date.now()){return l.is_published!==false&&l.status!=='unavailable'&&l.status!=='withdrawn'&&expiry(l)>now;}
  function meters(a,b){const r=x=>x*Math.PI/180;const h=Math.sin(r(b.lat-a.lat)/2)**2+Math.cos(r(a.lat))*Math.cos(r(b.lat))*Math.sin(r(b.lng-a.lng)/2)**2;return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(1-h));}
  function walking(a,b){const distance=meters(a,b)*1.3;return {minutes:Math.max(1,Math.ceil(distance/80)),meters:Math.round(distance),estimated:true};}
  function dayKey(iso){return new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(iso));}
  function eventDays(l){if(!l.event_at)return [];let start=dayKey(l.event_at),end=dayKey(l.event_end_at?Date.parse(l.event_end_at)-1:l.event_at);const result=[];let d=new Date(start+'T12:00:00Z');for(let i=0;i<32;i++){const key=d.toISOString().slice(0,10);if(key>end)break;result.push(key);d.setUTCDate(d.getUTCDate()+1);}return result;}
  function fold(line){let rows=[],part='',bytes=0;for(const ch of line){const n=encodeURIComponent(ch).replace(/%[A-F0-9]{2}/gi,'x').length;if(bytes+n>75){rows.push(part);part=' ';bytes=1;}part+=ch;bytes+=n;}rows.push(part);return rows.join('\r\n');}
  function calendar(l){if(!l.event_at||!Number.isFinite(Date.parse(l.event_at)))throw Error('This event has no valid start time.');return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//BNMC Nearby//Neighborhood events//EN','CALSCALE:GREGORIAN','BEGIN:VEVENT','UID:'+escapeICal(l.id)+'@bnmc-nearby','DTSTAMP:'+utc(Date.now()),'DTSTART:'+utc(l.event_at),'DTEND:'+utc(l.event_end_at||Date.parse(l.event_at)+2*36e5),'SUMMARY:'+escapeICal(l.title),'LOCATION:'+escapeICal(l.address),'DESCRIPTION:'+escapeICal(l.description),'END:VEVENT','END:VCALENDAR',''].map(fold).join('\r\n');}
  function intent(text){const t=text.toLowerCase();const price=t.match(/(?:under|below|budget|max|up to)\s*\$?([\d,]+)/);const walk=t.match(/(?:within|under|up to|less than)?\s*(\d{1,2})\s*(?:-\s*)?(?:minute|min)(?:s)?(?:\s|-)*(?:walk|walking)/);return {category:/\b(park|parking|garage)\b/.test(t)?'parking':/\b(event|events|happening|calendar)\b/.test(t)?'events':/\b(food|coffee|lunch|eat|restaurant)\b/.test(t)?'food':/\b(apartment|apartments|apt|home|housing|room|condo|rent|rental)\b/.test(t)?'housing':null,budget:price?Number(price[1].replaceAll(',','')):0,walk:walk?Number(walk[1]):0,type:/\b(room|rooms)\b/.test(t)?'room':/\b(condo|buy|sale)\b/.test(t)?'sale':null,furnished:/furnished/.test(t),pets:/pet|cat friendly|dog friendly/.test(t),accessible:/accessible|step.free|wheelchair/.test(t),today:/\btoday\b/.test(t)};}
  function matches(l,p,origin,now=Date.now()) {const features=(l.details?.features||[]).join(' ').toLowerCase();return active(l,now)&&(!p.category||l.category===p.category)&&(!p.budget||(l.price!=null&&Number(l.price)<=p.budget))&&(!p.type||l.listing_type===p.type)&&(!p.walk||walking(origin,l).minutes<=p.walk)&&(!p.furnished||features.includes('furnished'))&&(!p.pets||/pet|cat|dog/.test(features))&&(!p.accessible||l.accessibility?.step_free==='yes')&&(!p.today||eventDays(l).includes(dayKey(now)));}
  root.Neighborhood={ACCESS,DAYS,metadata,expiry,active,meters,walking,dayKey,eventDays,calendar,intent,matches};
})(globalThis);
