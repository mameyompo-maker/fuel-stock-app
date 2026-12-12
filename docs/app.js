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
   comb  … 入力欄で選んでいる燃料 / filtroC … 履歴の燃料の絞り込み / q … 履歴の検索語
   cFuel・cPer … グラフの燃料と期間(w=週 / m=月)
   tab   … 下のタブ / page … 右から入った画面(詳細・言語) */
var S={base:[],movs:[],code:LS.getItem('fuel_code')||'',admin:false,tipo:'compra',filtro:'todos',filtroC:'todos',q:'',
       comb:'gasoleo',cFuel:'gasoleo',cPer:'w',tab:'stock',page:null,
       loaded:false,err:false,online:true,sendErr:'',errKind:'',sending:null,editId:null,
       nome:LS.getItem('fuel_nome')||'',cfgBase:null,cfg:null,dest:''};
var Q=loadJSON('fuel_queue',[]);
(function(){var c=loadJSON('fuel_cache',null);if(c&&c.movs){S.base=c.movs;S.cfgBase=c.cfg||null;S.loaded=true;S.cached=c.at}})();

function loadJSON(k,d){try{var v=JSON.parse(LS.getItem(k)||'null');return v==null?d:v}catch(e){return d}}
function saveQ(){LS.setItem('fuel_queue',JSON.stringify(Q))}
function saveCache(){LS.setItem('fuel_cache',JSON.stringify({movs:S.base,cfg:S.cfgBase,at:Date.now()}))}
/* サーバーの答えを受け取る(古い Apps Script は cfg を返さず cap だけ返す) */
function takeServer(r){S.base=r.movs;if(r.cfg)S.cfgBase=r.cfg;else if(r.cap&&!S.cfgBase)S.cfgBase={cap:{gasoleo:+r.cap||0}};S.cached=Date.now();saveCache()}

function t(k,v){var s=(I18N[lang]&&I18N[lang][k])||I18N.pt[k]||k;if(v)for(var x in v)s=s.split('{'+x+'}').join(v[x]);return s}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
var LOC={ja:'ja-JP',pt:'pt-MZ',en:'en-GB'};
function fmtL(n){return (Math.round(n*10)/10).toLocaleString(LOC[lang],{maximumFractionDigits:1})}
function fmtMT(n){return Math.round(n).toLocaleString(LOC[lang])+' MT'}
function fmtP(n){return (+n).toLocaleString(LOC[lang],{maximumFractionDigits:2})}
function ymd(d){return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2)}
function today(){return ymd(new Date())}
function pd(s){var p=String(s).split('-');return p.length===3?new Date(+p[0],+p[1]-1,+p[2]):null}
function fmtD(s){var d=pd(s);return d?d.toLocaleDateString(LOC[lang],{year:'numeric',month:'short',day:'numeric'}):s}
function fmtDs(s){var d=pd(s);return d?d.toLocaleDateString(LOC[lang],{month:'short',day:'numeric'}):s}
function hhmm(ts){var d=ts?new Date(ts):new Date();return ('0'+d.getHours()).slice(-2)+':'+('0'+d.getMinutes()).slice(-2)}
function uid(){return (Date.now().toString(36)+Math.random().toString(36).slice(2,8)).slice(-12)}
function combOf(m){return m&&m.comb==='gasolina'?'gasolina':'gasoleo'}
function ico(id,cls){return '<svg'+(cls?' class="'+cls+'"':'')+' aria-hidden="true"><use href="#i-'+id+'"/></svg>'}
function noDot(s){return String(s).replace(/[。.]$/,'')}

