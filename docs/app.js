(function(){
'use strict';
var CFG=window.FUEL_CONFIG, I18N=window.I18N;
var $=function(id){return document.getElementById(id)};
var LS=window.localStorage;
var FIRST=!LS.getItem('fuel_lang'); /* 初めて開いた。言語を選んでもらう(それまではポルトガル語) */
var lang=LS.getItem('fuel_lang')||'pt';
if(!I18N[lang]) lang='pt';
var DEMO=!CFG.ENDPOINT;
var COMBS=['gasoleo','gasolina'];
var WIDE=window.matchMedia('(min-width:1000px)');

/* 状態
   base  … サーバー(デモなら端末)から最後に受け取った記録
   Q     … まだ送っていない操作。端末に保存され、アプリを閉じても消えない
   movs  … base に Q を重ねたもの(画面に出すのはこれ)
   role  … 'chief'(記録担当) または 'master'(上位管理者)。未ログインは ''
   cOff  … グラフの期間オフセット(0=最新12期間, 1=その前の12期間…) */
var S={base:[],movs:[],code:LS.getItem('fuel_code')||'',role:LS.getItem('fuel_role')||'',admin:false,
       hasMaster:true,needsMaster:false,sysLocked:false,
       tipo:'compra',filtro:'todos',filtroC:'todos',q:'',histLim:100,
       comb:'gasoleo',cFuel:'gasoleo',cPer:'w',cOff:0,tab:'stock',page:null,
       loaded:false,err:false,online:true,sendErr:'',errKind:'',sending:null,
       editId:null,usedId:null,retryIdx:null,
       auditLogs:null,auditLoading:false,auditFilter:'imp',
       nome:LS.getItem('fuel_nome')||'',cfgBase:null,cfg:null,dest:''};
var Q=loadJSON('fuel_queue',[]);
(function(){var c=loadJSON('fuel_cache',null);if(c&&c.movs){S.base=c.movs;S.cfgBase=c.cfg||null;S.loaded=true;S.cached=c.at}})();

function loadJSON(k,d){try{var v=JSON.parse(LS.getItem(k)||'null');return v==null?d:v}catch(e){return d}}
function saveQ(){LS.setItem('fuel_queue',JSON.stringify(Q))}
function saveCache(){LS.setItem('fuel_cache',JSON.stringify({movs:S.base,cfg:S.cfgBase,at:Date.now()}))}
function syncAuthMeta(r){
  if(r&&r.auth){
    S.hasMaster=!!r.auth.hasMaster;
    S.sysLocked=!!r.auth.locked;
  }
  if(r&&r.role){S.role=r.role;LS.setItem('fuel_role',r.role)}
  if(r&&typeof r.needsMaster==='boolean')S.needsMaster=r.needsMaster;
  else if(S.admin)S.needsMaster=!S.hasMaster;
}
function takeServer(r){
  S.base=r.movs;
  if(r.cfg)S.cfgBase=r.cfg;
  else if(r.cap&&!S.cfgBase)S.cfgBase={cap:{gasoleo:+r.cap||0}};
  syncAuthMeta(r);
  S.cached=Date.now();
  saveCache();
}

function t(k,v){var s=(I18N[lang]&&I18N[lang][k])||I18N.pt[k]||k;if(v)for(var x in v)s=s.split('{'+x+'}').join(v[x]);return s}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
var LOC={ja:'ja-JP',pt:'pt-MZ',en:'en-GB'};
function round1(x){return Math.round(Number(x)*10)/10}
function fmtL(n){return round1(n).toLocaleString(LOC[lang],{maximumFractionDigits:1})}
function fmtSL(n){var r=round1(n);return (r>0?'+':r<0?'−':'')+Math.abs(r).toLocaleString(LOC[lang],{maximumFractionDigits:1})}
function fmtMT(n){return Math.round(n).toLocaleString(LOC[lang])+' MT'}
function fmtP(n){return (+n).toLocaleString(LOC[lang],{maximumFractionDigits:2})}

/* 日付・時刻はすべてモザンビーク現地時間(Africa/Maputo = UTC+2, 夏時間なし)に統一する */
var TZ_MS=2*3600*1000;
function maputoDate(ts){return new Date((ts==null?Date.now():ts)+TZ_MS)}
function ymdUTC(d){return d.getUTCFullYear()+'-'+('0'+(d.getUTCMonth()+1)).slice(-2)+'-'+('0'+d.getUTCDate()).slice(-2)}
function ymd(d){return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2)}
function today(){return ymdUTC(maputoDate())}
function daysAgo(n){var d=maputoDate();d.setUTCDate(d.getUTCDate()-n);return ymdUTC(d)}
function monthsAgo(n){var d=pd(today());d.setMonth(d.getMonth()-n);return ymd(d)}
function pd(s){var p=String(s||'').split('-');return p.length===3?new Date(+p[0],+p[1]-1,+p[2]):null}
function fmtD(s){var d=pd(s);return d?d.toLocaleDateString(LOC[lang],{year:'numeric',month:'short',day:'numeric'}):s}
function fmtDs(s){var d=pd(s);return d?d.toLocaleDateString(LOC[lang],{month:'short',day:'numeric'}):s}
function hhmm(ts){var d=maputoDate(ts);return ('0'+d.getUTCHours()).slice(-2)+':'+('0'+d.getUTCMinutes()).slice(-2)}
function nowStamp(){return today()+' '+hhmm()}
function uid(){return (Date.now().toString(36)+Math.random().toString(36).slice(2,8)).slice(-12)}
function combOf(m){return m&&m.comb==='gasolina'?'gasolina':'gasoleo'}
function ico(id,cls){return '<svg'+(cls?' class="'+cls+'"':'')+' aria-hidden="true"><use href="#i-'+id+'"/></svg>'}
function noDot(s){return String(s).replace(/[。.]$/,'')}

/* 数の読み取り: 4,4 / 4.4 / ４，４ はすべて 4.4。同じ記号が2回以上なら桁区切り */
function num(s){
  s=String(s==null?'':s).replace(/[０-９]/g,function(c){return String.fromCharCode(c.charCodeAt(0)-0xFEE0)}).replace(/，/g,',').replace(/．/g,'.').replace(/[\s']/g,'');
  if(!s)return NaN;
  var nd=(s.match(/\./g)||[]).length,nc=(s.match(/,/g)||[]).length;
  if(nd&&nc){var dec=s.lastIndexOf('.')>s.lastIndexOf(',')?'.':',';s=s.split(dec==='.'?',':'.').join('');s=s.replace(',','.')}
  else if(nc>1||nd>1){s=s.split(nc>1?',':'.').join('')}
  else s=s.replace(',','.');
  return /^-?\d*\.?\d+$/.test(s)?parseFloat(s):NaN;
}

/* ---------- 設定(使い道の選択肢・タンクの容量・繰越残高・量のボタン) ---------- */
var DEF_CFG={dest:['Viatura','Gerador'],cap:{gasoleo:0,gasolina:0},saldo:{gasoleo:0,gasolina:0},rapido:[20,50,100,200]};
function fold(s){return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim()}
function dkey(s){return fold(s).toLowerCase().replace(/\s+/g,' ')}
function findDest(l,d){var k=dkey(d);return l.filter(function(x){return dkey(x)===k})[0]}
function cloneCfg(c){
  c=c||{};var cap=c.cap||{},sal=c.saldo||{};
  return{
    dest:(c.dest||DEF_CFG.dest).slice(),
    cap:{gasoleo:+cap.gasoleo||0,gasolina:+cap.gasolina||0},
    saldo:{gasoleo:+sal.gasoleo||0,gasolina:+sal.gasolina||0},
    rapido:(c.rapido&&c.rapido.length?c.rapido:DEF_CFG.rapido).slice()
  };
}
function parseRap(v){var o=[];String(v).split(/[;,\s]+/).forEach(function(x){var r=round1(num(x));if(r>0&&r<1e6&&o.indexOf(r)<0)o.push(r)});return o.slice(0,8)}

/* 指定した日付・作成時刻の直前までの帳簿残高(過去の棚卸しを修正しても後続の入出庫を巻き込まない) */
function bookBefore(movs,cfg,comb,data,criado,excludeId){
  var s=(cfg&&cfg.saldo&&+cfg.saldo[comb])||0,crLim=Number(criado)||Infinity;
  movs.forEach(function(m){
    if(!m.id||(excludeId&&m.id===excludeId))return;
    if(combOf(m)!==comb)return;
    if(m.tipo!=='compra'&&m.tipo!=='uso'&&m.tipo!=='ajuste')return;
    var cr=Number(m.criado)||0;
    if(m.data<data||(m.data===data&&cr<=crLim)){
      if(m.tipo==='compra')s+=+m.litros;
      else if(m.tipo==='uso')s-=+m.litros;
      else if(m.tipo==='ajuste')s+=+m.litros;
    }
  });
  return round1(s);
}

/* ---------- 記録の操作(端末側でもサーバーと同じ規則で重ねる) ---------- */
function rec(p,old,movs,cfg){
  var isEdit=!!old;old=old||{};
  var tp=p.tipo,cb=combOf(p),dt=p.data||today(),cr=old.criado||p.criado||Date.now();
  var med=null,lit=round1(p.litros);
  if(tp==='ajuste'){
    med=p.medido!=null&&p.medido!==''?round1(p.medido):round1(bookBefore(movs||[],cfg,cb,dt,cr,old.id||p.id)+lit);
    lit=round1(med-bookBefore(movs||[],cfg,cb,dt,cr,old.id||p.id));
  }
  var origQuem=old.quem||p.quem||'';
  var editado=isEdit?(nowStamp()+(p.quem?' · '+p.quem:'')):(old.editado||'');
  return{
    id:old.id||p.id,tipo:tp,data:dt,litros:lit,nota:p.nota||'',
    destino:(tp==='uso'||tp==='reserva')?(p.destino||''):'',
    quem:origQuem,criado:cr,comb:cb,
    preco:tp==='compra'?(+p.preco||0):0,
    medido:tp==='ajuste'?med:null,
    odometro:(tp==='uso'||tp==='reserva')?(p.odometro||''):'',
    editado:editado
  };
}
function applyOp(movs,a,p,cfg){
  if(a==='add'){if(!movs.some(function(m){return m.id===p.id}))movs.push(rec(p,null,movs,cfg))}
  else if(a==='del'){movs=movs.filter(function(m){return m.id!==p.id})}
  else if(a==='edit'){movs=movs.map(function(m){return m.id!==p.id?m:rec(p,m,movs,cfg)})}
  else if(a==='used'){
    var r=movs.filter(function(m){return m.id===p.id&&m.tipo==='reserva'})[0];
    if(r){
      movs=movs.filter(function(m){return m.id!==p.id});
      var uLit=(p.litros!=null&&round1(p.litros)>0)?round1(p.litros):r.litros;
      var uDest=p.destino!=null?p.destino:r.destino;
      var uNota=p.nota!=null?p.nota:(r.nota||'');
      if(uNota.indexOf('(reserva)')<0)uNota=(uNota?uNota+' (reserva)':'(reserva)').slice(0,120);
      var uOdo=p.odometro!=null?p.odometro:(r.odometro||'');
      var uComb=p.comb?combOf(p):combOf(r);
      movs.push({id:p.nid||uid(),tipo:'uso',data:p.data||today(),litros:uLit,nota:uNota,destino:uDest,quem:p.quem||r.quem||'',criado:Date.now(),comb:uComb,preco:0,medido:null,odometro:uOdo,editado:''});
    }
  }
  return movs;
}
function applyCfg(c,a,p){
  if((a==='add'||a==='edit'||a==='used')&&p.tipo!=='compra'&&p.tipo!=='ajuste'&&p.novo){
    var d=String(p.destino||'').trim();if(d&&d!=='Outro'&&!findDest(c.dest,d))c.dest.push(d.slice(0,40));
  }else if(a==='cfg'){
    var v=String(p.v==null?'':p.v).trim();
    if(p.k==='dest+'){if(v&&v!=='Outro'&&!findDest(c.dest,v))c.dest.push(v.slice(0,40))}
    else if(p.k==='dest-'){var k=dkey(v);c.dest=c.dest.filter(function(x){return dkey(x)!==k})}
    else if(p.k==='cap'){var n=round1(+v);if(COMBS.indexOf(p.comb)>=0&&n>=0)c.cap[p.comb]=n}
    else if(p.k==='rapido'){var rs=v.split(',').map(Number).filter(function(x){return x>0});if(rs.length)c.rapido=rs}
  }
  return c;
}
function recompute(){
  var m=S.base.slice(),c=cloneCfg(S.cfgBase);
  Q.forEach(function(it){m=applyOp(m,it.a,it.p,c);c=applyCfg(c,it.a,it.p)});
  S.movs=m;S.cfg=c;
}
function pendingIds(){var o={};Q.forEach(function(it){if(it.p&&it.p.id)o[it.p.id]=1;if(it.p&&it.p.nid)o[it.p.nid]=1});return o}

/* ---------- 通信(本番は list のみ GET、認証・更新系はすべて POST JSON ボディ) ---------- */
function demoSum(m){
  if(!m)return '';
  var p=['['+m.tipo+']',m.data,(m.litros>=0&&m.tipo==='ajuste'?'+':'')+m.litros+' L'];
  if(m.tipo==='ajuste'&&m.medido!=null)p.push('medido:'+m.medido+' L');
  if(m.tipo==='compra'&&m.preco>0)p.push(m.preco+' MT/L');
  if(m.destino)p.push('dest:'+m.destino);
  if(m.odometro)p.push('odo:'+m.odometro);
  if(m.nota)p.push('nota:'+m.nota);
  if(m.quem)p.push('por:'+m.quem);
  return p.join(' | ');
}
function api(action,p){
  p=p||{};
  if(DEMO){
    return new Promise(function(res){
      var d=loadJSON('fuel_demo',{movs:[]});
      d.cfg=cloneCfg(d.cfg||{dest:DEF_CFG.dest,cap:{gasoleo:600,gasolina:200},saldo:{gasoleo:0,gasolina:0}});
      d.audit=d.audit||[];
      d.arc=d.arc||[];
      d.sec=d.sec||{chief:'demo',master:'master',fails:0,locked:false};
      var sec=d.sec,hm=!!fold(sec.master);
      var aState=function(){return{hasMaster:!!fold(sec.master),locked:!!sec.locked}};
      var logA=function(ac,rl,qm,id,cb,bf,af){d.audit.unshift({ts:Date.now(),dh:nowStamp()+':00',acao:ac,papel:rl,quem:qm||'',id:id||'',comb:cb||'',antes:bf||'',depois:af||''})};
      if(action==='list')return res({ok:true,movs:d.movs,cfg:d.cfg,auth:aState()});
      var tk=fold(p.token),role='';
      if(hm&&tk===fold(sec.master))role='master';
      else if(sec.locked)return res({ok:false,error:'locked',locked:true,auth:aState()});
      else if(tk&&tk===fold(sec.chief)){sec.fails=0;role=hm?'chief':'master'}
      else{
        sec.fails=(sec.fails||0)+1;
        if(sec.fails>=5){sec.locked=true;logA('lock','—','','','','','5 tentativas falhadas')}
        LS.setItem('fuel_demo',JSON.stringify(d));
        return res({ok:false,error:sec.locked?'locked':'auth',locked:sec.locked,left:Math.max(0,5-sec.fails),auth:aState()});
      }
      if(action==='check'){LS.setItem('fuel_demo',JSON.stringify(d));return res({ok:true,role:role,hasMaster:hm,needsMaster:!hm,locked:sec.locked,auth:aState()})}
      if(action==='add'||action==='edit'||action==='del'||action==='used'){
        var oldM=d.movs.filter(function(x){return x.id===p.id})[0];
        d.movs=applyOp(d.movs,action,p,d.cfg);d.cfg=applyCfg(d.cfg,action,p);
        var newM=d.movs.filter(function(x){return x.id===(action==='used'?p.nid:p.id)})[0];
        logA(action==='add'&&p.tipo==='ajuste'?'ajuste':action,role,p.quem,action==='used'?p.nid:p.id,p.comb||(oldM&&oldM.comb)||'',oldM?demoSum(oldM):'',action==='del'?'(eliminado)':demoSum(newM));
        LS.setItem('fuel_demo',JSON.stringify(d));
        return res({ok:true,movs:d.movs,cfg:d.cfg,role:role,auth:aState()});
      }
      if(role!=='master')return res({ok:false,error:'forbidden'});
      if(action==='unlock'){sec.locked=false;sec.fails=0;logA('unlock','master',p.quem,'','','locked','unlocked');LS.setItem('fuel_demo',JSON.stringify(d));return res({ok:true,auth:aState()})}
      if(action==='set_code'){
        var nc=String(p.newCode||'').trim();
        if(fold(nc).length<4)return res({ok:false,error:'short_code'});
        if(p.kind==='master'){if(fold(nc)===fold(sec.chief))return res({ok:false,error:'same_code'});sec.master=nc;logA('code','master',p.quem,'MASTER_CODE','','','MASTER_CODE definido/alterado')}
        else if(p.kind==='chief'){if(fold(nc)===fold(sec.master))return res({ok:false,error:'same_code'});sec.chief=nc;sec.locked=false;sec.fails=0;logA('code','master',p.quem,'ACTIVATION_CODE','','','ACTIVATION_CODE alterado')}
        LS.setItem('fuel_demo',JSON.stringify(d));
        return res({ok:true,role:'master',hasMaster:!!fold(sec.master),needsMaster:!fold(sec.master),auth:aState()});
      }
      if(action==='audit')return res({ok:true,logs:d.audit.slice(0,200),auth:aState()});
      if(action==='archive'){
        var cut=p.before,keep=[],cnt=0;
        d.movs.forEach(function(m){
          if(m.tipo!=='reserva'&&m.data<cut){
            d.arc.push(m);cnt++;var cb=combOf(m);
            if(m.tipo==='compra')d.cfg.saldo[cb]=round1(d.cfg.saldo[cb]+m.litros);
            else if(m.tipo==='uso')d.cfg.saldo[cb]=round1(d.cfg.saldo[cb]-m.litros);
            else if(m.tipo==='ajuste')d.cfg.saldo[cb]=round1(d.cfg.saldo[cb]+m.litros);
          }else keep.push(m);
        });
        if(cnt){d.movs=keep;logA('archive','master',p.quem,'< '+cut,'','','arquivados:'+cnt)}
        LS.setItem('fuel_demo',JSON.stringify(d));
        return res({ok:true,archived:cnt,movs:d.movs,cfg:d.cfg,role:role,auth:aState()});
      }
      if(action==='cfg'){
        d.cfg=applyCfg(d.cfg,action,p);logA('cfg','master',p.quem,p.k,'','',String(p.v||''));
        LS.setItem('fuel_demo',JSON.stringify(d));
        return res({ok:true,movs:d.movs,cfg:d.cfg,role:role,auth:aState()});
      }
      res({ok:false,error:'unknown'});
    });
  }
  if(action==='list'){
    return fetch(CFG.ENDPOINT+(CFG.ENDPOINT.indexOf('?')<0?'?':'&')+'action=list',{redirect:'follow'}).then(function(r){return r.json()});
  }
  var body={action:action};
  for(var k in p)body[k]=p[k];
  return fetch(CFG.ENDPOINT,{
    method:'POST',
    headers:{'Content-Type':'text/plain;charset=utf-8'},
    body:JSON.stringify(body),
    redirect:'follow'
  }).then(function(r){return r.json()});
}

/* ---------- 計算(燃料ごと) ---------- */
function calc(f){
  var saldo=(S.cfg&&S.cfg.saldo&&+S.cfg.saldo[f])||0;
  var stock=saldo,resv=0,use14=0,n=0,limS=daysAgo(14);
  var ms=S.movs.filter(function(m){return combOf(m)===f});
  ms.forEach(function(m){
    n++;
    if(m.tipo==='compra')stock+=+m.litros;
    else if(m.tipo==='uso'){stock-=+m.litros;if(m.data>=limS)use14+=+m.litros}
    else if(m.tipo==='ajuste')stock+=+m.litros;
    else if(m.tipo==='reserva')resv+=+m.litros;
  });
  stock=round1(stock);resv=round1(resv);
  var avail=round1(stock-resv);
  var plans=ms.filter(function(m){return m.tipo==='reserva'}).sort(byDate);
  var bal=stock,minBal=0,firstShort=null;
  plans.forEach(function(p){bal=round1(bal-(+p.litros));p.bal=bal;if(bal<minBal){minBal=bal}if(bal<0&&!firstShort)firstShort=p});
  return{n:n,saldo:saldo,stock:stock,resv:resv,avail:avail,avg:use14/14,plans:plans,short:firstShort?{date:firstShort.data,l:round1(-minBal)}:null};
}
function byDate(a,b){return a.data<b.data?-1:a.data>b.data?1:(a.criado||0)-(b.criado||0)}

/* 週(月曜はじまり)・月の区切り(基準日はモザンビーク現地時間 today()) */
function perKey(s,per){if(per==='m')return String(s).slice(0,7);var d=pd(s);if(!d)return '';d.setDate(d.getDate()-(d.getDay()+6)%7);return ymd(d)}
function periods(per,off){
  off=off||0;
  var out=[],d=pd(today());
  if(per==='m'){
    d.setDate(1);d.setMonth(d.getMonth()-off*12);
    for(var i=0;i<12;i++){out.unshift(ymd(d).slice(0,7));d.setMonth(d.getMonth()-1)}
  }else{
    d.setDate(d.getDate()-(d.getDay()+6)%7-off*12*7);
    for(var j=0;j<12;j++){out.unshift(ymd(d));d.setDate(d.getDate()-7)}
  }
  return out;
}
function perLabel(k,per,i){
  if(per==='m'){var d=new Date(+k.slice(0,4),+k.slice(5,7)-1,1),s=d.toLocaleDateString(LOC[lang],{month:'short'});return (i===0||d.getMonth()===0)?s+" '"+k.slice(2,4):s}
  return k.slice(8,10)+'/'+k.slice(5,7);
}
function perLong(k,per){
  if(per==='m')return new Date(+k.slice(0,4),+k.slice(5,7)-1,1).toLocaleDateString(LOC[lang],{year:'numeric',month:'long'});
  return t('weekOf',{d:fmtD(k)});
}
function perRangeLabel(keys,per){
  if(!keys.length)return '';
  if(per==='m'){
    var d0=new Date(+keys[0].slice(0,4),+keys[0].slice(5,7)-1,1),d1=new Date(+keys[keys.length-1].slice(0,4),+keys[keys.length-1].slice(5,7)-1,1);
    return d0.toLocaleDateString(LOC[lang],{year:'numeric',month:'short'})+' – '+d1.toLocaleDateString(LOC[lang],{year:'numeric',month:'short'});
  }
  return fmtDs(keys[0])+' – '+fmtD(keys[keys.length-1]);
}
function chartData(f,per,off){
  var keys=periods(per,off),idx={},rows=keys.map(function(k,i){idx[k]=i;return{k:k,buy:0,use:0,spent:0,adj:0}});
  var all=S.movs.filter(function(m){return combOf(m)===f&&m.tipo!=='reserva'});
  var allPl=0,allPmt=0,perPl=0,perPmt=0,first=null,adjSum=0,hasAdj=false,byDest={};
  all.forEach(function(m){
    var k=perKey(m.data,per);if(!first||k<first)first=k;
    if(m.tipo==='compra'&&m.preco>0){allPl+=+m.litros;allPmt+=m.litros*m.preco}
    var i=idx[k];if(i==null)return;
    if(m.tipo==='compra'){
      rows[i].buy+=+m.litros;
      if(m.preco>0){rows[i].spent+=m.litros*m.preco;perPl+=+m.litros;perPmt+=m.litros*m.preco}
    }else if(m.tipo==='uso'){
      rows[i].use+=+m.litros;
      var dn=m.destino||'Outro';
      byDest[dn]=(byDest[dn]||0)+(+m.litros);
    }else if(m.tipo==='ajuste'){
      rows[i].adj+=+m.litros;adjSum=round1(adjSum+(+m.litros));hasAdj=true;
    }
  });
  var isCur=(off||0)===0;
  var lastIdx=rows.length-1,start=0;
  if(first){var fi=idx[first];if(fi!=null)start=fi;else if(first>keys[lastIdx])start=lastIdx+1}
  var endIdx=isCur?lastIdx-1:lastIdx;
  var su=0,sb=0,cnt=0;
  if(start<=endIdx){
    for(var i=start;i<=endIdx;i++){su+=rows[i].use;sb+=rows[i].buy;cnt++}
  }else if(isCur&&start===lastIdx){
    su=rows[lastIdx].use;sb=rows[lastIdx].buy;cnt=1;
  }
  var useSum=0,spent=0;
  rows.forEach(function(r){useSum+=r.use;spent+=r.spent});
  var avgPrice=perPl>0?(perPmt/perPl):(allPl>0?(allPmt/allPl):0);
  var priceFallback=(perPl===0&&allPl>0);
  var destList=Object.keys(byDest).map(function(k){return{dest:k,litros:round1(byDest[k])}}).sort(function(a,b){return b.litros-a.litros});
  return{
    keys:keys,rows:rows,has:all.length>0,n:(isCur&&start===lastIdx)?0:cnt,
    avgUse:cnt?su/cnt:0,avgBuy:cnt?sb/cnt:0,spent:spent,
    avgPrice:avgPrice,priceFallback:priceFallback,useSum:round1(useSum),
    adjSum:adjSum,hasAdj:hasAdj,destList:destList
  };
}

/* ---------- 描画 ---------- */
var TABS={stock:'tabStock',chart:'tabChart',hist:'tabHist',set:'tabSet'};
var LANGS=[['pt','Português'],['en','English'],['ja','日本語']];
function isMaster(){return S.admin&&S.role==='master'}
function setSeg(id,attr,val){
  var c=$(id);if(!c)return;var bs=c.querySelectorAll('button'),i=0;
  bs.forEach(function(b,k){var on=b.getAttribute(attr)===val;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on?'true':'false');if(on)i=k});
  c.style.setProperty('--n',bs.length);c.style.setProperty('--i',i);
}
function render(){
  recompute();
  document.documentElement.lang=lang;
  document.querySelectorAll('[data-t]').forEach(function(e){e.textContent=t(e.getAttribute('data-t'))});
  document.querySelectorAll('[data-tph]').forEach(function(e){e.placeholder=t(e.getAttribute('data-tph'))});
  document.title=t('title');
  $('ver').textContent=CFG.VERSAO;
  $('langVal').textContent=LANGS.filter(function(l){return l[0]===lang})[0][1];
  $('btnCsvTop').setAttribute('aria-label',t('csv'));$('btnCsvTop').title=t('csv');
  document.querySelectorAll('.js-add').forEach(function(b){
    b.setAttribute('aria-label',t('addRec'));b.title=t('addRec');b.hidden=!S.admin;
  });
  document.querySelectorAll('.tab').forEach(function(b){var on=b.getAttribute('data-tab')===S.tab;b.classList.toggle('on',on);b.setAttribute('aria-selected',on?'true':'false')});

  var C={};COMBS.forEach(function(f){C[f]=calc(f)});
  renderStatus();
  renderStock(C);
  renderPlans(C);
  renderForm(C);
  renderSettings();
  renderHist();
  if(S.tab==='chart')renderChart();
  if(S.page)renderPage();
}

/* 状態: 見出しの下の1行と、注意が要るときの行 */
function canEditQueueHead(){
  if(!Q.length)return false;
  var a=Q[0].a;return a==='add'||a==='edit'||a==='used';
}
function renderStatus(){
  var line='';
  if(S.sending)line=t('sending',{a:S.sending.a,b:S.sending.b});
  else if(Q.length)line=t('pending',{n:Q.length});
  else if(!S.loaded)line=t('bannerLoad');
  else if(!DEMO&&S.online)line=t('allSent')+(S.cached?' · '+t('updatedAt',{time:hhmm(S.cached)}):'');
  else if(!DEMO&&!S.online&&S.cached)line=t('cachedAt',{time:hhmm(S.cached)});
  $('syncLine').textContent=line;

  var rows=[];
  function row(ic,cls,txt,btn){rows.push('<div class="row"><span class="ic '+cls+'">'+ico(ic)+'</span><span class="rt">'+esc(txt)+'</span>'+(btn||'')+'</div>')}
  if(!S.online&&!DEMO)row('wifix','gray',t('offline'));
  else if(S.err)row('warn','red',t('bannerErr'));
  if(DEMO)row('info','indigo',t('bannerDemo'));
  if(S.sending)row('reload','orange',t('sending',{a:S.sending.a,b:S.sending.b}));
  else if(Q.length)row('up','orange',t('pending',{n:Q.length}),'<button type="button" class="btn sm tinted" id="btnSend">'+esc(t('sendNow'))+'</button>');
  if(S.sendErr){
    var btns='';
    if(S.errKind==='server'){
      btns='<div class="sbtns">'+(canEditQueueHead()?'<button type="button" class="btn sm tinted" id="btnRetryEdit">'+esc(t('editRetry'))+'</button>':'')
        +'<button type="button" class="btn sm danger tinted" id="btnDrop">'+esc(t('dropFirst'))+'</button></div>';
    }
    row('warn','red',S.sendErr,btns);
  }
  $('status').innerHTML=rows.length?'<div class="group">'+rows.join('')+'</div>':'';
}

/* 燃料ごとの在庫と見通し */
function renderStock(C){
  var h='',bad=[],anyPlan=false;
  COMBS.forEach(function(f){
    var c=C[f];
    var salTxt=c.saldo?'<p class="fcov">'+esc(t('saldoNote',{l:fmtL(c.saldo)}))+'</p>':'';
    h+='<div class="fcard"><div class="fhead"><span class="ic f-'+f+'">'+ico('drop')+'</span><b>'+esc(t(f))+'</b></div>'
      +'<div class="fbig">'+esc(t('stock'))+'<b class="num'+(c.stock<0?' bad':'')+'">'+esc(fmtL(c.stock))+'<small>L</small></b></div>'
      +'<div class="fsub"><div>'+esc(t('reserved'))+'<b class="num">'+esc(fmtL(c.resv))+' L</b></div>'
      +'<div>'+esc(t('available'))+'<b class="num'+(c.avail<0?' bad':'')+'">'+esc(fmtL(c.avail))+' L</b></div></div>'
      +capBar(f,c.stock)
      +(c.n||c.saldo?'<p class="fcov">'+esc(c.avg>0?t('coverDays',{d:Math.max(0,Math.floor(c.stock/c.avg)),a:fmtL(c.avg)}):t('coverNone'))+'</p>':'')
      +salTxt
      +'</div>';
    if(c.plans.length)anyPlan=true;
    if(c.short)bad.push([t(f),t('alertShort',{date:fmtD(c.short.date),l:fmtL(c.short.l)})]);
    else if(c.stock<0)bad.push([t(f),t('negStock')]);
  });
  $('fuels').innerHTML=h;
  var al=$('alerta');
  if(bad.length)al.innerHTML=bad.map(function(b){return '<div class="row"><span class="ic red">'+ico('warn')+'</span><span class="rt"><b>'+esc(b[0])+'</b><br>'+esc(b[1])+'</span></div>'}).join('');
  else if(anyPlan)al.innerHTML='<div class="row"><span class="ic green">'+ico('checkc')+'</span><span class="rt">'+esc(t('allCovered'))+'</span></div>';
  al.hidden=!(bad.length||anyPlan);
  $('loginHint').innerHTML=S.admin?'':'<h3 class="ghead">'+esc(t('adminTitle'))+'</h3><div class="group"><button type="button" class="row nav" id="btnGoSet"><span class="ic gray">'+ico('key')+'</span><span class="rt">'+esc(t('loginToRecord'))+'</span>'+ico('chev','chev')+'</button></div>';
}

function capBar(f,stock){
  var cap=S.cfg.cap[f];if(!(cap>0))return '';
  var pct=Math.round(stock/cap*100),w=Math.max(0,Math.min(100,pct)),over=stock>cap;
  return '<div class="fbar'+(over?' over':'')+(pct<=15?' low':'')+'" role="img" aria-label="'+esc(t('capOf',{p:pct,c:fmtL(cap)}))+'"><i class="f-'+f+'" style="width:'+w+'%"></i></div>'
    +'<p class="fcap"><span>'+esc(t('capOf',{p:pct,c:fmtL(cap)}))+'</span>'+(over?'<b>'+esc(t('overCap'))+'</b>':'<span>'+esc(t('capFree',{l:fmtL(Math.max(0,cap-stock))}))+'</span>')+'</p>';
}

function emptyBox(icon,title,sub,btn){
  return '<div class="empty"><div class="eic">'+ico(icon)+'</div><b>'+esc(title)+'</b><p>'+esc(sub)+'</p>'+(btn||'')+'</div>';
}

/* 使用予定(両方の燃料を日付順に。残りは燃料ごと) */
function renderPlans(C){
  var td=today(),pend=pendingIds(),h='';
  C.gasoleo.plans.concat(C.gasolina.plans).sort(byDate).forEach(function(p){
    var neg=p.bal<0,d=pd(p.data),f=combOf(p);
    var pills='<span class="pill f-'+f+'">'+esc(t(f==='gasoleo'?'gasoleoS':f))+'</span>'
      +(p.data<td?'<span class="pill late">'+esc(t('late'))+'</span>':(p.data===td?'<span class="pill today">'+esc(t('today'))+'</span>':''))
      +(p.editado?'<span class="pill edit">'+esc(t('editedPill'))+'</span>':'')
      +(pend[p.id]?'<span class="pill pend">'+esc(t('notSent'))+'</span>':'');
    h+='<button type="button" class="row'+(S.editId===p.id?' sel':'')+'" data-open="'+esc(p.id)+'">'
      +'<div class="dblock"><b class="num">'+(d?d.getDate():'')+'</b><span>'+esc(d?d.toLocaleDateString(LOC[lang],{month:'short'}):'')+'</span></div>'
      +'<div class="lmain"><div class="lt1"><b class="num">'+esc(fmtL(p.litros))+' L</b>'+pills+'</div>'
      +'<div class="lt2">'+esc([wday(p.data),destName(p.destino),p.odometro,p.nota,p.quem].filter(Boolean).join(' · '))+'</div></div>'
      +'<div class="lright"><span>'+esc(neg?t('short'):t('remain'))+'</span><b class="num'+(neg?' bad':'')+'">'+esc(fmtL(Math.abs(p.bal)))+' L</b></div>'
      +ico('chev','chev')+'</button>';
  });
  $('lResv').innerHTML=h||emptyBox('cal',noDot(t('noPlans')),t('noPlansSub'),S.admin?'<button type="button" class="btn sm tinted" id="btnAddEmpty">'+esc(t('addRec'))+'</button>':'');
}

/* 入力シート */
function formRefBook(){
  var dt=$('fData').value||today();
  var exId=S.editId||(S.retryIdx!==null&&Q[S.retryIdx]&&Q[S.retryIdx].p&&Q[S.retryIdx].p.id)||'';
  var cr=Infinity;
  if(exId){var ex=S.movs.filter(function(x){return x.id===exId})[0];if(ex&&ex.criado)cr=ex.criado}
  return bookBefore(S.movs,S.cfg,S.comb,dt,cr,exId);
}
function renderForm(C){
  var sh=$('sheet');
  sh.classList.remove('t-compra','t-uso','t-reserva','t-ajuste');
  sh.classList.add('t-'+(S.usedId?'uso':S.tipo));
  $('seg').hidden=!!(S.usedId||(S.retryIdx!==null&&Q[S.retryIdx]&&Q[S.retryIdx].a==='used'));
  setSeg('seg','data-tipo',S.tipo);
  setSeg('segC','data-comb',S.comb);
  $('litersLbl').textContent=t(S.tipo==='ajuste'&&!S.usedId?'measuredLbl':'liters');
  if(!$('fData').value)$('fData').value=today();
  $('formTitle').textContent=S.retryIdx!==null?t('retryTitle'):S.usedId?t('usedTitle'):S.editId?t('editTitle'):t('sheetNew');
  $('btnSave').textContent=S.usedId?t('usedSave'):S.editId||S.retryIdx!==null?t('update'):t('save');
  $('btnSaveTop').textContent=t('saveShort');
  renderDest();
  $('quick').innerHTML=S.cfg.rapido.map(function(r){return '<button type="button" data-q="'+r+'">+'+esc(fmtL(r))+'</button>'}).join('');
  dateWarn();
  preview(C);
}

function renderDest(){
  var sel=$('fDest'),list=S.cfg.dest.slice();
  if(S.dest&&S.dest!=='Outro'&&!findDest(list,S.dest))list.push(S.dest);
  if(!S.dest||(S.dest!=='Outro'&&!findDest(list,S.dest)))S.dest=list[0]||'Outro';
  var cur=S.dest==='Outro'?'Outro':findDest(list,S.dest);
  sel.innerHTML=list.map(function(d){return '<option value="'+esc(d)+'">'+esc(destName(d))+'</option>'}).join('')+'<option value="Outro">'+esc(t('destOtherW'))+'</option>';
  sel.value=cur;
  $('wDestTxt').hidden=S.dest!=='Outro';
}

function renderSettings(){
  $('adminOff').hidden=S.admin;$('adminOn').hidden=!S.admin;

  var ln=$('lockNotice');
  ln.hidden=!S.sysLocked;
  if(S.sysLocked)ln.innerHTML='<div class="lockbox"><div class="group"><div class="row"><span class="ic red">'+ico('warn')+'</span><span class="rt">'+esc(t('lockedBanner'))+'</span></div></div></div>';

  if(document.activeElement!==$('fNome'))$('fNome').value=S.nome;
  if(document.activeElement!==$('fNomeIn')&&!$('fNomeIn').value)$('fNomeIn').value=S.nome;
  $('fNome').classList.toggle('need',S.admin&&!S.nome);
  var vis=$('fCode').type==='text',eb=$('btnEye');
  eb.setAttribute('aria-pressed',vis?'true':'false');eb.title=t(vis?'hideCode':'showCode');eb.setAttribute('aria-label',eb.title);
  eb.querySelector('use').setAttribute('href',vis?'#i-eyex':'#i-eye');
  $('demoNote').hidden=!DEMO;$('demoNote').textContent=t('bannerDemo');
  if(!S.admin)return;

  var mas=isMaster();
  $('roleLbl').textContent=t(mas?'roleMaster':'roleChief');
  $('roleIc').className='ic '+(mas?'indigo':'green');
  $('roleIc').innerHTML=ico(mas?'shield':'key');

  var lm=$('lockManage');
  lm.hidden=!(mas&&S.sysLocked);
  if(mas&&S.sysLocked){
    lm.innerHTML='<div class="lockbox"><div class="group"><div class="row"><span class="ic red">'+ico('warn')+'</span><span class="rt">'+esc(t('lockedBanner'))+'</span><button type="button" class="btn sm danger tinted" id="btnUnlock">'+esc(t('unlockBtn'))+'</button></div></div></div>';
  }

  $('masterSetupBox').hidden=!S.needsMaster;
  $('masterSection').hidden=!mas;
  $('codesManageBox').hidden=!!S.needsMaster;

  if(!mas)return;
  var c=S.cfg;
  [['cCapG','gasoleo'],['cCapP','gasolina']].forEach(function(x){var el=$(x[0]);if(document.activeElement!==el)el.value=c.cap[x[1]]>0?String(c.cap[x[1]]):''});
  if(document.activeElement!==$('cRap'))$('cRap').value=c.rapido.join(', ');
  $('cDest').innerHTML=c.dest.length?c.dest.map(function(d){
    return '<div class="row drow"><button type="button" class="delc" data-ddel="'+esc(d)+'" aria-label="'+esc(t('destDel')+': '+destName(d))+'">'+ico('delc')+'</button><span class="rt">'+esc(destName(d))+'</span></div>';
  }).join(''):'<div class="row"><span class="rt mut">'+esc(t('destNone'))+'</span></div>';
}

/* 履歴: 月ごとのまとまりで新しい順(全種別フィルタ + 段階的なもっと見る表示) */
function renderHist(){
  setSeg('filtro','data-f',S.filtro);
  setSeg('filtroC','data-fc',S.filtroC);
  var q=S.q.trim().toLowerCase(),pend=pendingIds();
  var base=S.movs;
  var matched=base.filter(function(m){
    if(S.filtro==='todos'){if(m.tipo==='reserva'&&!q)return false}
    else if(m.tipo!==S.filtro)return false;
    if(S.filtroC!=='todos'&&combOf(m)!==S.filtroC)return false;
    if(q&&[destName(m.destino),m.nota,m.quem,m.odometro,m.editado,m.data,fmtD(m.data),t(combOf(m))].join(' ').toLowerCase().indexOf(q)<0)return false;
    return true;
  }).sort(function(a,b){return -byDate(a,b)});
  var total=matched.length,list=matched.slice(0,S.histLim);
  if(!list.length){
    $('lHist').innerHTML='<div class="group" style="margin-top:6px">'+(base.length?emptyBox('search',t('noResults'),t('noResultsSub')):emptyBox('clock',noDot(t('noHist')),t('noHistSub')))+'</div>';
    return;
  }
  var h='',curM='';
  list.forEach(function(m){
    var mk=String(m.data).slice(0,7);
    if(mk!==curM){
      if(curM)h+='</div>';
      curM=mk;var d=pd(mk+'-01');
      h+='<h3 class="ghead">'+esc(d?d.toLocaleDateString(LOC[lang],{year:'numeric',month:'long'}):mk)+'</h3><div class="group list">';
    }
    var buy=m.tipo==='compra',adj=m.tipo==='ajuste',plan=m.tipo==='reserva',f=combOf(m);
    var kLbl=buy?t('segBuy'):adj?t('segAdj'):plan?t('plan'):t('segUse');
    var iconName=buy?'plus':adj?'clip':plan?'cal':'minus';
    var det=[fmtDs(m.data),(buy||adj)?'':destName(m.destino),m.odometro,adj&&m.medido!=null?(t('measuredLbl')+' '+fmtL(m.medido)+' L'):'',m.nota,m.quem].filter(Boolean).join(' · ');
    var amt=buy?(m.preco>0?esc(fmtMT(m.litros*m.preco)):esc(t('noPrice'))):'';
    var qtyStr=adj?(fmtSL(m.litros)+' L'):((buy?'+':plan?'':'−')+fmtL(m.litros)+' L');
    var qtyCls=buy||(adj&&m.litros>0)?' plus':(adj&&m.litros<0?' bad':'');
    var pills=(m.editado?' <span class="pill edit">'+esc(t('editedPill'))+'</span>':'')
      +(pend[m.id]?' <span class="pill pend">'+esc(t('notSent'))+'</span>':'');
    h+='<button type="button" class="row'+(S.editId===m.id?' sel':'')+'" data-open="'+esc(m.id)+'">'
      +'<span class="ic f-'+f+'">'+ico(iconName)+'</span>'
      +'<div class="lmain"><div class="lt1">'+esc(kLbl)+' · '+esc(t(f==='gasoleo'?'gasoleoS':f))+pills+'</div>'
      +'<div class="lt2">'+esc(det)+'</div></div>'
      +'<div class="lright"><b class="num'+qtyCls+'">'+esc(qtyStr)+'</b>'+(amt?'<span class="num">'+amt+'</span>':'')+'</div>'
      +ico('chev','chev')+'</button>';
  });
  h+='</div>';
  if(total>list.length){
    h+='<div class="morebox"><p class="num">'+esc(t('histCount',{n:total,m:list.length}))+'</p><button type="button" class="btn sm tinted" id="btnHistMore" style="margin:0 auto">'+esc(t('showMore'))+'</button></div>';
  }
  $('lHist').innerHTML=h;
}
function wday(s){var d=pd(s);return d?d.toLocaleDateString(LOC[lang],{weekday:'short'}):''}
function destName(d){return d==='Viatura'?t('destCar'):d==='Gerador'?t('destGen'):d==='Outro'?t('destOther'):(d||'')}

/* ---------- グラフ: 期間送り + 期間内単価での金額試算 + 使い道別内訳 ---------- */
var CH=null;
function niceStep(v){var p=Math.pow(10,Math.floor(Math.log(v)/Math.LN10)),r=v/p;return (r<=1?1:r<=2?2:r<=5?5:10)*p}
function barPath(x,y,w,h){var r=Math.min(4,h,w/2);return 'M'+x+','+(y+h)+'V'+(y+r)+'Q'+x+','+y+' '+(x+r)+','+y+'H'+(x+w-r)+'Q'+(x+w)+','+y+' '+(x+w)+','+(y+r)+'V'+(y+h)+'Z'}
function renderChart(){
  setSeg('cFuel','data-cf',S.cFuel);
  setSeg('cPer','data-cp',S.cPer);
  var per=S.cPer,d=chartData(S.cFuel,per,S.cOff),W1=per==='w';
  CH={d:d,per:per};

  $('perRange').textContent=perRangeLabel(d.keys,per);
  $('btnPrevPer').title=t('prevPer');$('btnPrevPer').setAttribute('aria-label',t('prevPer'));
  $('btnNextPer').title=t('nextPer');$('btnNextPer').setAttribute('aria-label',t('nextPer'));
  $('btnNextPer').disabled=S.cOff===0;
  $('btnNowPer').hidden=S.cOff===0;

  var pr2=Math.round(d.avgPrice*100)/100;
  var note=d.n?t(W1?'avgNoteW':'avgNoteM',{n:d.n}):t('avgNoteCur');
  var tiles=[
    [t(W1?'avgUseW':'avgUseM'),fmtL(d.avgUse)+' L',note,'use'],
    [t(W1?'avgBuyW':'avgBuyM'),fmtL(d.avgBuy)+' L',note,'buy'],
    [t('spent'),fmtMT(d.spent),'',''],
    [t('avgPrice'),d.avgPrice?fmtP(pr2)+' MT/L':'—',d.priceFallback?t('avgPriceGlobal'):'',''],
    [t('useCost'),d.avgPrice?fmtMT(d.useSum*d.avgPrice):'—',d.avgPrice?fmtL(d.useSum)+' L × '+fmtP(pr2)+' MT/L':t('useCostNote'),'',d.hasAdj?'':'wide']
  ];
  if(d.hasAdj){
    tiles.push([t('adjStat'),fmtSL(d.adjSum)+' L','','']);
  }
  $('cStats').innerHTML=d.has?tiles.map(function(x){return '<div class="stat'+(x[3]?' s-'+x[3]:'')+(x[4]?' '+x[4]:'')+'"><span>'+(x[3]?'<i></i>':'')+esc(x[0])+'</span><b class="num">'+esc(x[1])+'</b>'+(x[2]?'<small>'+esc(x[2])+'</small>':'')+'</div>'}).join(''):'';
  $('cStats').hidden=!d.has;$('tview').hidden=!d.has;$('destChartHead').hidden=!d.has;$('cDestBreak').hidden=!d.has;
  $('cLegend').innerHTML=d.has?'<span><i class="k buy"></i>'+esc(t('segBuy'))+'</span><span><i class="k use"></i>'+esc(t('segUse'))+'</span><span><i class="k avg"></i>'+esc(t('avgLine'))+'</span>':'';
  $('cLegend').hidden=!d.has;
  var bx=$('cBox'),tip=$('cTip');tip.hidden=true;
  var old=bx.querySelector('svg.chart,.empty');if(old)old.remove();
  if(!d.has){bx.insertAdjacentHTML('afterbegin',emptyBox('chart',noDot(t('noData')),t('noDataSub')));$('cTable').innerHTML='';$('cDestBreak').innerHTML='';return}

  var W=Math.max(280,bx.clientWidth||640),H=236,pl=42,pr=4,pt=22,pb=26,iw=W-pl-pr,ih=H-pt-pb,n=d.rows.length;
  var mx=d.avgUse;d.rows.forEach(function(r){mx=Math.max(mx,r.buy,r.use)});
  var step=niceStep(Math.max(mx,1)/4),top=Math.ceil(Math.max(mx,1)/step)*step;
  var y=function(v){return pt+ih-v/top*ih};
  var gw=iw/n,bw=Math.max(3,Math.min(16,(gw-8)/2)),s='';
  for(var v=0;v<=top+1e-9;v+=step){
    s+='<line class="grid" x1="'+pl+'" x2="'+(W-pr)+'" y1="'+y(v)+'" y2="'+y(v)+'"/>'
      +'<text class="ax" x="'+(pl-6)+'" y="'+(y(v)+4)+'" text-anchor="end">'+esc(fmtL(v))+'</text>';
  }
  s+='<text class="ax" x="'+(pl-6)+'" y="'+(pt-8)+'" text-anchor="end">L</text>';
  var every=gw<34?2:1;
  d.rows.forEach(function(r,i){
    s+='<rect class="hit" data-i="'+i+'" tabindex="0" role="img" aria-label="'+esc(perLong(r.k,per)+': '+t('segBuy')+' '+fmtL(r.buy)+' L, '+t('segUse')+' '+fmtL(r.use)+' L')+'" x="'+(pl+gw*i+1)+'" y="'+pt+'" width="'+(gw-2)+'" height="'+ih+'" rx="6"/>';
  });
  d.rows.forEach(function(r,i){
    var cx=pl+gw*i+gw/2;
    if(r.buy>0){var hb=ih-(y(r.buy)-pt);s+='<path class="b buy" d="'+barPath(cx-bw-1,y(r.buy),bw,Math.max(1,hb))+'" pointer-events="none"/>'}
    if(r.use>0){var hu=ih-(y(r.use)-pt);s+='<path class="b use" d="'+barPath(cx+1,y(r.use),bw,Math.max(1,hu))+'" pointer-events="none"/>'}
    if((n-1-i)%every===0)s+='<text class="ax'+(i===n-1&&S.cOff===0?' cur':'')+'" x="'+cx+'" y="'+(H-7)+'" text-anchor="middle">'+esc(perLabel(r.k,per,i))+'</text>';
  });
  s+='<line class="base" x1="'+pl+'" x2="'+(W-pr)+'" y1="'+(pt+ih)+'" y2="'+(pt+ih)+'"/>';
  if(d.avgUse>0)s+='<line class="avg" x1="'+pl+'" x2="'+(W-pr)+'" y1="'+y(d.avgUse)+'" y2="'+y(d.avgUse)+'" pointer-events="none"/>';
  var svg='<svg class="chart" width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" role="group" aria-label="'+esc(t('chart')+' · '+t(S.cFuel))+'">'+s+'</svg>';
  bx.insertAdjacentHTML('afterbegin',svg);
  CH.geo={pl:pl,gw:gw,y:y};

  /* 表で見る */
  var th='<table class="mtab"><thead><tr><th>'+esc(t('period'))+'</th><th>'+esc(t('segBuy'))+' (L)</th><th>'+esc(t('segUse'))+' (L)</th>'+(d.hasAdj?'<th>'+esc(t('segAdj'))+' (L)</th>':'')+'<th>MT</th></tr></thead><tbody>';
  d.rows.slice().reverse().forEach(function(r){
    th+='<tr><td>'+esc(perLong(r.k,per))+'</td><td class="num">'+esc(fmtL(r.buy))+'</td><td class="num">'+esc(fmtL(r.use))+'</td>'
      +(d.hasAdj?'<td class="num">'+esc(r.adj?fmtSL(r.adj):'0')+'</td>':'')
      +'<td class="num">'+esc(r.spent?Math.round(r.spent).toLocaleString(LOC[lang]):'0')+'</td></tr>';
  });
  $('cTable').innerHTML=th+'</tbody></table>';

  /* 使い道ごとの内訳 */
  if(!d.destList.length){
    $('cDestBreak').innerHTML='<div class="row"><span class="rt mut">'+esc(t('noUsePer'))+'</span></div>';
  }else{
    var maxD=d.destList[0].litros||1;
    $('cDestBreak').innerHTML='<div class="dbreak">'+d.destList.map(function(it){
      var pct=d.useSum>0?Math.round(it.litros/d.useSum*100):0;
      var costStr=d.avgPrice>0?' · '+fmtMT(it.litros*d.avgPrice):'';
      return '<div class="dbitem"><div class="dbtop"><b>'+esc(destName(it.dest))+'</b><span class="num">'+esc(fmtL(it.litros)+' L ('+pct+'%)'+costStr)+'</span></div><div class="dbbar"><i style="width:'+Math.max(3,Math.round(it.litros/maxD*100))+'%"></i></div></div>';
    }).join('')+'</div>';
  }
}
function showTip(i){
  if(!CH||!CH.geo)return;
  var r=CH.d.rows[i],tip=$('cTip'),bx=$('cBox');if(!r)return;
  bx.querySelectorAll('.hit.on').forEach(function(e){e.classList.remove('on')});
  var hr=bx.querySelector('.hit[data-i="'+i+'"]');if(hr)hr.classList.add('on');
  tip.textContent='';
  var hd=document.createElement('b');hd.textContent=perLong(r.k,CH.per);tip.appendChild(hd);
  [[t('segBuy'),fmtL(r.buy)+' L'+(r.spent?' · '+fmtMT(r.spent):''),'buy'],[t('segUse'),fmtL(r.use)+' L','use']].forEach(function(x){
    var ln=document.createElement('div'),k=document.createElement('i');k.className='k '+x[2];ln.appendChild(k);
    ln.appendChild(document.createTextNode(x[0]+': '+x[1]));tip.appendChild(ln);
  });
  tip.hidden=false;
  var g=CH.geo,cx=g.pl+g.gw*i+g.gw/2,tw=tip.offsetWidth,th=tip.offsetHeight,bw=bx.clientWidth;
  tip.style.left=Math.max(0,Math.min(bw-tw,cx-tw/2))+'px';
  tip.style.top=(g.y(Math.max(r.buy,r.use))-th-10)+'px';
}
function hideTip(){$('cTip').hidden=true;$('cBox').querySelectorAll('.hit.on').forEach(function(e){e.classList.remove('on')})}
(function(){
  var bx=$('cBox');
  function hit(e){var el=e.target.closest&&e.target.closest('[data-i]');return el?+el.getAttribute('data-i'):null}
  bx.addEventListener('mouseover',function(e){var i=hit(e);if(i!=null)showTip(i)});
  bx.addEventListener('focusin',function(e){var i=hit(e);if(i!=null)showTip(i)});
  bx.addEventListener('click',function(e){var i=hit(e);if(i!=null)showTip(i)});
  bx.addEventListener('mouseleave',hideTip);
  bx.addEventListener('focusout',hideTip);
  var rt=null;window.addEventListener('resize',function(){clearTimeout(rt);rt=setTimeout(function(){if(S.tab==='chart')renderChart()},150)});
})();

/* ---------- 右から入る画面: 記録の詳細 / 言語 / 監査ログ ---------- */
function renderAuditPage(){
  $('pgTitle').textContent=t('auditBtn');
  var h='<div style="height:12px"></div><div class="segm" id="audSeg"><button type="button" data-af="imp">'+esc(t('auditImportant'))+'</button><button type="button" data-af="all">'+esc(t('auditAll'))+'</button></div>';
  if(S.auditLoading){
    $('pgBody').innerHTML=h+'<div class="group">'+emptyBox('reload',t('bannerLoad'),'')+'</div>';
    setSeg('audSeg','data-af',S.auditFilter);
    return;
  }
  var logs=(S.auditLogs||[]).filter(function(x){
    if(S.auditFilter==='all')return true;
    return ['edit','del','ajuste','lock','unlock','code','archive'].indexOf(x.acao)>=0;
  });
  if(!logs.length){
    $('pgBody').innerHTML=h+'<div class="group">'+emptyBox('shield',t('auditEmpty'),'')+'</div>';
    setSeg('audSeg','data-af',S.auditFilter);
    return;
  }
  h+='<div class="group">'+logs.map(function(x){
    var pCls=x.acao==='del'||x.acao==='lock'?'del':(x.acao==='edit'||x.acao==='ajuste'?'edit':'today');
    var cbTxt=x.comb?(' · '+t(x.comb==='gasolina'?'gasolina':'gasoleoS')):'';
    var who=[x.quem,x.papel==='master'?t('masterCodeLbl'):(x.papel==='chief'?t('chiefCodeLbl'):'')].filter(Boolean).join(' / ');
    return '<div class="audrow">'
      +'<div class="audtop"><span><span class="pill '+pCls+'">'+esc(t('act_'+x.acao)||x.acao)+'</span>'+esc(cbTxt)+'</span><span class="num">'+esc(x.dh+(who?' · '+who:''))+'</span></div>'
      +'<div class="auddiff">'
      +(x.antes?'<div class="bef"><b>'+esc(t('auditBefore'))+':</b> '+esc(x.antes)+'</div>':'')
      +(x.depois?'<div class="aft"><b>'+esc(x.antes?t('auditAfter'):t('details'))+':</b> '+esc(x.depois)+'</div>':'')
      +'</div></div>';
  }).join('')+'</div>';
  $('pgBody').innerHTML=h;
  setSeg('audSeg','data-af',S.auditFilter);
}
function renderPage(){
  var pg=S.page,h='';
  $('backLbl').textContent=t(TABS[pg.from]||'tabStock');
  if(pg.k==='lang'){
    $('pgTitle').textContent=t('language');
    h='<div style="height:20px"></div><div class="group">'+LANGS.map(function(l){
      return '<button type="button" class="row langrow" data-lang="'+l[0]+'"><span class="rt">'+esc(l[1])+'</span>'+(l[0]===lang?ico('check','chk'):'')+'</button>';
    }).join('')+'</div>';
    $('pgBody').innerHTML=h;return;
  }
  if(pg.k==='audit'){renderAuditPage();return}

  var m=S.movs.filter(function(x){return x.id===pg.id})[0];
  if(!m){closePage();return}
  var f=combOf(m),buy=m.tipo==='compra',plan=m.tipo==='reserva',adj=m.tipo==='ajuste',pend=pendingIds()[m.id];
  var kind=buy?t('segBuy'):plan?t('plan'):adj?t('segAdj'):t('segUse');
  $('pgTitle').textContent=t('details');
  var heroQty=adj?(fmtSL(m.litros)+' L'):((buy?'+':plan?'':'−')+fmtL(m.litros)+' L');
  h='<div class="dhero"><div class="ic f-'+f+'">'+ico(buy?'plus':plan?'cal':adj?'clip':'minus')+'</div>'
    +'<b class="num">'+esc(heroQty)+'</b><span>'+esc(kind+' · '+t(f))+'</span></div>';
  var rows=[[t('date'),fmtD(m.data)+' ('+wday(m.data)+')'],[t('kind'),kind],[t('fuel'),t(f)]];
  if(adj){
    if(m.medido!=null)rows.push([t('measuredLbl'),fmtL(m.medido)+' L']);
    rows.push([t('diffLbl'),fmtSL(m.litros)+' L',m.litros<0]);
  }else{
    rows.push([t('liters'),fmtL(m.litros)+' L']);
  }
  if(buy){
    rows.push([t('priceShort'),m.preco>0?fmtP(m.preco)+' MT/L':t('noPrice')]);
    if(m.preco>0)rows.push([t('amount'),fmtL(m.litros)+' L × '+fmtP(m.preco)+' MT/L = '+fmtMT(m.litros*m.preco)]);
  }else if(!adj){
    rows.push([t('dest'),destName(m.destino)||'—']);
    if(m.odometro)rows.push([t('odoLbl'),m.odometro]);
  }
  if(plan){var p=calc(f).plans.filter(function(x){return x.id===m.id})[0];if(p)rows.push([t('afterPlan'),(p.bal<0?t('short')+' ':'')+fmtL(Math.abs(p.bal))+' L',p.bal<0])}
  rows.push([t('note'),m.nota||'—'],[t('recBy'),m.quem||'—']);
  if(m.editado)rows.push([t('editedBy'),m.editado]);
  if(pend)rows.push([t('statusLbl'),t('notSent')]);
  h+='<div class="group">'+rows.map(function(r){return '<div class="row"><span class="rt mut">'+esc(r[0])+'</span><span class="rv num" style="color:var('+(r[2]?'--redT':'--label')+')">'+esc(r[1])+'</span></div>'}).join('')+'</div>';
  if(S.admin){
    h+='<div class="group">'+(plan?'<button type="button" class="row act" data-act="used" data-id="'+esc(m.id)+'">'+esc(t('markUsed'))+'</button>':'')
      +'<button type="button" class="row act" data-act="edit" data-id="'+esc(m.id)+'">'+esc(t('editTitle'))+'</button></div>'
      +'<div class="group"><button type="button" class="row act red" data-act="del" data-id="'+esc(m.id)+'">'+esc(t('delRec'))+'</button></div>';
  }
  $('pgBody').innerHTML=h;
}

var KBD=false;document.addEventListener('keydown',function(){KBD=true},true);document.addEventListener('pointerdown',function(){KBD=false},true);
function curView(){return $('v-'+S.tab)}
function openPage(pg){
  S.page=pg;renderPage();
  var p=$('page');p.scrollTop=0;p.classList.remove('scrolled');p.setAttribute('aria-hidden','false');
  var v=curView();v.classList.add('back');
  void p.offsetWidth;p.classList.add('on');if(!WIDE.matches)v.classList.add('under');
  if(KBD)setTimeout(function(){$('btnBack').focus({preventScroll:true})},400);
}
function closePage(instant){
  var p=$('page'),v=curView();
  if(!p.classList.contains('on')){S.page=null;return}
  if(instant){p.style.transition='none';v.style.transition='none'}
  p.classList.remove('on');v.classList.remove('under');p.setAttribute('aria-hidden','true');
  var done=function(){S.page=null;p.style.transition='';v.style.transition='';v.classList.remove('back')};
  if(instant)done();else setTimeout(function(){if(!p.classList.contains('on'))done()},400);
}
(function(){
  var p=$('page'),x0=null,dx=0;
  p.addEventListener('touchstart',function(e){var x=e.touches[0].clientX-p.getBoundingClientRect().left;if(x<28){x0=e.touches[0].clientX;dx=0}else x0=null},{passive:true});
  p.addEventListener('touchmove',function(e){if(x0==null)return;dx=Math.max(0,e.touches[0].clientX-x0);p.classList.add('drag');p.style.transform='translateX('+dx+'px)'},{passive:true});
  p.addEventListener('touchend',function(){if(x0==null)return;x0=null;p.classList.remove('drag');p.style.transform='';if(dx>p.clientWidth*.33)closePage()});
})();

/* ---------- タブ ---------- */
function showTab(tab){
  if(S.page)closePage(true);
  if(tab===S.tab){curView().scrollTo({top:0,behavior:'smooth'});return}
  S.tab=tab;
  document.querySelectorAll('.view').forEach(function(v){v.classList.toggle('on',v.id==='v-'+tab)});
  document.querySelectorAll('.tab').forEach(function(b){var on=b.getAttribute('data-tab')===tab;b.classList.toggle('on',on);b.setAttribute('aria-selected',on?'true':'false')});
  if(tab==='chart')renderChart();
}
document.querySelectorAll('.view,.page').forEach(function(v){
  v.addEventListener('scroll',function(){v.classList.toggle('scrolled',v.scrollTop>(v.classList.contains('page')?2:30))},{passive:true});
});

/* ---------- 下から出るシート ---------- */
function openSheet(){
  if(!S.admin)return;
  render();
  var sh=$('sheet');sh.setAttribute('aria-hidden','false');sh.querySelector('.sbody').scrollTop=0;
  $('scrim').classList.add('on');
  void sh.offsetWidth;sh.classList.add('on');
  if(window.matchMedia('(hover:hover)').matches)setTimeout(function(){$('fLitros').focus({preventScroll:true})},420);
}
function closeSheet(){
  var sh=$('sheet');if(!sh.classList.contains('on'))return;
  sh.classList.remove('on');sh.setAttribute('aria-hidden','true');
  if(!$('asheet').classList.contains('on'))$('scrim').classList.remove('on');
  if(document.activeElement&&sh.contains(document.activeElement))document.activeElement.blur();
  if(S.editId||S.usedId||S.retryIdx!==null){clearForm();render()}
}
(function(){
  var sh=$('sheet'),y0=null,dy=0;
  function down(e){if(WIDE.matches||e.target.closest('button'))return;y0=e.clientY;dy=0;e.currentTarget.setPointerCapture(e.pointerId)}
  function move(e){if(y0==null)return;dy=Math.max(0,e.clientY-y0);sh.classList.add('drag');sh.style.transform='translateY('+dy+'px)'}
  function up(){if(y0==null)return;y0=null;sh.classList.remove('drag');sh.style.transform='';if(dy>110)closeSheet()}
  [$('grab'),$('shead')].forEach(function(el){el.addEventListener('pointerdown',down);el.addEventListener('pointermove',move);el.addEventListener('pointerup',up);el.addEventListener('pointercancel',up)});
})();

/* アクションシート */
var ACT=[];
function showActions(title,items){
  ACT=items;
  $('aMain').innerHTML=(title?'<div class="atitle">'+esc(title)+'</div>':'')+items.map(function(it,i){return '<button type="button" class="abtn'+(it.red?' red':'')+'" data-ai="'+i+'">'+esc(it.label)+'</button>'}).join('');
  var a=$('asheet');a.setAttribute('aria-hidden','false');
  $('scrim').classList.add('on','top');
  void a.offsetWidth;a.classList.add('on');
  setTimeout(function(){$('aCancel').focus({preventScroll:true})},300);
}
function closeActions(){
  var a=$('asheet');a.classList.remove('on');a.setAttribute('aria-hidden','true');
  $('scrim').classList.remove('top');
  if(!$('sheet').classList.contains('on'))$('scrim').classList.remove('on');
}

/* 一時的な知らせ */
var toastT=null;
function msg(text,err){
  var el=$('toast');
  el.innerHTML=ico(err?'warn':'checkc')+'<span></span>';el.querySelector('span').textContent=text;
  el.className='toast '+(err?'err':'ok');el.hidden=false;
  void el.offsetWidth;el.classList.add('on');
  clearTimeout(toastT);
  toastT=setTimeout(function(){el.classList.remove('on');toastT=setTimeout(function(){el.hidden=true},450)},err?4200:2200);
}

/* 入力中に結果を先に見せる(棚卸しでは 帳簿 → 実測 と差異を表示) */
function preview(C){
  var el=$('pv'),raw=$('fLitros').value.trim(),l=num(raw);
  var effTipo=S.usedId?'uso':S.tipo;
  if(effTipo==='ajuste'){
    if(!raw||isNaN(l)||l<0){el.hidden=true;return}
    var bk=formRefBook(),df=round1(l-bk),nmA=esc(t(S.comb))+' · ';
    var dfTxt=df===0?esc(t('noDiff')):esc(t('diffLbl'))+': <b class="'+(df<0?'bad':'plus')+'">'+esc(fmtSL(df)+' L')+'</b>';
    el.innerHTML=nmA+esc(t('pvAdj',{b:fmtL(bk),m:fmtL(l)}))+'<br>'+dfTxt;
    el.hidden=false;return;
  }
  if(!(l>0)||(S.editId&&!S.usedId)){el.hidden=true;return}
  var c=C?C[S.comb]:calc(S.comb),nm=esc(t(S.comb))+' · ';
  if(effTipo==='compra'){
    var pr=num($('fPreco').value);
    el.innerHTML=nm+esc(t('stock'))+' '+esc(fmtL(c.stock))+' → <b>'+esc(fmtL(c.stock+l))+' L</b>'
      +(pr>0?'<br>'+esc(t('total'))+': '+esc(fmtL(l))+' L × '+esc(fmtP(pr))+' MT/L = <b>'+esc(fmtMT(l*pr))+'</b>':'');
  }
  else if(effTipo==='uso')el.innerHTML=nm+esc(t('stock'))+' '+esc(fmtL(c.stock))+' → <b class="'+(c.stock-l<0?'bad':'')+'">'+esc(fmtL(c.stock-l))+' L</b>';
  else el.innerHTML=nm+esc(t('available'))+' '+esc(fmtL(c.avail))+' → <b class="'+(c.avail-l<0?'bad':'')+'">'+esc(fmtL(c.avail-l))+' L</b>';
  el.hidden=false;
}

function dateWarn(){var d=$('fData').value,tp=S.usedId?'uso':S.tipo;$('dWarn').hidden=!(tp!=='reserva'&&d&&d>today());if(tp==='ajuste')preview()}

/* 記録を CSV で保存(明示的な UTF-8 BOM '\uFEFF' を付け、Excel での文字化けを防ぐ) */
function csvCell(v,txt){v=String(v==null?'':v);if(txt&&/^[=+\-@]/.test(v))v="'"+v;return /[",\n\r;]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v}
function exportCsv(){
  var rows=[[t('date'),t('kind'),t('fuel'),t('liters'),t('measuredLbl'),t('price'),t('amount')+' (MT)',t('dest'),t('odoLbl'),t('note'),t('nameShort'),t('editedBy')]];
  var tn={compra:t('fBuy'),uso:t('fUse'),reserva:t('plan'),ajuste:t('segAdj')};
  S.movs.slice().sort(byDate).forEach(function(m){
    var pr=m.tipo==='compra'&&m.preco>0?m.preco:'';
    var med=m.tipo==='ajuste'&&m.medido!=null?m.medido:'';
    rows.push([m.data,tn[m.tipo]||m.tipo,t(combOf(m)),m.litros,med,pr,pr?Math.round(m.litros*pr*100)/100:'',destName(m.destino),m.odometro||'',m.nota,m.quem,m.editado||'']);
  });
  var body=rows.map(function(r){return r.map(function(v,i){return csvCell(v,i<3||i>6)}).join(',')}).join('\r\n');
  var a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\uFEFF'+body],{type:'text/csv;charset=utf-8'}));
  a.download='combustivel_'+today()+'.csv';document.body.appendChild(a);a.click();
  setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},1000);
}

/* ---------- 動作 ---------- */
function clearAuth(){
  S.admin=false;S.code='';S.role='';S.needsMaster=false;
  LS.removeItem('fuel_code');LS.removeItem('fuel_role');
}
function load(){
  return api('list').then(function(r){
    if(r&&r.ok&&r.movs){takeServer(r);S.loaded=true;S.err=false;S.online=true}
    else S.err=true;
  }).catch(function(){S.online=false;if(!S.loaded)S.err=false}).then(function(){render();return flush()});
}
function checkAdmin(){
  if(!S.code){S.admin=false;S.role='';return Promise.resolve()}
  return api('check',{token:S.code}).then(function(r){
    syncAuthMeta(r);
    S.admin=!!(r&&r.ok);
    if(!S.admin){
      clearAuth();
      if(Q.length){S.sendErr=t(r&&r.error==='locked'?'lockedNow':'errAuth',{time:hhmm()});S.errKind='auth'}
    }
  }).catch(function(){S.admin=!!S.code;if(!S.role)S.role='chief'});
}

/* 書き込みは一度キューに入れてから送る。圏外ならキューに残り、電波が戻ると送られる */
function mut(a,p){
  if(S.nome&&a!=='cfg')p.quem=S.nome;
  Q.push({a:a,p:p,t:Date.now()});saveQ();render();
  return flush();
}
var flushing=null;
function flush(){
  if(flushing)return flushing;
  if(!Q.length||!S.code)return Promise.resolve();
  var total=Q.length,done=0;
  S.sending={a:0,b:total};
  flushing=new Promise(function(resolve){
    function step(){
      if(!Q.length){S.sending=null;S.sendErr='';S.errKind='';flushing=null;render();return resolve()}
      var it=Q[0],p={};for(var k in it.p)p[k]=it.p[k];p.token=S.code;
      S.sending={a:done,b:total};render();
      api(it.a,p).then(function(r){
        if(r&&r.ok){Q.shift();saveQ();done++;S.online=true;if(r.movs)takeServer(r);return step()}
        S.sending=null;flushing=null;syncAuthMeta(r);
        if(r&&(r.error==='auth'||r.error==='locked')){
          S.sendErr=t(r.error==='locked'?'lockedNow':'errAuth',{time:hhmm()});
          S.errKind='auth';clearAuth();
        }else{
          S.sendErr=t('errServer',{time:hhmm(),e:(r&&r.error)||'?'});S.errKind='server';
        }
        render();resolve();
      }).catch(function(){S.sending=null;flushing=null;S.online=false;S.sendErr='';S.errKind='';render();resolve()});
    }
    step();
  });
  return flushing;
}

function clearForm(){
  S.editId=null;S.usedId=null;S.retryIdx=null;
  $('fLitros').value='';$('fPreco').value='';$('fPreco').classList.remove('need');
  $('fNota').value='';$('fDestTxt').value='';$('fOdo').value='';$('fData').value=today();
}
function fillDestField(d){
  if(d&&d!=='Outro'&&!findDest(S.cfg.dest,d)){S.dest=d;$('fDestTxt').value=''}
  else{S.dest=d||'';$('fDestTxt').value=''}
}
function startEdit(id){
  var m=S.movs.filter(function(x){return x.id===id})[0];if(!m)return;
  clearForm();
  S.editId=id;S.tipo=m.tipo;S.comb=combOf(m);$('fData').value=m.data;
  if(m.tipo==='ajuste'){
    var med=m.medido!=null?m.medido:round1(bookBefore(S.movs,S.cfg,combOf(m),m.data,m.criado,m.id)+m.litros);
    $('fLitros').value=String(med);
  }else{
    $('fLitros').value=String(m.litros);
  }
  $('fNota').value=m.nota||'';$('fOdo').value=m.odometro||'';
  $('fPreco').value=m.preco>0?String(m.preco):'';$('fPreco').classList.remove('need');
  fillDestField(m.destino);
  openSheet();
}
function startUsed(id){
  var m=S.movs.filter(function(x){return x.id===id&&x.tipo==='reserva'})[0];if(!m)return;
  clearForm();
  S.usedId=id;S.tipo='uso';S.comb=combOf(m);
  $('fData').value=today();$('fLitros').value=String(m.litros);
  $('fNota').value=m.nota||'';$('fOdo').value=m.odometro||'';
  fillDestField(m.destino);
  openSheet();
}
function startRetry(){
  if(!canEditQueueHead())return;
  clearForm();
  var it=Q[0],p=it.p||{};
  S.retryIdx=0;
  S.tipo=it.a==='used'?'uso':(p.tipo||'uso');
  S.comb=combOf(p);
  $('fData').value=p.data||today();
  $('fLitros').value=p.tipo==='ajuste'&&p.medido!=null?String(p.medido):(p.litros!=null?String(p.litros):'');
  $('fPreco').value=p.preco>0?String(p.preco):'';
  $('fNota').value=p.nota||'';
  $('fOdo').value=p.odometro||'';
  if(p.novo&&p.destino&&!findDest(S.cfg.dest,p.destino)){S.dest='Outro';$('fDestTxt').value=p.destino}
  else fillDestField(p.destino);
  openSheet();
}
function newRecord(){if(S.editId||S.usedId||S.retryIdx!==null)clearForm();openSheet()}

function openAudit(){
  if(!isMaster())return;
  S.auditLoading=true;
  openPage({k:'audit',from:'set'});
  api('audit',{token:S.code,limit:200}).then(function(r){
    S.auditLoading=false;
    if(r&&r.ok)S.auditLogs=r.logs||[];
    else{S.auditLogs=[];msg(t('bannerErr'),true)}
    if(S.page&&S.page.k==='audit')renderAuditPage();
  }).catch(function(){
    S.auditLoading=false;S.auditLogs=[];msg(t('bannerErr'),true);
    if(S.page&&S.page.k==='audit')renderAuditPage();
  });
}

function promptArchive(){
  if(!isMaster())return;
  var cut=monthsAgo(6);
  var cnt=S.movs.filter(function(m){return m.tipo!=='reserva'&&m.data<cut}).length;
  if(!cnt){msg(t('archiveNone'));return}
  showActions(t('archiveAsk',{date:fmtD(cut),n:cnt}),[{label:t('archiveRun'),red:true,fn:function(){
    api('archive',{token:S.code,before:cut,quem:S.nome}).then(function(r){
      if(r&&r.ok){if(r.movs)takeServer(r);render();msg(t('archiveDone',{n:r.archived||cnt}))}
      else msg(t('saveErr'),true);
    }).catch(function(){msg(t('bannerErr'),true)});
  }}]);
}

function doUnlock(){
  if(!isMaster())return;
  api('unlock',{token:S.code,quem:S.nome}).then(function(r){
    if(r&&r.ok){syncAuthMeta(r);S.sysLocked=false;render();msg(t('unlockedMsg'))}
    else msg(t('saveErr'),true);
  }).catch(function(){msg(t('bannerErr'),true)});
}

function saveAccessCode(kind,inputId){
  var el=$(inputId),nc=el.value.trim();
  if(fold(nc).length<4){msg(t('shortCode'),true);el.focus();return}
  api('set_code',{token:S.code,kind:kind,newCode:nc,quem:S.nome}).then(function(r){
    if(r&&r.ok){
      el.value='';
      if(kind==='master'){S.code=nc;LS.setItem('fuel_code',nc);S.role='master';LS.setItem('fuel_role','master');S.hasMaster=true;S.needsMaster=false}
      syncAuthMeta(r);render();msg(t('codeSaved'));
    }else if(r&&r.error==='same_code')msg(t('sameCode'),true);
    else if(r&&r.error==='short_code')msg(t('shortCode'),true);
    else msg(t('saveErr'),true);
  }).catch(function(){msg(t('bannerErr'),true)});
}

document.addEventListener('click',function(e){
  var b=e.target.closest('button');if(!b)return;
  if(b.classList.contains('js-add')){newRecord();return}
  if(b.hasAttribute('data-tab')){showTab(b.getAttribute('data-tab'));return}
  if(b.hasAttribute('data-open')){openPage({k:'rec',id:b.getAttribute('data-open'),from:S.tab});return}
  if(b.hasAttribute('data-lang')){lang=b.getAttribute('data-lang');LS.setItem('fuel_lang',lang);if(b.hasAttribute('data-first'))hideFirst();render();return}
  if(b.hasAttribute('data-af')){S.auditFilter=b.getAttribute('data-af');renderAuditPage();return}
  if(b.hasAttribute('data-ddel')){
    var dd=b.getAttribute('data-ddel');
    showActions(t('destDelAsk',{d:destName(dd)}),[{label:t('destDel'),red:true,fn:function(){mut('cfg',{k:'dest-',v:dd});msg(t('cfgSaved'))}}]);return;
  }
  if(b.id==='btnDestAdd'){addDest();return}
  if(b.id==='btnSaveCap'){saveCaps();return}
  if(b.id==='btnSaveRap'){setRap();return}
  if(b.id==='btnUnlock'){doUnlock();return}
  if(b.id==='btnAudit'){openAudit();return}
  if(b.id==='btnArchive'){promptArchive();return}
  if(b.id==='btnMasterInit'){saveAccessCode('master','fMasterInit');return}
  if(b.id==='btnSaveChiefCode'){saveAccessCode('chief','fChiefNew');return}
  if(b.id==='btnSaveMasterCode'){saveAccessCode('master','fMasterNew');return}
  if(b.id==='btnHistMore'){S.histLim+=100;renderHist();return}
  if(b.id==='btnPrevPer'){S.cOff++;renderChart();return}
  if(b.id==='btnNextPer'){if(S.cOff>0){S.cOff--;renderChart()}return}
  if(b.id==='btnNowPer'){S.cOff=0;renderChart();return}
  if(b.hasAttribute('data-ai')){var it=ACT[+b.getAttribute('data-ai')];closeActions();if(it&&it.fn)it.fn();return}
  if(b.id==='btnSend'){S.sendErr='';flush();return}
  if(b.id==='btnRetryEdit'){startRetry();return}
  if(b.id==='btnDrop'){Q.shift();saveQ();S.sendErr='';S.errKind='';render();flush();return}
  if(b.id==='btnGoSet'){showTab('set');setTimeout(function(){$('fNomeIn').focus()},50);return}
  if(b.id==='btnAddEmpty'){newRecord();return}
  if(b.hasAttribute('data-tipo')){S.tipo=b.getAttribute('data-tipo');render();return}
  if(b.hasAttribute('data-comb')){S.comb=b.getAttribute('data-comb');render();return}
  if(b.hasAttribute('data-fc')){S.filtroC=b.getAttribute('data-fc');S.histLim=100;renderHist();return}
  if(b.hasAttribute('data-f')){S.filtro=b.getAttribute('data-f');S.histLim=100;renderHist();return}
  if(b.hasAttribute('data-cf')){S.cFuel=b.getAttribute('data-cf');renderChart();return}
  if(b.hasAttribute('data-cp')){S.cPer=b.getAttribute('data-cp');S.cOff=0;renderChart();return}
  if(b.hasAttribute('data-q')){var cur=num($('fLitros').value)||0;$('fLitros').value=String(round1(cur+(+b.getAttribute('data-q'))));preview();return}
  var act=b.getAttribute('data-act');
  if(act){
    var id=b.getAttribute('data-id');
    if(act==='del'){
      showActions(t('delAsk'),[{label:t('delRec'),red:true,fn:function(){if(S.editId===id)clearForm();closePage();mut('del',{id:id})}}]);
    }else if(act==='used'){startUsed(id)}
    else if(act==='edit'){startEdit(id)}
  }
});

$('btnBack').onclick=function(){closePage()};
$('scrim').onclick=function(){if($('asheet').classList.contains('on'))closeActions();else closeSheet()};
$('aCancel').onclick=closeActions;
$('btnCancel').onclick=function(){closeSheet()};
$('fLitros').addEventListener('input',function(){preview()});
$('fPreco').addEventListener('input',function(){this.classList.remove('need');preview()});

var saving=false;
function save(){
  if(saving)return;
  if(!S.nome){closeSheet();showTab('set');msg(t('needName'),true);setTimeout(function(){$('fNome').focus()},60);return}
  var rawL=$('fLitros').value.trim(),l=num(rawL);
  var effTipo=S.usedId?'uso':S.tipo;

  if(effTipo==='ajuste'){
    if(!rawL||isNaN(l)||l<0||l>=1e7){msg(t('needMeasured'),true);$('fLitros').focus();return}
  }else{
    if(!(l>0)||l>=1e7){msg(t('needLiters'),true);$('fLitros').focus();return}
  }

  var p={
    tipo:effTipo,comb:S.comb,data:$('fData').value||today(),
    nota:$('fNota').value.trim().slice(0,120),destino:'',odometro:''
  };

  if(effTipo==='ajuste'){
    p.medido=round1(l);
    p.litros=round1(p.medido-formRefBook());
  }else{
    p.litros=round1(l);
  }

  if(effTipo==='uso'||effTipo==='reserva'){
    if(S.dest==='Outro'){
      var dt=$('fDestTxt').value.replace(/\s+/g,' ').trim().slice(0,40);
      p.destino=dt?(findDest(S.cfg.dest,dt)||dt):'Outro';
      if(dt)p.novo=1;
    }else p.destino=S.dest;
    p.odometro=$('fOdo').value.replace(/\s+/g,' ').trim().slice(0,24);
  }
  if(effTipo==='compra'){
    var pr=num($('fPreco').value);
    if(!(pr>0)){msg(t('needPrice'),true);$('fPreco').classList.add('need');$('fPreco').focus();return}
    p.preco=Math.round(pr*100)/100;
  }
  if(p.destino&&p.destino!=='Outro')S.dest=p.destino;

  if(S.retryIdx!==null&&Q[S.retryIdx]){
    var oldQ=Q[S.retryIdx];
    p.id=oldQ.p.id||uid();
    if(oldQ.a==='used')p.nid=oldQ.p.nid||uid();
    if(oldQ.p.criado)p.criado=oldQ.p.criado;
    if(S.nome)p.quem=S.nome;
    Q[S.retryIdx].p=p;saveQ();
    S.sendErr='';S.errKind='';
    flush();
  }else if(S.usedId){
    p.id=S.usedId;p.nid=uid();
    if(S.page&&S.page.id===S.usedId)closePage(true);
    mut('used',p);
  }else if(S.editId){
    p.id=S.editId;mut('edit',p);
  }else{
    p.id=uid();p.criado=Date.now();mut('add',p);
  }

  saving=true;$('btnSave').disabled=true;$('btnSaveTop').disabled=true;
  setTimeout(function(){saving=false;$('btnSave').disabled=false;$('btnSaveTop').disabled=false},900);
  clearForm();closeSheet();render();msg(S.online||DEMO?t('saved'):t('savedOffline'));
}
$('btnSave').onclick=save;$('btnSaveTop').onclick=save;

$('fNome').addEventListener('change',function(){var v=$('fNome').value.trim().slice(0,30);if(!v){msg(t('needName'),true);$('fNome').value=S.nome;return}S.nome=v;LS.setItem('fuel_nome',v);render()});
var checking=false;
function codeDone(){checking=false;var b=$('btnCode');b.disabled=false;b.textContent=t('activate');$('fCode').type='password'}
$('btnCode').onclick=function(){
  var nm=$('fNomeIn').value.trim().slice(0,30);
  if(!nm){msg(t('needName'),true);$('fNomeIn').classList.add('need');$('fNomeIn').focus();return}
  var code=$('fCode').value.trim();if(!code){$('fCode').focus();return}if(checking)return;
  S.nome=nm;LS.setItem('fuel_nome',nm);
  checking=true;$('btnCode').disabled=true;$('btnCode').textContent=t('checking');
  api('check',{token:code}).then(function(r){
    codeDone();syncAuthMeta(r);
    if(r&&r.ok){
      S.code=code;LS.setItem('fuel_code',code);
      S.role=r.role||'chief';LS.setItem('fuel_role',S.role);
      S.admin=true;S.sendErr='';$('fCode').value='';render();
      msg(t(S.role==='master'?'roleMaster':'roleChief'));flush();
    }else if(r&&r.error==='locked'){
      S.sysLocked=true;render();msg(t('lockedNow'),true);
    }else{
      render();
      msg(r&&typeof r.left==='number'?t('badCodeLeft',{n:r.left}):t('badCode'),true);
    }
  }).catch(function(){
    codeDone();
    S.code=code;LS.setItem('fuel_code',code);S.role='chief';LS.setItem('fuel_role','chief');
    S.admin=true;$('fCode').value='';render();msg(t('codeOffline'),true);
  });
};
$('btnEye').onclick=function(){var f=$('fCode');f.type=f.type==='password'?'text':'password';renderSettings();f.focus()};
$('btnCsv').onclick=exportCsv;$('btnCsvTop').onclick=exportCsv;
$('btnLang').onclick=function(){openPage({k:'lang',from:'set'})};
$('fSearch').addEventListener('input',function(){S.q=this.value;S.histLim=100;$('btnClr').hidden=!S.q;renderHist()});
$('btnClr').onclick=function(){$('fSearch').value='';S.q='';S.histLim=100;this.hidden=true;renderHist();$('fSearch').focus()};
$('fData').addEventListener('input',dateWarn);$('fData').addEventListener('change',dateWarn);

function onEnter(el,fn){if(!el)return;el.addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){e.preventDefault();fn()}})}
onEnter($('fCode'),function(){$('btnCode').click()});
onEnter($('fNomeIn'),function(){$('fCode').focus()});
$('fNomeIn').addEventListener('input',function(){this.classList.remove('need')});
onEnter($('fLitros'),save);
onEnter($('fPreco'),save);
onEnter($('fOdo'),save);
onEnter($('fNota'),save);
onEnter($('fDestTxt'),save);
$('fDest').addEventListener('change',function(){S.dest=this.value;$('wDestTxt').hidden=S.dest!=='Outro';if(S.dest==='Outro')setTimeout(function(){$('fDestTxt').focus()},30)});

