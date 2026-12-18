const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {DatabaseSync}=require('node:sqlite');
const file=f=>path.join(__dirname,f);
fs.mkdirSync(file('data'),{recursive:true});
const db=new DatabaseSync(file('data/app.db'));
db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS rec(col TEXT,id TEXT,data TEXT,PRIMARY KEY(col,id))');
const COLS=['superAdmins','hostels','rooms','residents','payments','expenses','ownerNotifications','adminNotifications'];
const NEWEST=/Notifications\.unshift/.test(fs.readFileSync(file('public/index.html'),'utf8'));
const all=c=>db.prepare(`SELECT data FROM rec WHERE col=? ORDER BY rowid ${NEWEST&&c.endsWith('Notifications')?'DESC':''}`).all(c).map(r=>JSON.parse(r.data));
const get=(c,id)=>{const r=db.prepare('SELECT data FROM rec WHERE col=? AND id=?').get(c,String(id));return r&&JSON.parse(r.data)};
const put=(c,o)=>db.prepare('INSERT INTO rec VALUES(?,?,?) ON CONFLICT(col,id) DO UPDATE SET data=excluded.data').run(c,String(o.id),JSON.stringify(o));
const hash=(p,s=crypto.randomBytes(16).toString('hex'))=>s+'$'+crypto.scryptSync(String(p),s,32).toString('hex');
const check=(p,h)=>!!h&&crypto.timingSafeEqual(Buffer.from(hash(p,h.split('$')[0])),Buffer.from(h));
const BAD={'<':'‹','>':'›','"':'”',"'":'’','`':'‘'};
const clean=(v,k)=>k==='password'?v:typeof v==='string'?v.replace(/[<>"'`]/g,c=>BAD[c]):Array.isArray(v)?v.map(x=>clean(x)):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([a,b])=>[a,clean(b,a)])):v;
const accounts=(c,o)=>!o?[]:c==='superAdmins'?[['sa',o]]:c==='hostels'?[['owner',o.owner||{}],...(o.staff||[]).map(s=>[s.id,s])]:[];
const strip=(c,o)=>{const x=structuredClone(o);accounts(c,x).forEach(([,a])=>delete a.password);return x};

if(process.argv[2]==='reset'){
  const [login,pw]=process.argv.slice(3);let n=0;
  for(const c of ['superAdmins','hostels'])for(const o of all(c)){let hit=0;
    for(const [,a] of accounts(c,o))if([a.username,a.email,a.mobile].includes(login)){a.password=hash(pw);hit=++n}
    if(hit)put(c,o)}
  console.log(n+' account(s) updated');process.exit();
}
if(process.argv[2]==='addadmin'){
  const [email,pw,name]=process.argv.slice(3);
  if(!email||!pw||!/^\S+@\S+\.\S+$/.test(email)||pw.length<6){console.log('Usage: node server.js addadmin <email> <password (min 6 chars)> ["Full Name"]');process.exit(1)}
  if(find(a=>String(a.email).toLowerCase()===email.toLowerCase()).length){console.log('That email is already in use.');process.exit(1)}
  put('superAdmins',{id:'SA-'+Date.now(),name:name||'Administrator',email,password:hash(pw)});
  console.log('Super admin created: '+email);process.exit();
}
if(!all('superAdmins').length){
  const email=process.env.ADMIN_EMAIL||'admin@example.com',pw=process.env.ADMIN_PASSWORD||crypto.randomBytes(9).toString('base64url');
  put('superAdmins',{id:'SA-01',name:'Administrator',email,password:hash(pw)});
  console.log(`Admin created: ${email} / ${pw}`);
}

const sessions=new Map(),clients=new Set(),fails=new Map();
const session=ref=>{const t=crypto.randomBytes(24).toString('hex');sessions.set(t,{ref,exp:Date.now()+432e5});return t};
function who(ref){
  if(!ref)return null;
  if(ref.kind==='sa'){const a=get('superAdmins',ref.id);return a&&{...ref,main:!a.isSub}}
  const h=get('hostels',ref.hostelId);if(!h)return null;
  if(ref.kind==='owner')return ref;
  const s=(h.staff||[]).find(s=>s.id===ref.id);return s&&{...ref,add:s.permission==='add_member'};
}
function view(u){
  const d={upi:get('upi','upi')};
  for(const c of COLS){
    let l=!u?[]:all(c);
    if(u&&u.kind!=='sa')l=c.endsWith('s')&&['superAdmins','adminNotifications'].includes(c)?[]:l.filter(o=>(c==='hostels'?o.id:o.hostelId)===u.hostelId);
    if(u?.kind==='staff'){
      if(['payments','expenses'].includes(c))l=[];
      if(c==='residents')l=l.map(({id,hostelId,roomId,status,bedNumber})=>({id,hostelId,roomId,status,bedNumber}));
    }
    d[c]=l.map(o=>strip(c,o));
  }
  return d;
}
function allowed(u,c,data,old){
  if(!COLS.includes(c)&&c!=='upi')return false;
  if(u.kind==='sa')return u.main||!['superAdmins','upi'].includes(c);
  if(c==='adminNotifications')return !!data&&!old;
  if([data,old].some(o=>o&&(c==='hostels'?o.id:o.hostelId)!==u.hostelId))return false;
  if(u.kind==='owner')return c==='hostels'?!!data:['rooms','residents','payments','expenses','ownerNotifications'].includes(c);
  return !!data&&!old&&(c==='ownerNotifications'||(u.add&&['residents','payments'].includes(c)));
}
function sync(ref,ops){
  const renames={},out={renames};let changed=false;
  for(let {col,id,data,isNew} of ops){
    if(data){data=clean(data);for(const k of ['id','hostelId','roomId','residentId'])if(renames[data[k]])data[k]=renames[data[k]];id=data.id}
    let old=get(col,id);
    if(!ref){
      if(col!=='hostels'||!isNew||!data){out.denied=true;continue}
      for(const h of all('hostels'))if(h.status==='Rejected'&&(h.owner.mobile===data.owner.mobile||h.owner.email===data.owner.email))db.prepare('DELETE FROM rec WHERE col=? AND id=?').run('hostels',h.id);
      old=get(col,id);
    }
    if(isNew&&old&&data&&col!=='upi'){renames[id]=data.id=id+'-'+crypto.randomBytes(3).toString('hex');id=data.id;old=undefined}
    if(!ref){
      Object.assign(data,{status:'Payment Pending',staff:[],payments:[]});delete data.subscriptionEnd;
      ref={kind:'owner',hostelId:id,id:data.owner.id};out.token=session(ref);out.ref=ref;
    }else{const u=who(ref);if(!u||!allowed(u,col,data,old)){out.denied=true;continue}}
    if(data){
      const prev=new Map(accounts(col,old));
      for(const [k,a] of accounts(col,data)){const p=a.password?hash(a.password):prev.get(k)?.password;if(p)a.password=p}
      put(col,data);
    }else db.prepare('DELETE FROM rec WHERE col=? AND id=?').run(col,String(id));
    changed=true;
  }
  if(changed)notify();
  return out;
}
const notify=()=>clients.forEach(r=>r.write('data: 1\n\n'));
function find(match){
  const list=[];
  for(const a of all('superAdmins'))list.push([{kind:'sa',id:a.id},a]);
  for(const h of all('hostels')){list.push([{kind:'owner',hostelId:h.id,id:h.owner.id},h.owner,h]);for(const s of h.staff||[])list.push([{kind:'staff',hostelId:h.id,id:s.id},s])}
  return list.filter(([,a,h])=>match(a,h));
}
const signIn=ref=>({token:session(ref),ref,data:view(who(ref))});

http.createServer((req,res)=>{
  const send=(code,obj)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(obj))};
  const url=req.url.split('?')[0];
  if(url==='/api/events'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','X-Accel-Buffering':'no'});res.write('\n');clients.add(res);return req.on('close',()=>clients.delete(res))}
  if(url==='/'||url==='/sync.js'){res.writeHead(200,{'Content-Type':url==='/'?'text/html; charset=utf-8':'text/javascript'});return fs.createReadStream(file('public/'+(url==='/'?'index.html':'sync.js'))).pipe(res)}
  let body='';
  req.on('data',d=>{body+=d;if(body.length>1e7)req.destroy()});
  req.on('end',()=>{try{
    const b=body?JSON.parse(body):{},s=sessions.get((req.headers.authorization||'').slice(7));
    const ref=s&&s.exp>Date.now()&&who(s.ref)?s.ref:null;
    if(req.headers.authorization&&!ref)return send(401,{error:'Session ended. Please sign in again.'});
    if(url==='/api/state')return send(200,view(who(ref)));
    if(url==='/api/sync')return send(200,sync(ref,b.ops));
    if(url==='/api/login'){
      const id=String(b.id).toLowerCase(),f=fails.get(id)||{n:0,t:Date.now()};
      if(Date.now()-f.t>9e5){f.n=0;f.t=Date.now()}
      if(f.n>=10)return send(429,{error:'Too many attempts. Try again in 15 minutes.'});
      const m=find(a=>[a.username,a.email,a.mobile].some(v=>v&&String(v).toLowerCase()===id)).find(([,a])=>check(b.password,a.password));
      if(!m){f.n++;fails.set(id,f);return send(200,{})}
      fails.delete(id);return send(200,signIn(m[0]));
    }
    if(url==='/api/lookup'){
      const m=find((a,h)=>h&&h.status!=='Rejected'&&(a.mobile===b.phone||String(a.email).toLowerCase()===String(b.email).toLowerCase()))[0];
      if(!m)return send(200,{});
      return check(b.password,m[1].password)?send(200,signIn(m[0])):send(409,{error:'This mobile or email is already registered. Please sign in.'});
    }
    if(url==='/api/password'&&ref){
      const col=ref.kind==='sa'?'superAdmins':'hostels',o=get(col,ref.kind==='sa'?ref.id:ref.hostelId);
      const a=accounts(col,o).find(([k])=>k===(ref.kind==='staff'?ref.id:ref.kind))[1];
      if(!check(b.current,a.password))return send(400,{error:'Current password is incorrect.'});
      if(String(b.next).length<6)return send(400,{error:'Use at least 6 characters.'});
      a.password=hash(b.next);put(col,o);return send(200,{});
    }
    if(url==='/api/forgot'){
      put('adminNotifications',{id:'ADM-'+crypto.randomUUID(),hostelId:null,type:'system',message:'Password reset requested for '+clean(String(b.id).slice(0,80)),time:new Date().toLocaleString('en-IN'),read:false});
      notify();return send(200,{});
    }
    send(404,{error:'Not found'});
  }catch(e){console.error(e);send(400,{error:'Request failed'})}});
}).listen(process.env.PORT||3000,()=>console.log('Running on port '+(process.env.PORT||3000)));