/* 数の読み取り(JatLog と同じ規則): 4,4 / 4.4 / ４，４ はすべて 4.4。同じ記号が2回以上なら桁区切り */
function num(s){
  s=String(s==null?'':s).replace(/[０-９]/g,function(c){return String.fromCharCode(c.charCodeAt(0)-0xFEE0)}).replace(/，/g,',').replace(/．/g,'.').replace(/[\s']/g,'');
  if(!s)return NaN;
  var nd=(s.match(/\./g)||[]).length,nc=(s.match(/,/g)||[]).length;
  if(nd&&nc){var dec=s.lastIndexOf('.')>s.lastIndexOf(',')?'.':',';s=s.split(dec==='.'?',':'.').join('');s=s.replace(',','.')}
  else if(nc>1||nd>1){s=s.split(nc>1?',':'.').join('')}
  else s=s.replace(',','.');
  return /^-?\d*\.?\d+$/.test(s)?parseFloat(s):NaN;
}

/* ---------- 記録の操作(端末側でも同じ規則で重ねる) ---------- */
function rec(p,old){
  old=old||{};
  return{id:old.id||p.id,tipo:p.tipo,data:p.data,litros:+p.litros,nota:p.nota||'',destino:p.destino||'',quem:p.quem||old.quem||'',
         criado:old.criado||p.criado||Date.now(),comb:combOf(p),preco:p.tipo==='compra'?(+p.preco||0):0};
}
function applyOp(movs,a,p){
  if(a==='add'){if(!movs.some(function(m){return m.id===p.id}))movs.push(rec(p))}
  else if(a==='del'){movs=movs.filter(function(m){return m.id!==p.id})}
  else if(a==='edit'){movs=movs.map(function(m){return m.id!==p.id?m:rec(p,m)})}
  else if(a==='used'){
    var r=movs.filter(function(m){return m.id===p.id&&m.tipo==='reserva'})[0];
    if(r){movs=movs.filter(function(m){return m.id!==p.id});movs.push({id:p.nid||uid(),tipo:'uso',data:p.data||today(),litros:r.litros,nota:((r.nota||'')+' '+t('usedNote')).trim(),destino:r.destino,quem:p.quem||r.quem||'',criado:Date.now(),comb:combOf(r),preco:0})}
  }
  return movs;
}
function recompute(){
  var m=S.base.slice(),c=cloneCfg(S.cfgBase);
  Q.forEach(function(it){m=applyOp(m,it.a,it.p);c=applyCfg(c,it.a,it.p)});
  S.movs=m;S.cfg=c;
}

/* ---------- 設定(使い道の選択肢・タンクの容量・量のボタン) ----------
   正本はスプレッドシートの config シート。端末ではサーバーの値に、まだ送っていない操作を重ねて使う。
   記録には使い道を「名前」のまま書くので、選択肢を消しても昔の記録は変わらない。 */
var DEF_CFG={dest:['Viatura','Gerador'],cap:{gasoleo:0,gasolina:0},rapido:[20,50,100,200]};
function dkey(s){return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,' ')}
function findDest(l,d){var k=dkey(d);return l.filter(function(x){return dkey(x)===k})[0]}
function cloneCfg(c){
  c=c||{};var cap=c.cap||{};
  return{dest:(c.dest||DEF_CFG.dest).slice(),cap:{gasoleo:+cap.gasoleo||0,gasolina:+cap.gasolina||0},rapido:(c.rapido&&c.rapido.length?c.rapido:DEF_CFG.rapido).slice()};
}
function parseRap(v){var o=[];String(v).split(/[;,\s]+/).forEach(function(x){var r=Math.round(num(x)*10)/10;if(r>0&&r<1e6&&o.indexOf(r)<0)o.push(r)});return o.slice(0,8)}
function applyCfg(c,a,p){
  if((a==='add'||a==='edit')&&p.tipo!=='compra'&&p.novo){var d=String(p.destino||'').trim();if(d&&d!=='Outro'&&!findDest(c.dest,d))c.dest.push(d.slice(0,40))}
  else if(a==='cfg'){
    var v=String(p.v==null?'':p.v).trim();
    if(p.k==='dest+'){if(v&&v!=='Outro'&&!findDest(c.dest,v))c.dest.push(v.slice(0,40))}
    else if(p.k==='dest-'){var k=dkey(v);c.dest=c.dest.filter(function(x){return dkey(x)!==k})}
    else if(p.k==='cap'){var n=Math.round(+v*10)/10;if(COMBS.indexOf(p.comb)>=0&&n>=0)c.cap[p.comb]=n}
    else if(p.k==='rapido'){var rs=v.split(',').map(Number).filter(function(x){return x>0});if(rs.length)c.rapido=rs}
  }
  return c;
}
function pendingIds(){var o={};Q.forEach(function(it){if(it.p&&it.p.id)o[it.p.id]=1});return o}

/* ---------- 通信 ---------- */
function api(action,p){
  p=p||{};
  if(DEMO){
    return new Promise(function(res){
      var d=loadJSON('fuel_demo',{movs:[]}),ok=(p.token==='demo');
      d.cfg=cloneCfg(d.cfg||{dest:DEF_CFG.dest,cap:{gasoleo:1000,gasolina:0}});
      if(action==='list') return res({ok:true,movs:d.movs,cfg:d.cfg});
      if(action==='check') return res({ok:ok});
      if(!ok) return res({ok:false,error:'auth'});
      d.movs=applyOp(d.movs,action,p);d.cfg=applyCfg(d.cfg,action,p);
      LS.setItem('fuel_demo',JSON.stringify(d));res({ok:true,movs:d.movs,cfg:d.cfg});
    });
  }
  var q=['action='+encodeURIComponent(action)];
  for(var k in p)q.push(encodeURIComponent(k)+'='+encodeURIComponent(p[k]));
  return fetch(CFG.ENDPOINT+(CFG.ENDPOINT.indexOf('?')<0?'?':'&')+q.join('&'),{redirect:'follow'}).then(function(r){return r.json()});
}

/* ---------- 計算(燃料ごと) ---------- */
function calc(f){
  var stock=0,resv=0,use14=0,n=0,lim=new Date();lim.setDate(lim.getDate()-14);var limS=ymd(lim);
  var ms=S.movs.filter(function(m){return combOf(m)===f});
  ms.forEach(function(m){
    n++;
    if(m.tipo==='compra')stock+=+m.litros;
    else if(m.tipo==='uso'){stock-=+m.litros;if(m.data>=limS)use14+=+m.litros}
    else if(m.tipo==='reserva')resv+=+m.litros;
  });
  var plans=ms.filter(function(m){return m.tipo==='reserva'}).sort(byDate);
  var bal=stock,minBal=0,firstShort=null;
  plans.forEach(function(p){bal-=+p.litros;p.bal=bal;if(bal<minBal){minBal=bal}if(bal<0&&!firstShort)firstShort=p});
  return{n:n,stock:stock,resv:resv,avail:stock-resv,avg:use14/14,plans:plans,short:firstShort?{date:firstShort.data,l:-minBal}:null};
}
function byDate(a,b){return a.data<b.data?-1:a.data>b.data?1:(a.criado||0)-(b.criado||0)}

/* 週(月曜はじまり)・月の区切り */
function perKey(s,per){if(per==='m')return String(s).slice(0,7);var d=pd(s);if(!d)return '';d.setDate(d.getDate()-(d.getDay()+6)%7);return ymd(d)}
function periods(per){
  var out=[],d=new Date();d.setHours(0,0,0,0);
  if(per==='m'){d.setDate(1);for(var i=0;i<12;i++){out.unshift(ymd(d).slice(0,7));d.setMonth(d.getMonth()-1)}}
  else{d.setDate(d.getDate()-(d.getDay()+6)%7);for(var j=0;j<12;j++){out.unshift(ymd(d));d.setDate(d.getDate()-7)}}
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
function chartData(f,per){
  var keys=periods(per),idx={},rows=keys.map(function(k,i){idx[k]=i;return{k:k,buy:0,use:0,spent:0}});
  var all=S.movs.filter(function(m){return combOf(m)===f&&m.tipo!=='reserva'});
  var pl=0,pmt=0,first=null;
  all.forEach(function(m){
    var k=perKey(m.data,per);if(!first||k<first)first=k;
    if(m.tipo==='compra'&&m.preco>0){pl+=+m.litros;pmt+=m.litros*m.preco}
    var i=idx[k];if(i==null)return;
    if(m.tipo==='compra'){rows[i].buy+=+m.litros;if(m.preco>0)rows[i].spent+=m.litros*m.preco}
    else rows[i].use+=+m.litros;
  });
  /* 平均は「終わった期間」で出す。最初の記録より前の空の期間は数えない */
  var cur=rows.length-1,start=0;
  if(first){var fi=idx[first];if(fi!=null)start=fi;else if(first>keys[cur])start=cur}
  var n=Math.max(0,cur-start),from=n?start:cur,to=n?cur-1:cur,su=0,sb=0;
  for(var i=from;i<=to;i++){su+=rows[i].use;sb+=rows[i].buy}
  var cnt=to-from+1,useSum=0,spent=0;
  rows.forEach(function(r){useSum+=r.use;spent+=r.spent});
  return{rows:rows,has:all.length>0,n:n,avgUse:su/cnt,avgBuy:sb/cnt,spent:spent,avgPrice:pl?pmt/pl:0,useSum:useSum};
}

/* ---------- 描画 ---------- */
var TABS={stock:'tabStock',chart:'tabChart',hist:'tabHist',set:'tabSet'};
var LANGS=[['pt','Português'],['en','English'],['ja','日本語']];
function setSeg(id,attr,val){
  var c=$(id),bs=c.querySelectorAll('button'),i=0;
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
  $('btnAdd').setAttribute('aria-label',t('addRec'));$('btnAdd').title=t('addRec');
  $('btnAdd').hidden=!S.admin;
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
  if(S.sendErr)row('warn','red',S.sendErr,S.errKind==='server'?'<button type="button" class="btn sm danger tinted" id="btnDrop">'+esc(t('dropFirst'))+'</button>':'');
  $('status').innerHTML=rows.length?'<div class="group">'+rows.join('')+'</div>':'';
}

/* 燃料ごとの在庫と見通し */
function renderStock(C){
  var h='',bad=[],anyPlan=false;
  COMBS.forEach(function(f){
    var c=C[f];
    h+='<div class="fcard"><div class="fhead"><span class="ic f-'+f+'">'+ico('drop')+'</span><b>'+esc(t(f))+'</b></div>'
      +'<div class="fbig">'+esc(t('stock'))+'<b class="num'+(c.stock<0?' bad':'')+'">'+esc(fmtL(c.stock))+'<small>L</small></b></div>'
      +'<div class="fsub"><div>'+esc(t('reserved'))+'<b class="num">'+esc(fmtL(c.resv))+' L</b></div>'
      +'<div>'+esc(t('available'))+'<b class="num'+(c.avail<0?' bad':'')+'">'+esc(fmtL(c.avail))+' L</b></div></div>'
      +capBar(f,c.stock)
      +(c.n?'<p class="fcov">'+esc(c.avg>0?t('coverDays',{d:Math.max(0,Math.floor(c.stock/c.avg)),a:fmtL(c.avg)}):t('coverNone'))+'</p>':'')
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

/* タンクの容量に対する今の在庫(容量が未設定なら出さない)。例: 620 ÷ 1000 × 100 = 62% */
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
      +(pend[p.id]?'<span class="pill pend">'+esc(t('notSent'))+'</span>':'');
    h+='<button type="button" class="row'+(S.editId===p.id?' sel':'')+'" data-open="'+esc(p.id)+'">'
      +'<div class="dblock"><b class="num">'+(d?d.getDate():'')+'</b><span>'+esc(d?d.toLocaleDateString(LOC[lang],{month:'short'}):'')+'</span></div>'
      +'<div class="lmain"><div class="lt1"><b class="num">'+esc(fmtL(p.litros))+' L</b>'+pills+'</div>'
      +'<div class="lt2">'+esc([wday(p.data),destName(p.destino),p.nota,p.quem].filter(Boolean).join(' · '))+'</div></div>'
      +'<div class="lright"><span>'+esc(neg?t('short'):t('remain'))+'</span><b class="num'+(neg?' bad':'')+'">'+esc(fmtL(Math.abs(p.bal)))+' L</b></div>'
      +ico('chev','chev')+'</button>';
  });
  $('lResv').innerHTML=h||emptyBox('cal',noDot(t('noPlans')),t('noPlansSub'),S.admin?'<button type="button" class="btn sm tinted" id="btnAddEmpty">'+esc(t('addRec'))+'</button>':'');
}

/* 入力シート */
function renderForm(C){
  var sh=$('sheet');
  sh.classList.remove('t-compra','t-uso','t-reserva');sh.classList.add('t-'+S.tipo);
  setSeg('seg','data-tipo',S.tipo);
  setSeg('segC','data-comb',S.comb);
  if(!$('fData').value)$('fData').value=today();
  $('formTitle').textContent=S.editId?t('editTitle'):t('sheetNew');
  $('btnSave').textContent=S.editId?t('update'):t('save');
  $('btnSaveTop').textContent=t('saveShort');
  renderDest();
  $('quick').innerHTML=S.cfg.rapido.map(function(r){return '<button type="button" data-q="'+r+'">+'+esc(fmtL(r))+'</button>'}).join('');
  dateWarn();
  preview(C);
}

/* 使い道の選び方: 一覧 + 「その他(書く)」。その他を選ぶと自由に書ける欄が出る */
function renderDest(){
  var sel=$('fDest'),list=S.cfg.dest.slice();
  if(S.dest&&S.dest!=='Outro'&&!findDest(list,S.dest))list.push(S.dest); /* 一覧から消した使い道の記録を直すとき */
  if(!S.dest||(S.dest!=='Outro'&&!findDest(list,S.dest)))S.dest=list[0]||'Outro';
  var cur=S.dest==='Outro'?'Outro':findDest(list,S.dest);
  sel.innerHTML=list.map(function(d){return '<option value="'+esc(d)+'">'+esc(destName(d))+'</option>'}).join('')+'<option value="Outro">'+esc(t('destOtherW'))+'</option>';
  sel.value=cur;
  $('wDestTxt').hidden=S.dest!=='Outro';
}

function renderSettings(){
  $('adminOff').hidden=S.admin;$('adminOn').hidden=!S.admin;
  if(document.activeElement!==$('fNome'))$('fNome').value=S.nome;
  if(document.activeElement!==$('fNomeIn')&&!$('fNomeIn').value)$('fNomeIn').value=S.nome;
  $('fNome').classList.toggle('need',S.admin&&!S.nome);
  var vis=$('fCode').type==='text',eb=$('btnEye');
  eb.setAttribute('aria-pressed',vis?'true':'false');eb.title=t(vis?'hideCode':'showCode');eb.setAttribute('aria-label',eb.title);
  eb.querySelector('use').setAttribute('href',vis?'#i-eyex':'#i-eye');
  $('demoNote').hidden=!DEMO;$('demoNote').textContent=t('bannerDemo');
  if(!S.admin)return;
  var c=S.cfg;
  [['cCapG','gasoleo'],['cCapP','gasolina']].forEach(function(x){var el=$(x[0]);if(document.activeElement!==el)el.value=c.cap[x[1]]>0?String(c.cap[x[1]]):''});
  if(document.activeElement!==$('cRap'))$('cRap').value=c.rapido.join(', ');
  $('cDest').innerHTML=c.dest.length?c.dest.map(function(d){
    return '<div class="row drow"><button type="button" class="delc" data-ddel="'+esc(d)+'" aria-label="'+esc(t('destDel')+': '+destName(d))+'">'+ico('delc')+'</button><span class="rt">'+esc(destName(d))+'</span></div>';
  }).join(''):'<div class="row"><span class="rt mut">'+esc(t('destNone'))+'</span></div>';
}

/* 履歴: 月ごとのまとまりで新しい順 */
function renderHist(){
  setSeg('filtro','data-f',S.filtro);
  setSeg('filtroC','data-fc',S.filtroC);
  var q=S.q.trim().toLowerCase(),pend=pendingIds();
  var base=S.movs.filter(function(m){return m.tipo!=='reserva'});
  var list=base.filter(function(m){
    if(S.filtro!=='todos'&&m.tipo!==S.filtro)return false;
    if(S.filtroC!=='todos'&&combOf(m)!==S.filtroC)return false;
    if(q&&[destName(m.destino),m.nota,m.quem,m.data,fmtD(m.data),t(combOf(m))].join(' ').toLowerCase().indexOf(q)<0)return false;
    return true;
  }).sort(function(a,b){return -byDate(a,b)}).slice(0,200);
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
    var buy=m.tipo==='compra',f=combOf(m);
    var det=[fmtDs(m.data),buy?'':destName(m.destino),m.nota,m.quem].filter(Boolean).join(' · ');
    var amt=buy?(m.preco>0?esc(fmtMT(m.litros*m.preco)):esc(t('noPrice'))):'';
    h+='<button type="button" class="row'+(S.editId===m.id?' sel':'')+'" data-open="'+esc(m.id)+'">'
      +'<span class="ic f-'+f+'">'+ico(buy?'plus':'minus')+'</span>'
      +'<div class="lmain"><div class="lt1">'+esc(t(buy?'segBuy':'segUse'))+' · '+esc(t(f==='gasoleo'?'gasoleoS':f))+(pend[m.id]?' <span class="pill pend">'+esc(t('notSent'))+'</span>':'')+'</div>'
      +'<div class="lt2">'+esc(det)+'</div></div>'
      +'<div class="lright"><b class="num'+(buy?' plus':'')+'">'+(buy?'+':'−')+esc(fmtL(m.litros))+' L</b>'+(amt?'<span class="num">'+amt+'</span>':'')+'</div>'
      +ico('chev','chev')+'</button>';
  });
  $('lHist').innerHTML=h+'</div>';
}
function wday(s){var d=pd(s);return d?d.toLocaleDateString(LOC[lang],{weekday:'short'}):''}
function destName(d){return d==='Viatura'?t('destCar'):d==='Gerador'?t('destGen'):d==='Outro'?t('destOther'):(d||'')}

