(()=>{
const COLS=['superAdmins','hostels','rooms','residents','payments','expenses','ownerNotifications','adminNotifications'];
let token='',snap=new Map(),timer;
const val=id=>document.getElementById(id).value.trim();
const raw=id=>document.getElementById(id).value;
function call(url,body){
  const x=new XMLHttpRequest();let r={};
  try{x.open('POST',url,false);if(token)x.setRequestHeader('Authorization','Bearer '+token);x.send(JSON.stringify(body));r=JSON.parse(x.responseText)}catch{r={error:'Cannot reach the server.'}}
  return r;
}
function rows(){
  const m=new Map();
  for(const c of COLS)for(const o of state[c])m.set(c+'|'+o.id,[c,o]);
  if(state.upi)m.set('upi|upi',['upi',{...state.upi,id:'upi'}]);
  return m;
}
const take=()=>{snap=new Map([...rows()].map(([k,[,o]])=>[k,JSON.stringify(o)]))};
function merge(d){
  for(const c of COLS){
    const old=new Map(state[c].map(o=>[o.id,o]));
    state[c]=d[c].map(n=>{const o=old.get(n.id);if(!o)return n;for(const k in o)if(!(k in n))delete o[k];return Object.assign(o,n)});
  }
  if(d.upi)state.upi=d.upi;
  take();
}
async function pull(draw=true){
  const t=token,res=await fetch('/api/state',{headers:t?{Authorization:'Bearer '+t}:{}});
  if(t!==token)return;
  if(res.status===401){handleLogout();return}
  if(!res.ok)return;
  merge(await res.json());
  if(draw&&state.currentUser&&!document.activeElement?.matches('#app input,#app select,#app textarea'))render();
}
saveState=()=>{
  const now=rows(),ops=[];
  for(const [k,[col,o]] of now)if(JSON.stringify(o)!==snap.get(k))ops.push({col,id:o.id,data:o,isNew:!snap.has(k)});
  for(const k of snap.keys())if(!now.has(k)){const [col,id]=k.split('|');ops.push({col,id,data:null})}
  if(!ops.length)return;
  ops.sort((a,b)=>COLS.indexOf(a.col)-COLS.indexOf(b.col));
  const r=call('/api/sync',{ops});
  if(r.error){showToast(r.error,'error');pull(false);return}
  for(const [,o] of rows().values())for(const k of ['id','hostelId','roomId','residentId'])if(r.renames[o[k]])o[k]=r.renames[o[k]];
  if(r.token)token=r.token;
  take();
  if(r.denied)setTimeout(()=>pull(false));
};
function adopt(r,pass){
  token=r.token;merge(r.data);
  const h=state.hostels.find(x=>x.id===r.ref.hostelId);
  const a=r.ref.kind==='sa'?state.superAdmins.find(x=>x.id===r.ref.id):r.ref.kind==='owner'?h.owner:h.staff.find(s=>s.id===r.ref.id);
  a.password=pass;take();
}
const login=handleLogin;
handleLogin=e=>{
  e.preventDefault();token='';
  const pass=raw('login-pass'),r=call('/api/login',{id:val('login-id'),password:pass});
  if(r.error)return showToast(r.error,'error');
  if(r.token)adopt(r,pass);
  login(e);
};
const register=submitPublicRegistration;
submitPublicRegistration=(e,plan)=>{
  e.preventDefault();token='';
  const pass=raw('pub-password'),r=call('/api/lookup',{phone:val('pub-phone'),email:val('pub-email'),password:pass});
  if(r.error)return showToast(r.error,'error');
  if(r.token)adopt(r,pass);
  register(e,plan);
};
const logout=handleLogout;
handleLogout=()=>{logout();token='';for(const c of COLS)state[c]=[];take();pull(false)};
const change=(cur,next)=>e=>{
  e.preventDefault();
  const r=call('/api/password',{current:raw(cur),next:raw(next)});
  showToast(r.error||'Password updated successfully.',r.error?'error':'success');
  if(!r.error)e.target.reset();
};
submitOwnerPasswordChange=change('own-curr-pass','own-new-pass');
submitStaffPasswordUpdate=change('stf-curr-p','stf-new-p');
submitForgotPassword=e=>{
  e.preventDefault();
  const r=call('/api/forgot',{id:val('fp-identifier')});
  closeModal();showToast(r.error||'Reset request sent to support.',r.error?'error':'success');
};
new EventSource('/api/events').onmessage=()=>{clearTimeout(timer);timer=setTimeout(pull,250)};
pull(false);
})();