/* 上位管理者の設定: 誤タップ防止のため明示的な「保存」ボタン(または Enter)で保存する */
function saveCaps(){
  if(!isMaster())return;
  var changed=false,bad=false;
  [['cCapG','gasoleo'],['cCapP','gasolina']].forEach(function(x){
    var el=$(x[0]),f=x[1],raw=el.value.trim(),v=raw===''?0:num(raw);
    if(!(v>=0)||v>=1e7){bad=true;el.value=S.cfg.cap[f]>0?String(S.cfg.cap[f]):'';return}
    v=round1(v);
    if(v!==S.cfg.cap[f]){mut('cfg',{k:'cap',comb:f,v:v});changed=true}
  });
  if(bad){msg(t('badNum'),true);return}
  msg(t('cfgSaved'));
  if(!changed)renderSettings();
}
onEnter($('cCapG'),saveCaps);
onEnter($('cCapP'),saveCaps);

function setRap(){
  if(!isMaster())return;
  var el=$('cRap'),rs=parseRap(el.value);
  if(!rs.length){msg(t('badNum'),true);el.value=S.cfg.rapido.join(', ');return}
  el.value=rs.join(', ');
  if(rs.join(',')!==S.cfg.rapido.join(','))mut('cfg',{k:'rapido',v:rs.join(',')});
  msg(t('cfgSaved'));
}
onEnter($('cRap'),setRap);