/* ---------- グラフ: 期間ごとの購入量と使用量(棒)、使用の平均(破線) ---------- */
var CH=null;
function niceStep(v){var p=Math.pow(10,Math.floor(Math.log(v)/Math.LN10)),r=v/p;return (r<=1?1:r<=2?2:r<=5?5:10)*p}
function barPath(x,y,w,h){var r=Math.min(4,h,w/2);return 'M'+x+','+(y+h)+'V'+(y+r)+'Q'+x+','+y+' '+(x+r)+','+y+'H'+(x+w-r)+'Q'+(x+w)+','+y+' '+(x+w)+','+(y+r)+'V'+(y+h)+'Z'}
function renderChart(){
  setSeg('cFuel','data-cf',S.cFuel);
  setSeg('cPer','data-cp',S.cPer);
  var per=S.cPer,d=chartData(S.cFuel,per),W1=per==='w';
  CH={d:d,per:per};
  var pr2=Math.round(d.avgPrice*100)/100;
  var note=d.n?t(W1?'avgNoteW':'avgNoteM',{n:d.n}):t('avgNoteCur');
  var tiles=[
    [t(W1?'avgUseW':'avgUseM'),fmtL(d.avgUse)+' L',note,'use'],
    [t(W1?'avgBuyW':'avgBuyM'),fmtL(d.avgBuy)+' L',note,'buy'],
    [t('spent'),fmtMT(d.spent),'',''],
    [t('avgPrice'),d.avgPrice?fmtP(pr2)+' MT/L':'—','',''],
    [t('useCost'),d.avgPrice?fmtMT(d.useSum*d.avgPrice):'—',d.avgPrice?fmtL(d.useSum)+' L × '+fmtP(pr2)+' MT/L':t('useCostNote'),'','wide']
  ];
  $('cStats').innerHTML=d.has?tiles.map(function(x){return '<div class="stat'+(x[3]?' s-'+x[3]:'')+(x[4]?' '+x[4]:'')+'"><span>'+(x[3]?'<i></i>':'')+esc(x[0])+'</span><b class="num">'+esc(x[1])+'</b>'+(x[2]?'<small>'+esc(x[2])+'</small>':'')+'</div>'}).join(''):'';
  $('cStats').hidden=!d.has;$('tview').hidden=!d.has;
  $('cLegend').innerHTML=d.has?'<span><i class="k buy"></i>'+esc(t('segBuy'))+'</span><span><i class="k use"></i>'+esc(t('segUse'))+'</span><span><i class="k avg"></i>'+esc(t('avgLine'))+'</span>':'';
  $('cLegend').hidden=!d.has;
  var bx=$('cBox'),tip=$('cTip');tip.hidden=true;
  var old=bx.querySelector('svg.chart,.empty');if(old)old.remove();
  if(!d.has){bx.insertAdjacentHTML('afterbegin',emptyBox('chart',noDot(t('noData')),t('noDataSub')));$('cTable').innerHTML='';return}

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
    if((n-1-i)%every===0)s+='<text class="ax'+(i===n-1?' cur':'')+'" x="'+cx+'" y="'+(H-7)+'" text-anchor="middle">'+esc(perLabel(r.k,per,i))+'</text>';
  });
  s+='<line class="base" x1="'+pl+'" x2="'+(W-pr)+'" y1="'+(pt+ih)+'" y2="'+(pt+ih)+'"/>';
  if(d.avgUse>0)s+='<line class="avg" x1="'+pl+'" x2="'+(W-pr)+'" y1="'+y(d.avgUse)+'" y2="'+y(d.avgUse)+'" pointer-events="none"/>';
  var svg='<svg class="chart" width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" role="group" aria-label="'+esc(t('chart')+' · '+t(S.cFuel))+'">'+s+'</svg>';
  bx.insertAdjacentHTML('afterbegin',svg);
  CH.geo={pl:pl,gw:gw,y:y};

  /* 表で見る */
  var th='<table class="mtab"><thead><tr><th>'+esc(t('period'))+'</th><th>'+esc(t('segBuy'))+' (L)</th><th>'+esc(t('segUse'))+' (L)</th><th>MT</th></tr></thead><tbody>';
  d.rows.slice().reverse().forEach(function(r){th+='<tr><td>'+esc(perLong(r.k,per))+'</td><td class="num">'+esc(fmtL(r.buy))+'</td><td class="num">'+esc(fmtL(r.use))+'</td><td class="num">'+esc(r.spent?Math.round(r.spent).toLocaleString(LOC[lang]):'0')+'</td></tr>'});
  $('cTable').innerHTML=th+'</tbody></table>';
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
  tip.style.top=(g.y(Math.max(r.buy,r.use))-th-10)+'px'; /* 棒の上に出す(箱より上にはみ出してもよい) */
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

