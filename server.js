const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),{WebSocketServer}=require('ws');
const D=require('./data/players.json'),PUB=path.join(__dirname,'public'),TEAMS=['CSK','MI','RCB','KKR','DC','SRH','RR','PBKS','GT','LSG'];
const rooms={},where={},MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg'};

/* ---------- Accounts + game history (persisted to DATA_DIR/users.json) ---------- */
const DATA_DIR=process.env.DATA_DIR||path.join(__dirname,'data'),USERS_FILE=path.join(DATA_DIR,'users.json');
fs.mkdirSync(DATA_DIR,{recursive:true});
let users={};try{users=JSON.parse(fs.readFileSync(USERS_FILE,'utf8'))}catch(e){}
let saveT=null;
const flush=()=>{clearTimeout(saveT);saveT=null;try{fs.writeFileSync(USERS_FILE+'.tmp',JSON.stringify(users));fs.renameSync(USERS_FILE+'.tmp',USERS_FILE)}catch(e){console.error('save failed',e.message)}};
const save=()=>{if(!saveT)saveT=setTimeout(flush,400)};
for(const s of ['SIGINT','SIGTERM'])process.on(s,()=>{flush();process.exit(0)});
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const scrypt=(pw,salt)=>new Promise((ok,no)=>crypto.scrypt(pw,salt,32,(e,k)=>e?no(e):ok(k)));
const fails={};                                                       // login throttle per username
async function authenticate(m){
  const name=String(m.name||'').trim(),pw=String(m.pw||''),key=name.toLowerCase();
  if(!/^[A-Za-z0-9_]{3,16}$/.test(name))throw'Username: 3-16 letters, numbers or _';
  if(pw.length<6||pw.length>100)throw'Password must be at least 6 characters';
  if(m.mode==='register'){
    if(users[key])throw'That username is taken';
    const salt=crypto.randomBytes(16).toString('hex'),hash=(await scrypt(pw,salt)).toString('hex');
    if(users[key])throw'That username is taken';
    users[key]={name,salt,hash,tokens:[],hist:[],created:Date.now()};
  }else{
    const f=fails[key]||(fails[key]={n:0,until:0});
    if(Date.now()<f.until)throw'Too many attempts. Try again in a minute';
    const u=users[key];
    const ok=u&&crypto.timingSafeEqual(await scrypt(pw,u.salt),Buffer.from(u.hash,'hex'));
    if(!ok){if(++f.n>=5){f.n=0;f.until=Date.now()+60000}throw'Wrong username or password'}
    f.n=0;
  }
  const token=crypto.randomBytes(24).toString('hex'),u=users[key];
  u.tokens=u.tokens.concat(sha(token)).slice(-8);save();
  return{key,token};
}
const byToken=t=>{if(!t)return null;const h=sha(String(t));return Object.keys(users).find(k=>users[k].tokens.includes(h))||null};

const srv=http.createServer((q,s)=>{
  const u=q.url.split('?')[0],f=path.join(PUB,u==='/'?'index.html':u);
  if(!f.startsWith(PUB))return s.writeHead(403).end();
  fs.readFile(f,(e,d)=>{if(e)return s.writeHead(404).end('Not found');const x=path.extname(f);
    s.writeHead(200,{'Content-Type':MIME[x]||'text/plain','Cache-Control':x==='.html'?'no-cache':'public,max-age=86400'});s.end(d)});
});
const wss=new WebSocketServer({server:srv,maxPayload:64*1024});

const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a};

/* ---------- Pool balance ----------
   The auction pool is built with a realistic mix of roles and a fixed share of overseas players,
   so every pool size (30..150) has batters, keepers, all-rounders and bowlers in proportion. */