function addDest(){
  if(!isMaster())return;
  var el=$('cDestNew'),v=el.value.replace(/\s+/g,' ').trim().slice(0,40);
  if(!v){el.focus();return}
  if(v==='Outro'||findDest(S.cfg.dest,v)){msg(t('destExists'),true);return}
  el.value='';mut('cfg',{k:'dest+',v:v});msg(t('cfgSaved'));
}
onEnter($('cDestNew'),addDest);
onEnter($('fMasterInit'),function(){saveAccessCode('master','fMasterInit')});
onEnter($('fChiefNew'),function(){saveAccessCode('chief','fChiefNew')});
onEnter($('fMasterNew'),function(){saveAccessCode('master','fMasterNew')});

/* 初めて開いたときの言語選び */
function hideFirst(){FIRST=false;$('lfirst').hidden=true;document.body.classList.remove('lock')}
if(FIRST){$('lfirst').hidden=false;document.body.classList.add('lock');setTimeout(function(){var b=$('lfirst').querySelector('button');if(b)b.focus({preventScroll:true})},50)}
document.addEventListener('keydown',function(e){
  if(e.key!=='Escape')return;
  if($('asheet').classList.contains('on'))closeActions();
  else if($('sheet').classList.contains('on'))closeSheet();
  else if(S.page)closePage();
});
$('btnOut').onclick=function(){clearAuth();closeSheet();clearForm();render()};
$('btnReload').onclick=function(){
  var p=(navigator.serviceWorker&&navigator.serviceWorker.getRegistrations)?navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.update().catch(function(){})}))}):Promise.resolve();
  p.then(function(){return window.caches?caches.keys().then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k)}))}):0}).then(function(){location.reload()});
};
WIDE.addEventListener&&WIDE.addEventListener('change',function(){curView().classList.remove('under');if(S.tab==='chart')renderChart()});

render();
checkAdmin().then(load);
if('serviceWorker' in navigator&&location.protocol.indexOf('http')===0){navigator.serviceWorker.register('sw.js').catch(function(){})}
if(navigator.storage&&navigator.storage.persist){navigator.storage.persist().catch(function(){})}
document.addEventListener('visibilitychange',function(){if(!document.hidden)load()});
setInterval(function(){if(!document.hidden&&!flushing&&navigator.onLine!==false)load()},300000);
window.addEventListener('online',function(){S.online=true;load()});
window.addEventListener('offline',function(){S.online=false;render()});
})();