/* ---------- 右から入る画面: 記録の詳細 / 言語 ---------- */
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
  var m=S.movs.filter(function(x){return x.id===pg.id})[0];
  if(!m){closePage();return}
  var f=combOf(m),buy=m.tipo==='compra',plan=m.tipo==='reserva',pend=pendingIds()[m.id];
  var kind=buy?t('segBuy'):plan?t('plan'):t('segUse');
  $('pgTitle').textContent=t('details');
  h='<div class="dhero"><div class="ic f-'+f+'">'+ico(buy?'plus':plan?'cal':'minus')+'</div>'
    +'<b class="num">'+(buy?'+':plan?'':'−')+esc(fmtL(m.litros))+' L</b><span>'+esc(kind+' · '+t(f))+'</span></div>';
  var rows=[[t('date'),fmtD(m.data)+' ('+wday(m.data)+')'],[t('kind'),kind],[t('fuel'),t(f)],[t('liters'),fmtL(m.litros)+' L']];
  if(buy){rows.push([t('priceShort'),m.preco>0?fmtP(m.preco)+' MT/L':t('noPrice')]);if(m.preco>0)rows.push([t('amount'),fmtL(m.litros)+' L × '+fmtP(m.preco)+' MT/L = '+fmtMT(m.litros*m.preco)])}
  else rows.push([t('dest'),destName(m.destino)||'—']);
  if(plan){var p=calc(f).plans.filter(function(x){return x.id===m.id})[0];if(p)rows.push([t('afterPlan'),(p.bal<0?t('short')+' ':'')+fmtL(Math.abs(p.bal))+' L',p.bal<0])}
  rows.push([t('note'),m.nota||'—'],[t('recBy'),m.quem||'—']);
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
  void p.offsetWidth;p.classList.add('on');if(!WIDE.matches)v.classList.add('under'); /* 再計算を挟んでから付けると、裏に回ったタブでも確実に動く */
  if(KBD)setTimeout(function(){$('btnBack').focus({preventScroll:true})},400); /* キーボード操作のときだけ戻るボタンへ移す */
}
function closePage(instant){
  var p=$('page'),v=curView();
  if(!p.classList.contains('on')){S.page=null;return}
  if(instant){p.style.transition='none';v.style.transition='none'}
  p.classList.remove('on');v.classList.remove('under');p.setAttribute('aria-hidden','true');
  var done=function(){S.page=null;p.style.transition='';v.style.transition='';v.classList.remove('back')};
  if(instant)done();else setTimeout(function(){if(!p.classList.contains('on'))done()},400);
}
/* 画面の左端から右へなぞると戻る */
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
  if(S.editId){clearForm();render()}
}
/* 掴み手や見出しを下へなぞると閉じる */
(function(){
  var sh=$('sheet'),y0=null,dy=0;
  function down(e){if(WIDE.matches||e.target.closest('button'))return;y0=e.clientY;dy=0;e.currentTarget.setPointerCapture(e.pointerId)}
  function move(e){if(y0==null)return;dy=Math.max(0,e.clientY-y0);sh.classList.add('drag');sh.style.transform='translateY('+dy+'px)'}
  function up(){if(y0==null)return;y0=null;sh.classList.remove('drag');sh.style.transform='';if(dy>110)closeSheet()}
  [$('grab'),$('shead')].forEach(function(el){el.addEventListener('pointerdown',down);el.addEventListener('pointermove',move);el.addEventListener('pointerup',up);el.addEventListener('pointercancel',up)});
})();