const SHARE={B:.28,W:.12,A:.24,O:.36},OV_SHARE=.30;
function makeOrder(n){
  n=Math.min(n,D.length);
  const by={};
  for(const r of 'BWAO')by[r]={ov:shuffle(D.map((_,i)=>i).filter(i=>D[i].r===r&&D[i].ov)),ind:shuffle(D.map((_,i)=>i).filter(i=>D[i].r===r&&!D[i].ov))};
  const av=r=>by[r].ov.length+by[r].ind.length,q={};let tot=0;
  for(const r in SHARE){q[r]=Math.min(av(r),Math.round(n*SHARE[r]));tot+=q[r]}
  while(tot<n)for(const r of 'OBAW')if(tot<n&&q[r]<av(r)){q[r]++;tot++}
  while(tot>n)for(const r of 'WABO')if(tot>n&&q[r]>0){q[r]--;tot--}
  const out=[];
  for(const r of 'BWAO'){
    let ov=Math.min(by[r].ov.length,Math.round(q[r]*OV_SHARE)),ind=q[r]-ov;
    if(ind>by[r].ind.length){ov+=ind-by[r].ind.length;ind=by[r].ind.length}
    out.push(...shuffle(by[r].ov.slice(0,ov).concat(by[r].ind.slice(0,ind))));
  }
  return out;
}

/* ---------- Squad rules (scale with squad size) ---------- */
const ruleFor=sq=>({
  ov:Math.max(2,Math.round(sq*.32)),                                  // max overseas (25 -> 8, like the IPL)
  min:{W:sq>=18?2:1,B:Math.round(sq*.2),A:Math.round(sq*.15),O:Math.round(sq*.25)},
  max:{W:Math.max(2,Math.round(sq*.16)),B:Math.round(sq*.4),A:Math.round(sq*.4),O:Math.round(sq*.5)}
});
// role counts + overseas + spin/pace bowling options (bowlers and all-rounders who bowl)
const cnt=t=>{const c={B:0,W:0,A:0,O:0,ov:0,S:0,P:0};t.pl.forEach(x=>{const p=D[x.i];c[p.r]++;if(p.ov)c.ov++;if(p.bt)c[p.bt]++});return c};
// can team t buy player p at amount a?
const can=(r,t,a,p)=>{
  if(t.pl.length>=r.sq)return false;
  const R=r.rule,c=cnt(t);c[p.r]++;if(p.ov)c.ov++;
  if(c.ov>R.ov||c[p.r]>R.max[p.r])return false;
  const left=r.sq-t.pl.length-1;
  const need=Object.keys(R.min).reduce((s,k)=>s+Math.max(0,R.min[k]-c[k]),0);
  if(need>left)return false;                                          // must still be able to reach every minimum
  return t.left-a>=.5*left-1e-9;                                      // keep 0.5 Cr per empty slot
};

/* ---------- Evaluation: player stats + squad balance ONLY (budget / purse is NOT part of it) ----------
   = average rating of the best XI + small credit for depth + balance bonuses (5 each, max 30):
     a keeper, 3+ batters, 2+ all-rounders, 3+ bowlers, 1+ spin option, 2+ pace options */
function score(t){
  const ps=t.pl.map(x=>D[x.i]).sort((a,b)=>b.k-a.k),c=cnt(t);
  return ps.slice(0,11).reduce((s,p)=>s+p.k,0)/11+ps.slice(11).reduce((s,p)=>s+p.k,0)*.05
    +(c.W>0?5:0)+(c.B>=3?5:0)+(c.A>=2?5:0)+(c.O>=3?5:0)+(c.S>=1?5:0)+(c.P>=2?5:0);
}
const ranking=r=>Object.entries(r.teams).map(([id,t])=>({id,t,s:score(t)})).sort((x,y)=>y.s-x.s);
function record(r,id,left){                                           // write one human's game into their history
  const u=users[id],t=r.teams[id];if(!u||!t)return;
  const rk=ranking(r),i=rk.findIndex(x=>x.id===id);if(i<0)return;
  u.hist.unshift({t:Date.now(),code:r.code,team:t.team,rank:i+1,of:rk.length,score:+rk[i].s.toFixed(1),budget:r.budget,left:+t.left.toFixed(2),sq:r.sq,done:!left,
    pl:t.pl.map(x=>{const p=D[x.i];return{id:p.id,n:p.n,r:p.r,ov:p.ov,bt:p.bt||null,bd:p.bd||null,p:x.p}}),
    top:rk.slice(0,10).map(x=>({team:x.t.team,name:x.t.name,s:+x.s.toFixed(1),bot:!!x.t.bot}))});
  u.hist=u.hist.slice(0,20);save();
}
function finish(r){
  r.status='done';r.cur=null;r.end=null;r.paused=null;
  if(!r.rec){r.rec=1;for(const [id,t] of Object.entries(r.teams))if(!t.bot&&!t.gone)record(r,id,false)}
}

