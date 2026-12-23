// node rp.js <codefile> <name|all> [repo]  -> prints each play vs bot pick + why
const fs=require('fs'),path=require('path');const R=process.argv[4]||path.join(__dirname,'..');
const src=f=>fs.readFileSync(path.join(R,'js',f),'utf8');
const {Engine,AI,Game}=new Function('module',src('engine.js')+'\n'+src('ai.js')+'\n'+src('game.js')+'\nreturn {Engine,AI,Game};')({});
AI.LOOK.on=false;
const stub='const Store={get:(k,d)=>d,set(){}};const PlayMode={};const document={};const window={addEventListener(){}};const UI={};const $=()=>null;';
const History=new Function('Engine','Game',stub+src('history.js')+'\nreturn History;')(Engine,Game);
const DEF=eval(src('bots.js').match(/const DEFAULTS = (\[\[[\s\S]*?\]\])/)[1]);
const prof=n=>{const b=DEF.find(d=>d[0].toLowerCase()===String(n).replace(/[- ]bot$/i,'').toLowerCase());return b?{style:b[1],aggr:(b[2]-5)/5}:{style:'balanced',aggr:0};};
const txt=fs.readFileSync(process.argv[2],'utf8');const code=txt.match(/LL[123]-\S+/)[0];// a partial game (v3.55) has unknown hands: plays print without a bot pick
const rec=History.fromCode(code);const who=process.argv[3]||'all';
const g=Game.create({dir:rec.dir,firstBidder:rec.firstBidder});
g.hands=rec.hands.map(h=>h.slice().sort((a,b)=>a.p-b.p||a.id-b.id));g.kitty=rec.kitty.slice();
for(const b of rec.bids)Game.placeBid(g,b.seat,b.amount);
const P=c=>c.map(x=>x.p===16?'sj':x.p===17?'BJ':({11:'J',12:'Q',13:'K',14:'A',15:'2'}[x.p]||x.p)).join(' ');
console.log('names',rec.names.join(','),'bidder',rec.names[g.bidder],'bid',g.highBid,'k',rec.k);
if(g.phase==='kitty')Game.applyKitty(g,rec.k);console.log('partner',rec.names[g.partner]);
if(process.env.HANDS)g.hands.forEach((h,s)=>console.log(rec.names[s],P(h)));
if(rec.why)rec.bids.forEach((b,j)=>{if(rec.why[j])console.log(`bid ${rec.names[b.seat]} ${b.amount||'pass'} | in the game: ${rec.why[j]}`);});if(rec.why&&rec.why[rec.bids.length])console.log('middle cards | in the game:',rec.why[rec.bids.length]);
let i=0;for(const pl of rec.plays){const s=pl.seat;const nm=rec.names[s];
 const counts={};for(let x=0;x<6;x++)counts[x]=g.hands[x].length;const maxBid={};for(let x=0;x<6;x++)maxBid[x]=0;
 for(const b of g.bids)if(b.amount)maxBid[b.seat]=Math.max(maxBid[b.seat],b.amount);
 const seen=[],history=[];for(const e of g.played){const ps=e.combo?e.combo.cards.map(c=>c.p):null;if(ps)seen.push(...ps);history.push({seat:e.seat,ps});}
 const ctx={hand:g.hands[s],target:g.target,lastSeat:g.lastSeat,me:s,bidder:g.bidder,teamOf:x=>Game.team(g,x),counts,order:Game.orderAfter(g,s),maxBid,seen,history,profile:prof(nm),names:rec.names};
 if(rec.partial&&pl.ids)g.hands[s]=History.reveal(g.hands[s],pl.ids);const hidden=g.hands[s].some(c=>c.ph);
 const show=who==='all'||nm.toLowerCase().startsWith(who.toLowerCase());
 const cards=pl.ids?pl.ids.map(id=>g.hands[s].find(c=>c.id===id)):null;
 if(show&&(i>=(+process.env.FROM||0))){let r;if(hidden)r={why:'(partial game: hand unknown)'};else try{r=AI.choosePlay(ctx,{lookAhead:false});}catch(e){r={why:'ERR '+e.message}}
  const pick=r.play?P(r.play.cards):'pass';const act=cards?P(cards):'pass';
  console.log(`#${i} ${nm}(${counts[s]}${Game.team(g,s)}) tgt=${g.target?P(g.target.cards)+'@'+rec.names[g.lastSeat]:'-'} act=${act} bot=${hidden?'?':pick}${!hidden&&pick!==act?' *':''} | ${(r.why||'').slice(0,160)}`+(rec.why&&rec.why[rec.bids.length+1+i]?`\n      in the game: ${rec.why[rec.bids.length+1+i]}`:'')+(process.env.HANDS?' | hand '+P(g.hands[s]):''));}
 const res=Game.play(g,s,cards);if(!res.ok){console.log('ILLEGAL',res.err);break;}i++;}
console.log('winner',rec.names[g.winner]);