/* アクションシート(削除の確認など) */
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

/* 入力中に結果を先に見せる(選んでいる燃料の在庫で) */
function preview(C){
  var el=$('pv'),l=num($('fLitros').value);
  if(!(l>0)||S.editId){el.hidden=true;return}
  var c=C?C[S.comb]:calc(S.comb),nm=esc(t(S.comb))+' · ';
  if(S.tipo==='compra'){
    var pr=num($('fPreco').value);
    el.innerHTML=nm+esc(t('stock'))+' '+esc(fmtL(c.stock))+' → <b>'+esc(fmtL(c.stock+l))+' L</b>'
      +(pr>0?'<br>'+esc(t('total'))+': '+esc(fmtL(l))+' L × '+esc(fmtP(pr))+' MT/L = <b>'+esc(fmtMT(l*pr))+'</b>':'');
  }
  else if(S.tipo==='uso')el.innerHTML=nm+esc(t('stock'))+' '+esc(fmtL(c.stock))+' → <b class="'+(c.stock-l<0?'bad':'')+'">'+esc(fmtL(c.stock-l))+' L</b>';
  else el.innerHTML=nm+esc(t('available'))+' '+esc(fmtL(c.avail))+' → <b class="'+(c.avail-l<0?'bad':'')+'">'+esc(fmtL(c.avail-l))+' L</b>';
  el.hidden=false;
}