const view=r=>({code:r.code,host:r.host,status:r.status,budget:r.budget,sq:r.sq,timer:r.timer,pool:r.order.length,order:r.order,res:r.res,rule:r.rule,bots:r.bots,paused:r.paused?r.paused.at:0,skips:Object.keys(r.skips||{}),end:r.end&&{votes:r.end.votes,until:r.end.until},
  teams:Object.fromEntries(Object.entries(r.teams).map(([k,t])=>[k,{...t,s:+score(t).toFixed(1)}])),idx:r.idx,cur:r.cur,log:r.log,
  P:Object.values(r.pl).map(p=>({id:p.id,name:p.name,team:p.team,mic:p.mic||0,vs:p.vs||'',on:!!p.ws})),now:Date.now()});
const bcast=(r,o)=>{r.t=Date.now();const m=JSON.stringify(o);Object.values(r.pl).forEach(p=>p.ws&&p.ws.readyState===1&&p.ws.send(m))};
const push=r=>bcast(r,{t:'state',R:view(r)});
const send=(ws,o)=>ws.readyState===1&&ws.send(JSON.stringify(o));
const err=(ws,m)=>send(ws,{t:'err',m});
const cp=r=>D[r.order[r.idx]];
const mn=r=>r.cur.by?r.cur.bid+.25:cp(r).base;
const humans=r=>Object.entries(r.teams).filter(([k,t])=>!t.bot&&!t.gone&&k!==r.host);
const REACT=['🔥','👏','😂','😮','💰','🏏','🎉','😎','🤯','😭','👍','🙌'];

function placeBid(r,id,a){const c=r.cur;r.skips={};c.bid=a;c.by=id;c.at=Date.now();c.endsAt=Date.now()+r.timer*1000;push(r)}
// skip vote: when every human is either the top bidder or has skipped, close this player now
function checkSkip(r){
  if(r.status!=='auction'||r.paused||r.cur.phase!=='bid')return;
  const hs=Object.entries(r.teams).filter(([k,t])=>!t.bot&&!t.gone);
  if(!hs.length||!Object.keys(r.skips).length)return;
  if(hs.every(([k])=>r.skips[k]||r.cur.by===k)){r.log.unshift('All players skipped');settle(r);r.cur.next=Date.now()+1500;push(r)}
}
function settle(r){
  const c=r.cur,p=cp(r);
  if(c.by){const t=r.teams[c.by];t.left-=c.bid;t.pl.push({i:r.order[r.idx],p:c.bid});r.res[r.idx]={b:c.by,p:c.bid};r.log.unshift(`${p.n} → ${t.team} (${t.name}) ₹${c.bid.toFixed(2)} Cr`)}
  else{r.res[r.idx]=0;r.log.unshift(`${p.n} unsold`)}
  c.phase='sold';c.next=Date.now()+4500;push(r);
}
function nextPlayer(r){
  r.idx++;r.bf={};r.skips={};
  const full=Object.values(r.teams).filter(t=>!t.gone).every(t=>t.pl.length>=r.sq);
  if(r.idx>=r.order.length||full)finish(r);
  else r.cur={phase:'bid',bid:0,by:null,at:Date.now(),endsAt:Date.now()+r.timer*1000+2500};
  push(r);
}