/* 購入・使用の日付が今日より先なら、打ち間違いかもしれないので知らせる(止めはしない) */
function dateWarn(){var d=$('fData').value;$('dWarn').hidden=!(S.tipo!=='reserva'&&d&&d>today())}

/* 記録を CSV で保存(Excel で文字化けしないよう BOM を付ける。数式として読まれないよう先頭の = + - @ を無害にする) */
function csvCell(v,txt){v=String(v==null?'':v);if(txt&&/^[=+\-@]/.test(v))v="'"+v;return /[",\n\r;]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v}
function exportCsv(){
  var rows=[[t('date'),t('kind'),t('fuel'),t('liters'),t('price'),t('amount')+' (MT)',t('dest'),t('note'),t('nameShort')]];
  var tn={compra:t('fBuy'),uso:t('fUse'),reserva:t('plan')};
  S.movs.slice().sort(byDate).forEach(function(m){
    var pr=m.tipo==='compra'&&m.preco>0?m.preco:'';
    rows.push([m.data,tn[m.tipo]||m.tipo,t(combOf(m)),m.litros,pr,pr?Math.round(m.litros*pr*100)/100:'',destName(m.destino),m.nota,m.quem]);
  });
  var body=rows.map(function(r){return r.map(function(v,i){return csvCell(v,i<3||i>5)}).join(',')}).join('\r\n');
  var a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['﻿'+body],{type:'text/csv;charset=utf-8'}));
  a.download='combustivel_'+today()+'.csv';document.body.appendChild(a);a.click();
  setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},1000);
}

/* ---------- 動作 ---------- */
function load(){
  return api('list').then(function(r){
    if(r&&r.ok&&r.movs){takeServer(r);S.loaded=true;S.err=false;S.online=true}
    else S.err=true;
  }).catch(function(){S.online=false;if(!S.loaded)S.err=false}).then(function(){render();return flush()});
}
function checkAdmin(){
  if(!S.code){S.admin=false;return Promise.resolve()}
  return api('check',{token:S.code}).then(function(r){
    S.admin=!!(r&&r.ok);
    if(!S.admin){LS.removeItem('fuel_code');S.code='';if(Q.length){S.sendErr=t('errAuth',{time:hhmm()});S.errKind='auth'}}
  }).catch(function(){S.admin=!!S.code});
}

/* 書き込みは必ず一度キューに入れてから送る。圏外ならキューに残り、電波が戻ると送られる */
function mut(a,p){
  if(S.nome&&a!=='del'&&a!=='cfg')p.quem=S.nome;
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
        S.sending=null;flushing=null;
        if(r&&r.error==='auth'){S.sendErr=t('errAuth',{time:hhmm()});S.errKind='auth';S.admin=false;LS.removeItem('fuel_code');S.code=''}
        else{S.sendErr=t('errServer',{time:hhmm(),e:(r&&r.error)||'?'});S.errKind='server'}
        render();resolve();
      }).catch(function(){S.sending=null;flushing=null;S.online=false;S.sendErr='';S.errKind='';render();resolve()});
    }
    step();
  });
  return flushing;
}

function clearForm(){S.editId=null;$('fLitros').value='';$('fPreco').value='';$('fPreco').classList.remove('need');$('fNota').value='';$('fDestTxt').value='';$('fData').value=today()}
function startEdit(id){
  var m=S.movs.filter(function(x){return x.id===id})[0];if(!m)return;
  S.editId=id;S.tipo=m.tipo;S.comb=combOf(m);$('fData').value=m.data;$('fLitros').value=String(m.litros);$('fNota').value=m.nota||'';
  $('fPreco').value=m.preco>0?String(m.preco):'';$('fPreco').classList.remove('need');
  S.dest=m.destino||'';$('fDestTxt').value='';
  openSheet();
}
function newRecord(){if(S.editId)clearForm();openSheet()}

document.addEventListener('click',function(e){
  var b=e.target.closest('button');if(!b)return;
  if(b.hasAttribute('data-tab')){showTab(b.getAttribute('data-tab'));return}
  if(b.hasAttribute('data-open')){openPage({k:'rec',id:b.getAttribute('data-open'),from:S.tab});return}
  if(b.hasAttribute('data-lang')){lang=b.getAttribute('data-lang');LS.setItem('fuel_lang',lang);if(b.hasAttribute('data-first'))hideFirst();render();return}
  if(b.hasAttribute('data-ddel')){
    var dd=b.getAttribute('data-ddel');
    showActions(t('destDelAsk',{d:destName(dd)}),[{label:t('destDel'),red:true,fn:function(){mut('cfg',{k:'dest-',v:dd});msg(t('cfgSaved'))}}]);return;
  }
  if(b.id==='btnDestAdd'){addDest();return}
  if(b.hasAttribute('data-ai')){var it=ACT[+b.getAttribute('data-ai')];closeActions();if(it&&it.fn)it.fn();return}
  if(b.id==='btnSend'){S.sendErr='';flush();return}
  if(b.id==='btnDrop'){Q.shift();saveQ();S.sendErr='';S.errKind='';render();flush();return}
  if(b.id==='btnGoSet'){showTab('set');setTimeout(function(){$('fNomeIn').focus()},50);return}
  if(b.id==='btnAddEmpty'){newRecord();return}
  if(b.hasAttribute('data-tipo')){S.tipo=b.getAttribute('data-tipo');render();return}
  if(b.hasAttribute('data-comb')){S.comb=b.getAttribute('data-comb');render();return}
  if(b.hasAttribute('data-fc')){S.filtroC=b.getAttribute('data-fc');renderHist();return}
  if(b.hasAttribute('data-f')){S.filtro=b.getAttribute('data-f');renderHist();return}
  if(b.hasAttribute('data-cf')){S.cFuel=b.getAttribute('data-cf');renderChart();return}
  if(b.hasAttribute('data-cp')){S.cPer=b.getAttribute('data-cp');renderChart();return}
  if(b.hasAttribute('data-q')){var cur=num($('fLitros').value)||0;$('fLitros').value=String(cur+(+b.getAttribute('data-q')));preview();return}
  var act=b.getAttribute('data-act');
  if(act){
    var id=b.getAttribute('data-id');
    if(act==='del'){
      showActions(t('delAsk'),[{label:t('delRec'),red:true,fn:function(){if(S.editId===id)clearForm();closePage();mut('del',{id:id})}}]);
    }else if(act==='used'){closePage();mut('used',{id:id,nid:uid(),data:today()});msg(S.online||DEMO?t('saved'):t('savedOffline'))}
    else if(act==='edit'){startEdit(id)}
  }
});
$('btnAdd').onclick=newRecord;
$('btnBack').onclick=function(){closePage()};
$('scrim').onclick=function(){if($('asheet').classList.contains('on'))closeActions();else closeSheet()};
$('aCancel').onclick=closeActions;
$('btnCancel').onclick=function(){closeSheet()};
$('fLitros').addEventListener('input',function(){preview()});
$('fPreco').addEventListener('input',function(){this.classList.remove('need');preview()});
var saving=false;
function save(){
  if(saving)return; /* 二度押しで同じ記録が2件にならないように */
  if(!S.nome){closeSheet();showTab('set');msg(t('needName'),true);setTimeout(function(){$('fNome').focus()},60);return} /* 誰の記録か分かるように、名前がないと保存しない */
  var l=num($('fLitros').value);
  if(!(l>0)){msg(t('needLiters'),true);$('fLitros').focus();return}
  var p={tipo:S.tipo,comb:S.comb,data:$('fData').value||today(),litros:Math.round(l*10)/10,nota:$('fNota').value.trim().slice(0,120),destino:''};
  if(S.tipo!=='compra'){
    if(S.dest==='Outro'){
      var dt=$('fDestTxt').value.replace(/\s+/g,' ').trim().slice(0,40);
      p.destino=dt?(findDest(S.cfg.dest,dt)||dt):'Outro';
      if(dt)p.novo=1; /* 「その他」で書いたものだけ一覧に足す(消した選択肢が、昔の記録を直しただけで戻らないように) */ /* もう一覧にある名前なら、その書き方にそろえる。空なら「その他」のまま */
    }else p.destino=S.dest;
  }
  if(S.tipo==='compra'){ /* 購入は単価(MT/L)が必須 */
    var pr=num($('fPreco').value);
    if(!(pr>0)){msg(t('needPrice'),true);$('fPreco').classList.add('need');$('fPreco').focus();return}
    p.preco=Math.round(pr*100)/100;
  }
  if(p.destino&&p.destino!=='Outro')S.dest=p.destino; /* 次の記録は今書いた使い道から始める */
  if(S.editId){p.id=S.editId;mut('edit',p)}else{p.id=uid();p.criado=Date.now();mut('add',p)}
  saving=true;$('btnSave').disabled=true;$('btnSaveTop').disabled=true;
  setTimeout(function(){saving=false;$('btnSave').disabled=false;$('btnSaveTop').disabled=false},900);
  clearForm();closeSheet();render();msg(S.online||DEMO?t('saved'):t('savedOffline'));
}
$('btnSave').onclick=save;$('btnSaveTop').onclick=save;
$('fNome').addEventListener('change',function(){var v=$('fNome').value.trim().slice(0,30);if(!v){msg(t('needName'),true);$('fNome').value=S.nome;return}S.nome=v;LS.setItem('fuel_nome',v);render()});
var checking=false;
function codeDone(){checking=false;var b=$('btnCode');b.disabled=false;b.textContent=t('activate');$('fCode').type='password'}
$('btnCode').onclick=function(){
  /* 管理者モードに入るには名前が必要(誰が記録したか残すため) */
  var nm=$('fNomeIn').value.trim().slice(0,30);
  if(!nm){msg(t('needName'),true);$('fNomeIn').classList.add('need');$('fNomeIn').focus();return}
  var code=$('fCode').value.trim();if(!code){$('fCode').focus();return}if(checking)return;
  S.nome=nm;LS.setItem('fuel_nome',nm);
  checking=true;$('btnCode').disabled=true;$('btnCode').textContent=t('checking');
  api('check',{token:code}).then(function(r){codeDone();
    if(r&&r.ok){S.code=code;LS.setItem('fuel_code',code);S.admin=true;S.sendErr='';$('fCode').value='';render();msg(t('adminOn'));flush()}
    else msg(t('badCode'),true);
  }).catch(function(){
    codeDone();
    /* 圏外では確かめられないので仮に通す。送信のときにサーバーが判定する(JatLog と同じ) */
    S.code=code;LS.setItem('fuel_code',code);S.admin=true;$('fCode').value='';render();msg(t('codeOffline'),true);
  });
};
$('btnEye').onclick=function(){var f=$('fCode');f.type=f.type==='password'?'text':'password';renderSettings();f.focus()};
$('btnCsv').onclick=exportCsv;$('btnCsvTop').onclick=exportCsv;
$('btnLang').onclick=function(){openPage({k:'lang',from:'set'})};
$('fSearch').addEventListener('input',function(){S.q=this.value;$('btnClr').hidden=!S.q;renderHist()});
$('btnClr').onclick=function(){$('fSearch').value='';S.q='';this.hidden=true;renderHist();$('fSearch').focus()};
$('fData').addEventListener('input',dateWarn);$('fData').addEventListener('change',dateWarn);
/* Enter で実行(日本語入力の変換確定の Enter は除く) */
function onEnter(el,fn){el.addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){e.preventDefault();fn()}})}
onEnter($('fCode'),function(){$('btnCode').click()});
onEnter($('fNomeIn'),function(){$('fCode').focus()});
$('fNomeIn').addEventListener('input',function(){this.classList.remove('need')});
onEnter($('fLitros'),save);
onEnter($('fPreco'),save);
onEnter($('fNota'),save);
onEnter($('fDestTxt'),save);
$('fDest').addEventListener('change',function(){S.dest=this.value;$('wDestTxt').hidden=S.dest!=='Outro';if(S.dest==='Outro')setTimeout(function(){$('fDestTxt').focus()},30)});