/* ---------- AI rivals (solo / small-room mode) ---------- */
function botValue(r,t,p,id){
  const f=r.bf[id]||(r.bf[id]=.7+Math.random()*.7),c=cnt(t),R=r.rule,unit=r.budget/r.sq;
  let v=p.base+Math.pow(p.k/100,2)*unit*1.2*f;
  if(c[p.r]<R.min[p.r])v*=1.35;else if(c[p.r]>=R.min[p.r]+2)v*=.6;     // fill gaps, avoid hoarding a role
  if((p.bt==='S'&&c.S<1)||(p.bt==='P'&&c.P<2))v*=1.2;                  // chase a missing spinner / pacer
  return Math.min(v,t.left*.35);
}
function botTick(r,n){
  const c=r.cur;if(c.phase!=='bid'||n<c.at+900)return;
  const p=cp(r);
  for(const [id,t] of Object.entries(r.teams)){
    if(!t.bot||c.by===id)continue;
    const a=mn(r),v=botValue(r,t,p,id);
    if(a>v)continue;
    const b=+(a+Math.floor((v-a)/4/.25)*.25).toFixed(2);               // jump toward its valuation so bidding wars stay short
    if(!can(r,t,b,p))continue;
    if(Math.random()<.4){placeBid(r,id,b);return}
  }
}

setInterval(()=>{
  const n=Date.now();
  for(const [k,r] of Object.entries(rooms)){
    if(n-r.t>3*3600e3){Object.keys(r.pl).forEach(id=>{if(where[id]===k)delete where[id]});delete rooms[k];continue}
    if(r.status!=='auction'||r.paused)continue;                        // a paused auction freezes every timer
    if(r.end&&n>r.end.until){r.end=null;r.log.unshift('End-game request timed out');push(r)}
    if(r.cur.phase==='bid'&&n>r.cur.endsAt)settle(r);
    else if(r.cur.phase==='sold'&&n>r.cur.next)nextPlayer(r);
    else if(r.cur.phase==='bid')botTick(r,n);
  }
},400);

function leave(id){
  const r=rooms[where[id]];delete where[id];if(!r)return;const p=r.pl[id];
  if(r.status==='lobby'){delete r.pl[id];if(!Object.keys(r.pl).length)delete rooms[r.code];else{if(r.host===id)r.host=Object.keys(r.pl)[0];push(r)}return}
  if(p){p.ws=null;p.mic=0;p.vs=''}
  if(r.status!=='auction'){push(r);return}
  const t=r.teams[id];
  if(t&&!t.gone){record(r,id,true);t.gone=true;r.log.unshift(`${t.name} left the auction`)}
  if(!t)delete r.pl[id];
  const live=Object.entries(r.teams).filter(([k,x])=>!x.bot&&!x.gone);
  if(!live.length){Object.keys(r.pl).forEach(k=>{if(where[k]===r.code)delete where[k]});delete rooms[r.code];return}
  if(r.host===id){r.host=live[0][0];r.end=null;r.log.unshift(`${r.teams[r.host].name} is now the host`)}
  delete r.skips[id];push(r);checkSkip(r);
}