/* 管理者の設定: 変えたらすぐ保存(キューに入れて送る。圏外でもあとで届く) */
function setCap(el){
  var f=el.getAttribute('data-cap'),raw=el.value.trim(),v=raw===''?0:num(raw);
  if(!(v>=0)||v>=1e7){msg(t('badNum'),true);el.value=S.cfg.cap[f]>0?String(S.cfg.cap[f]):'';return}
  v=Math.round(v*10)/10;if(v===S.cfg.cap[f])return;
  mut('cfg',{k:'cap',comb:f,v:v});msg(t('cfgSaved'));
}
['cCapG','cCapP'].forEach(function(id){var el=$(id);el.addEventListener('change',function(){setCap(el)});onEnter(el,function(){el.blur()})});
function setRap(){
  var el=$('cRap'),rs=parseRap(el.value);
  if(!rs.length){msg(t('badNum'),true);el.value=S.cfg.rapido.join(', ');return}
  if(rs.join(',')===S.cfg.rapido.join(',')){el.value=rs.join(', ');return}
  mut('cfg',{k:'rapido',v:rs.join(',')});msg(t('cfgSaved'));
}
$('cRap').addEventListener('change',setRap);onEnter($('cRap'),function(){$('cRap').blur()});
function addDest(){
  var el=$('cDestNew'),v=el.value.replace(/\s+/g,' ').trim().slice(0,40);
  if(!v){el.focus();return}
  if(v==='Outro'||findDest(S.cfg.dest,v)){msg(t('destExists'),true);return}
  el.value='';mut('cfg',{k:'dest+',v:v});msg(t('cfgSaved'));
}
onEnter($('cDestNew'),addDest);

/* 初めて開いたときの言語選び */
function hideFirst(){FIRST=false;$('lfirst').hidden=true;document.body.classList.remove('lock')}
if(FIRST){$('lfirst').hidden=false;document.body.classList.add('lock');setTimeout(function(){var b=$('lfirst').querySelector('button');if(b)b.focus({preventScroll:true})},50)}
document.addEventListener('keydown',function(e){
  if(e.key!=='Escape')return;
  if($('asheet').classList.contains('on'))closeActions();
  else if($('sheet').classList.contains('on'))closeSheet();
  else if(S.page)closePage();
});
$('btnOut').onclick=function(){LS.removeItem('fuel_code');S.code='';S.admin=false;closeSheet();clearForm();render()};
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
/* パソコンで開きっぱなしにしても、ほかの人の記録が5分ごとに反映されるように */
setInterval(function(){if(!document.hidden&&!flushing&&navigator.onLine!==false)load()},300000);
window.addEventListener('online',function(){S.online=true;load()});
window.addEventListener('offline',function(){S.online=false;render()});
})();