wss.on('connection',ws=>{
  let id=null,tries=0;
  send(ws,{t:'init',D});
  const bind=key=>{                                                    // attach this socket to an account (and to its room, if any)
    id=key;send(ws,{t:'me',name:users[key].name});
    const r=rooms[where[id]];
    if(r&&r.pl[id]){const p=r.pl[id];p.ws=ws;p.mic=0;p.vs='';push(r);send(ws,{t:'chatlog',m:r.chat})}else send(ws,{t:'none'});
  };
  ws.on('message',raw=>{
    let m;try{m=JSON.parse(raw)}catch(e){return}
    if(!m||typeof m!=='object')return;
    if(m.t==='hi'){const k=byToken(m.token);if(k)bind(k);else send(ws,{t:'noauth'});return}
    if(m.t==='auth'){
      if(id)return err(ws,'Already logged in');
      if(++tries>25)return ws.close();
      authenticate(m).then(({key,token})=>{if(id)return;send(ws,{t:'authok',token});bind(key)},e=>send(ws,{t:'autherr',m:typeof e==='string'?e:'Something went wrong'}));
      return;
    }
    if(!id)return;
    if(m.t==='logout'){
      const u=users[id],h=sha(String(m.token||''));if(u){u.tokens=u.tokens.filter(x=>x!==h);save()}
      const r=rooms[where[id]];if(r&&r.status==='lobby')leave(id);
      else if(r&&r.pl[id]&&r.pl[id].ws===ws){r.pl[id].ws=null;r.pl[id].mic=0;r.pl[id].vs='';push(r)}
      id=null;send(ws,{t:'noauth'});return;
    }
    if(m.t==='hist'){send(ws,{t:'hist',h:users[id].hist});return}
    let r=rooms[where[id]];
    if(m.t==='create'){
      if(r)return;const name=users[id].name;
      let code;do{code=Array.from({length:4},()=>'ABCDEFGHJKMNPQRSTUVWXYZ'[Math.random()*23|0]).join('')}while(rooms[code]);
      const pool=[30,50,75,100,125,150].includes(+m.pool)?+m.pool:100,sq=[11,15,18,25].includes(+m.sq)?+m.sq:15;
      r=rooms[code]={code,host:id,status:'lobby',budget:[50,75,100,120,150].includes(+m.budget)?+m.budget:100,sq,rule:ruleFor(sq),pool,bots:Math.min(9,Math.max(0,+m.bots||0)),bf:{},
        timer:Math.min(30,Math.max(5,+m.timer||10)),order:makeOrder(pool),res:{},end:null,paused:null,pl:{},teams:{},idx:-1,cur:null,log:[],chat:[],t:Date.now()};
      r.pl[id]={id,name,team:null,ws,mic:0,vs:''};where[id]=code;push(r);return;
    }
    if(m.t==='join'){
      const q=rooms[String(m.code||'').trim().toUpperCase()];
      if(r)return;if(!q)return err(ws,'Room not found');
      if(q.status!=='lobby')return err(ws,'Auction already started');
      if(Object.keys(q.pl).length>=10)return err(ws,'Room is full (max 10)');
      q.pl[id]={id,name:users[id].name,team:null,ws,mic:0,vs:''};where[id]=q.code;push(q);send(ws,{t:'chatlog',m:q.chat});return;
    }
    if(!r)return;
    if(m.t==='leave'){leave(id);return}
    const me=r.pl[id];if(!me)return;
    // ----- chat, emoji reactions, voice signalling (any room member) -----
    if(m.t==='chat'){
      const text=String(m.text||'').trim().slice(0,200),n=Date.now();if(!text||n-(me.lc||0)<400)return;me.lc=n;
      const msg={id,name:me.name,team:me.team,text,ts:n};r.chat.push(msg);if(r.chat.length>80)r.chat.shift();bcast(r,{t:'chat',m:msg});return;
    }
    if(m.t==='react'){const n=Date.now();if(!REACT.includes(m.e)||n-(me.lr||0)<250)return;me.lr=n;bcast(r,{t:'react',e:m.e,name:me.name});return}
    if(m.t==='mic'){me.mic=[0,1,2].includes(+m.s)?+m.s:0;me.vs=me.mic?String(m.vs||'').slice(0,16):'';push(r);return}
    if(m.t==='rtc'){const to=r.pl[m.to];if(to&&to.ws&&JSON.stringify(m.d||0).length<20000)send(to.ws,{t:'rtc',from:id,d:m.d});return}
    // ----- lobby -----
    if(m.t==='pick'&&r.status==='lobby'){
      if(!TEAMS.includes(m.team)||Object.values(r.pl).some(p=>p.team===m.team&&p.id!==id))return;
      r.pl[id].team=m.team;push(r);
    }else if(m.t==='bots'&&r.status==='lobby'&&r.host===id){
      r.bots=Math.min(9,Math.max(0,+m.n||0));push(r);
    }else if(m.t==='start'&&r.status==='lobby'&&r.host===id){
      const ps=Object.values(r.pl).filter(p=>p.team);
      if(!ps.length)return err(ws,'Pick your franchise first');
      const nb=Math.min(r.bots,10-ps.length);
      if(ps.length+nb<2)return err(ws,'Add at least 1 AI rival to play solo');
      ps.forEach(p=>r.teams[p.id]={name:p.name,team:p.team,left:r.budget,pl:[]});
      shuffle(TEAMS.filter(x=>!ps.some(p=>p.team===x))).slice(0,nb).forEach(tm=>r.teams['bot-'+tm]={name:tm+' AI',team:tm,left:r.budget,pl:[],bot:true});
      // make sure the pool is big enough for every squad to fill
      r.order=makeOrder(Math.max(r.pool,Math.min(D.length,Object.keys(r.teams).length*r.sq+10)));
      r.status='auction';r.idx=0;r.bf={};r.skips={};r.cur={phase:'bid',bid:0,by:null,at:Date.now(),endsAt:Date.now()+r.timer*1000+3000};push(r);
    // ----- auction -----
    }else if(m.t==='bid'&&r.status==='auction'){
      const c=r.cur,t=r.teams[id],a=+m.a;
      if(r.paused||!t||t.bot||t.gone||c.phase!=='bid'||m.i!==r.idx||Date.now()>c.endsAt||c.by===id||!(a>=mn(r)-1e-9)||!can(r,t,a,cp(r)))return;
      placeBid(r,id,a);
    }else if(m.t==='skip'&&r.status==='auction'){
      const c=r.cur,t=r.teams[id];
      if(r.paused||!t||t.bot||t.gone||c.phase!=='bid'||c.by===id)return;
      if(m.on===false)delete r.skips[id];else r.skips[id]=true;
      push(r);checkSkip(r);
    }else if(m.t==='pause'&&r.status==='auction'&&r.host===id&&!r.paused){           // host only
      r.paused={at:Date.now()};r.log.unshift('⏸ Auction paused by the host');push(r);
    }else if(m.t==='resume'&&r.status==='auction'&&r.host===id&&r.paused){           // host only: shift every deadline by the pause length
      const d=Date.now()-r.paused.at,c=r.cur;
      if(c.phase==='bid'){c.endsAt+=d;c.at+=d}else c.next+=d;
      if(r.end)r.end.until+=d;
      r.paused=null;r.log.unshift('▶ Auction resumed');push(r);
    }else if(m.t==='endreq'&&r.status==='auction'&&r.host===id&&!r.end){
      if(!humans(r).length){finish(r);return push(r)}                  // solo: end immediately
      r.end={votes:{},until:Date.now()+30000};push(r);
    }else if(m.t==='endvote'&&r.status==='auction'&&r.end&&r.teams[id]&&!r.teams[id].gone&&id!==r.host){
      if(!m.ok){r.log.unshift(`${r.teams[id].name} declined to end the game`);r.end=null;return push(r)}
      r.end.votes[id]=true;
      if(humans(r).every(([x])=>r.end.votes[x]))finish(r);
      push(r);
    }
  });
  ws.on('close',()=>{
    const r=id&&rooms[where[id]];
    if(r&&r.pl[id]&&r.pl[id].ws===ws){const p=r.pl[id];p.ws=null;if(p.mic){p.mic=0;p.vs='';push(r)}}
  });
});
srv.listen(process.env.PORT||3000,()=>console.log('IPL Auction running on port '+(process.env.PORT||3000)));
