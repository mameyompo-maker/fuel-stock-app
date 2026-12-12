(function(){
'use strict';
var CFG=window.FUEL_CONFIG, I18N=window.I18N;
var $=function(id){return document.getElementById(id)};
var LS=window.localStorage;
var nl=(navigator.language||'').slice(0,2);
var lang=LS.getItem('fuel_lang')||(nl==='ja'?'ja':nl==='en'?'en':'pt');
if(!I18N[lang]) lang='pt';
var DEMO=!CFG.ENDPOINT;
var COMBS=['gasoleo','gasolina'];

/* 状態
   base  … サーバー(デモなら端末)から最後に受け取った記録
   Q     … まだ送っていない操作。端末に保存され、アプリを閉じても消えない
   movs  … base に Q を重ねたもの(画面に出すのはこれ)
   comb  … 入力欄で選んでいる燃料 / filtroC … 履歴の燃料の絞り込み
   cFuel・cPer … グラフの燃料と期間(w=週 / m=月) */
var S={base:[],movs:[],code:LS.getItem('fuel_code')||'',admin:false,tipo:'compra',filtro:'todos',filtroC:'todos',
       comb:'gasoleo',cFuel:'gasoleo',cPer:'w',
       loaded:false,err:false,online:true,sendErr:'',errKind:'',sending:null,editId:null,
       nome:LS.getItem('fuel_nome')||''};
var Q=loadJSON('fuel_queue',[]);
(function(){var c=loadJSON('fuel_cache',null);if(c&&c.movs){S.base=c.movs;S.loaded=true;S.cached=c.at}})();

function loadJSON(k,d){try{var v=JSON.parse(LS.getItem(k)||'null');return v==null?d:v}catch(e){return d}}
function saveQ(){LS.setItem('fuel_queue',JSON.stringify(Q))}
function saveCache(){LS.setItem('fuel_cache',JSON.stringify({movs:S.base,at:Date.now()}))}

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
function hhmm(ts){var d=ts?new Date(ts):new Date();return ('0'+d.getHours()).slice(-2)+':'+('0'+d.getMinutes()).slice(-2)}
function uid(){return (Date.now().toString(36)+Math.random().toString(36).slice(2,8)).slice(-12)}
function combOf(m){return m&&m.comb==='gasolina'?'gasolina':'gasoleo'}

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
function recompute(){var m=S.base.slice();Q.forEach(function(it){m=applyOp(m,it.a,it.p)});S.movs=m}
function pendingIds(){var o={};Q.forEach(function(it){if(it.p&&it.p.id)o[it.p.id]=1});return o}

/* ---------- 通信 ---------- */
function api(action,p){
  p=p||{};
  if(DEMO){
    return new Promise(function(res){
      var d=loadJSON('fuel_demo',{movs:[]}),ok=(p.token==='demo');
      if(action==='list') return res({ok:true,movs:d.movs});
      if(action==='check') return res({ok:ok});
      if(!ok) return res({ok:false,error:'auth'});
      d.movs=applyOp(d.movs,action,p);
      LS.setItem('fuel_demo',JSON.stringify({movs:d.movs}));res({ok:true,movs:d.movs});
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
function render(){
  recompute();
  document.documentElement.lang=lang;
  document.querySelectorAll('[data-t]').forEach(function(e){e.textContent=t(e.getAttribute('data-t'))});
  document.querySelectorAll('[data-tph]').forEach(function(e){e.placeholder=t(e.getAttribute('data-tph'))});
  var box=$('idiomas');box.innerHTML='';
  [['pt','PT'],['en','EN'],['ja','日本語']].forEach(function(l){var b=document.createElement('button');b.type='button';b.textContent=l[1];if(l[0]===lang)b.className='on';b.onclick=function(){lang=l[0];LS.setItem('fuel_lang',l[0]);render()};box.appendChild(b)});
  document.title=t('title');
  $('ver').textContent='v'+CFG.VERSAO;

  /* 上の帯: 圏外 / 読み込み */
  var bn=$('banner');
  if(!S.online&&!DEMO){bn.className='banner error';bn.textContent=t('offline')+(S.cached&&!Q.length?' · '+t('cachedAt',{time:hhmm(S.cached)}):'');bn.hidden=false}
  else if(S.err){bn.className='banner error';bn.textContent=t('bannerErr');bn.hidden=false}
  else if(!S.loaded){bn.className='banner info';bn.textContent=t('bannerLoad');bn.hidden=false}
  else if(DEMO){bn.className='banner info';bn.textContent=t('bannerDemo');bn.hidden=false}
  else bn.hidden=true;

  /* 送信の状態(1行) */
  var sb=$('sync');
  if(S.sending){sb.className='sync warn';sb.innerHTML=esc(t('sending',{a:S.sending.a,b:S.sending.b}))}
  else if(Q.length){sb.className='sync warn';sb.innerHTML='<span>'+esc(t('pending',{n:Q.length}))+'</span><button class="sm fuelbtn" id="btnSend">'+esc(t('sendNow'))+'</button>'}
  else if(S.loaded&&!DEMO&&S.online){sb.className='sync ok';sb.textContent=t('allSent')}
  else sb.className='sync';
  sb.hidden=!sb.className.match(/warn|ok/);
  var se=$('sendErr');
  if(S.sendErr){se.hidden=false;se.innerHTML=esc(S.sendErr)+(S.errKind==='server'?' <button class="sm light" id="btnDrop">'+esc(t('dropFirst'))+'</button>':'')}
  else se.hidden=true;

  /* 燃料ごとの在庫 */
  var C={},h='';
  COMBS.forEach(function(f){
    var c=C[f]=calc(f);
    h+='<div class="fpanel f-'+f+'"><h3>'+esc(t(f))+'</h3><div class="dial">'
      +'<div><span class="mut">'+esc(t('stock'))+'</span><span class="big num'+(c.stock<0?' bad':'')+'">'+esc(fmtL(c.stock))+' <small>L</small></span></div>'
      +'<div style="--c:var(--res)"><span class="mut">'+esc(t('reserved'))+'</span><span class="big num">'+esc(fmtL(c.resv))+' <small>L</small></span></div>'
      +'<div style="--c:var(--bg)"><span class="mut">'+esc(t('available'))+'</span><span class="big num'+(c.avail<0?' bad':'')+'">'+esc(fmtL(c.avail))+' <small>L</small></span></div>'
      +'</div></div>';
  });
  $('fuels').innerHTML=h;

  /* 見通しの箱: 足りない燃料があれば赤で1行ずつ、なければ黄色 */
  var bad=[],cov=[],anyPlan=false;
  COMBS.forEach(function(f){
    var c=C[f],nm=t(f)+': ';
    if(c.plans.length)anyPlan=true;
    if(c.short)bad.push(nm+t('alertShort',{date:fmtD(c.short.date),l:fmtL(c.short.l)}));
    else if(c.stock<0)bad.push(nm+t('negStock'));
    if(c.n)cov.push(nm+(c.avg>0?t('coverDays',{d:Math.max(0,Math.floor(c.stock/c.avg)),a:fmtL(c.avg)}):t('coverNone')));
  });
  $('alertTxt').innerHTML=bad.length?bad.map(esc).join('<br>'):esc(anyPlan?t('allCovered'):t('noPlans'));
  $('vCover').innerHTML=cov.map(esc).join('<br>');
  $('alerta').className='alert '+(bad.length?'bad':'ok');

  $('pForm').hidden=!S.admin;
  $('adminOff').hidden=S.admin;$('adminOn').hidden=!S.admin;
  if(document.activeElement!==$('fNome'))$('fNome').value=S.nome;
  if(document.activeElement!==$('fNomeIn')&&!$('fNomeIn').value)$('fNomeIn').value=S.nome;
  $('fNome').classList.toggle('need',S.admin&&!S.nome);
  $('wDest').hidden=(S.tipo==='compra');
  $('wPreco').hidden=(S.tipo!=='compra');
  $('pForm').classList.remove('t-compra','t-uso','t-reserva');$('pForm').classList.add('t-'+S.tipo);
  document.querySelectorAll('#seg button').forEach(function(b){b.className=b.getAttribute('data-tipo')===S.tipo?'on':''});
  document.querySelectorAll('#segC button').forEach(function(b){b.className=b.getAttribute('data-comb')===S.comb?'on':''});
  document.querySelectorAll('#filtro [data-f]').forEach(function(b){b.className=b.getAttribute('data-f')===S.filtro?'on':''});
  document.querySelectorAll('#filtro [data-fc]').forEach(function(b){b.className=b.getAttribute('data-fc')===S.filtroC?'on':''});
  document.querySelectorAll('#cFuel button').forEach(function(b){b.className=b.getAttribute('data-cf')===S.cFuel?'on':''});
  document.querySelectorAll('#cPer button').forEach(function(b){b.className=b.getAttribute('data-cp')===S.cPer?'on':''});
  if(!$('fData').value)$('fData').value=today();
  $('pForm').classList.toggle('editing',!!S.editId);
  $('formTitle').textContent=S.editId?t('editTitle'):t('newRecord');
  $('btnSave').textContent=S.editId?t('update'):t('save');
  $('btnCancel').hidden=!S.editId;
  dateWarn();
  var vis=$('fCode').type==='text',eb=$('btnEye');eb.setAttribute('aria-pressed',vis?'true':'false');eb.title=t(vis?'hideCode':'showCode');eb.setAttribute('aria-label',eb.title);
  preview(C);

  /* 使用予定(両方の燃料を日付順に。残りは燃料ごと) */
  var td=today(),pend=pendingIds();h='';
  C.gasoleo.plans.concat(C.gasolina.plans).sort(byDate).forEach(function(p){
    var neg=p.bal<0,pq=pend[p.id],dd=String(p.data).split('-');
    var tag='<span class="tag ftag f-'+combOf(p)+'">'+esc(t(combOf(p)))+'</span>'
      +(p.data<td?'<span class="tag late">'+esc(t('late'))+'</span>':(p.data===td?'<span class="tag">'+esc(t('today'))+'</span>':''))
      +(pq?'<span class="tag warn">'+esc(t('notSent'))+'</span>':'');
    h+='<li class="'+(pq?'pend':'')+(S.editId===p.id?' sel':'')+'">'
      +'<div><div class="d num">'+esc(dd.length===3?dd[2]+'/'+dd[1]:p.data)+'</div><div class="mut">'+esc(wday(p.data))+'</div></div>'
      +'<div><b class="num">'+esc(fmtL(p.litros))+' L</b> · '+esc(destName(p.destino))+tag
      +(p.nota||p.quem?'<div class="mut">'+esc([p.nota,p.quem].filter(Boolean).join(' · '))+'</div>':'')
      +(S.admin?'<div class="acts"><button class="sm go" data-act="used" data-id="'+esc(p.id)+'">'+esc(t('markUsed'))+'</button>'+editDel(p.id)+'</div>':'')
      +'</div>'
      +'<div class="after num'+(neg?' bad':'')+'">'+esc(neg?t('short'):t('remain'))+'<br>'+esc(fmtL(Math.abs(p.bal)))+' L</div></li>';
  });
  $('lResv').innerHTML=h||'<li class="empty">'+esc(t('noPlans'))+'</li>';

  /* 履歴 */
  var list=S.movs.filter(function(m){return m.tipo!=='reserva'&&(S.filtro==='todos'||m.tipo===S.filtro)&&(S.filtroC==='todos'||combOf(m)===S.filtroC)})
    .sort(function(a,b){return -byDate(a,b)}).slice(0,200);
  if(list.length){
    var L={d:t('date'),k:t('kind'),x:t('dest')+' · '+t('note'),l:t('liters'),a:t('amount'),q:t('nameLbl').replace(/\s*[(（].*$/,'')};
    h='<table class="hist stack"><thead><tr><th>'+esc(L.d)+'</th><th>'+esc(L.k)+'</th><th>'+esc(L.x)+'</th><th class="r">'+esc(L.l)+'</th><th class="r">'+esc(L.a)+'</th><th>'+esc(L.q)+'</th>'+(S.admin?'<th></th>':'')+'</tr></thead><tbody>';
    list.forEach(function(m){
      var buy=m.tipo==='compra',pq=pend[m.id];
      var det=[buy?'':destName(m.destino),m.nota].filter(Boolean).join(' · ');
      var amt=!buy?'':(m.preco>0?esc(fmtMT(m.litros*m.preco))+' <span class="mut">('+esc(fmtP(m.preco))+' MT/L)</span>':'<span class="mut">'+esc(t('noPrice'))+'</span>');
      h+='<tr class="'+(pq?'pend':'')+(S.editId===m.id?' sel':'')+'">'
        +'<td data-l="'+esc(L.d)+'" class="num">'+esc(fmtD(m.data))+'</td>'
        +'<td data-l="'+esc(L.k)+'">'+esc((buy?t('fBuy'):t('fUse'))+' · '+t(combOf(m)))+(pq?' <span class="tag warn">'+esc(t('notSent'))+'</span>':'')+'</td>'
        +'<td data-l="'+esc(L.x)+'">'+esc(det)+'</td>'
        +'<td data-l="'+esc(L.l)+'" class="r num '+(buy?'plus':'minus')+'">'+(buy?'+':'−')+esc(fmtL(m.litros))+' L</td>'
        +'<td data-l="'+esc(L.a)+'" class="r num">'+amt+'</td>'
        +'<td data-l="'+esc(L.q)+'">'+esc(m.quem||'')+'</td>'
        +(S.admin?'<td><div class="acts">'+editDel(m.id)+'</div></td>':'')+'</tr>';
    });
    $('lHist').innerHTML=h+'</tbody></table>';
  }else $('lHist').innerHTML='<p class="hint">'+esc(t('noHist'))+'</p>';

  renderChart();
}
function editDel(id){return '<button class="sm" data-act="edit" data-id="'+esc(id)+'">'+esc(t('editBtn'))+'</button><button class="sm danger" data-act="del" data-id="'+esc(id)+'">'+esc(t('del'))+'</button>'}
function wday(s){var d=pd(s);return d?d.toLocaleDateString(LOC[lang],{weekday:'short'}):''}
function destName(d){return d==='Viatura'?t('destCar'):d==='Gerador'?t('destGen'):d==='Outro'?t('destOther'):(d||'')}

/* ---------- グラフ: 期間ごとの購入量と使用量(棒)、使用の平均(破線) ---------- */
var CH=null;
function niceStep(v){var p=Math.pow(10,Math.floor(Math.log(v)/Math.LN10)),r=v/p;return (r<=1?1:r<=2?2:r<=5?5:10)*p}
function barPath(x,y,w,h){var r=Math.min(4,h,w/2);return 'M'+x+','+(y+h)+'V'+(y+r)+'Q'+x+','+y+' '+(x+r)+','+y+'H'+(x+w-r)+'Q'+(x+w)+','+y+' '+(x+w)+','+(y+r)+'V'+(y+h)+'Z'}
function renderChart(){
  var per=S.cPer,d=chartData(S.cFuel,per),W1=per==='w';
  CH={d:d,per:per};
  /* 数字のまとめ */
  var note=d.n?t(W1?'avgNoteW':'avgNoteM',{n:d.n}):t('avgNoteCur');
  var tiles=[
    [t(W1?'avgUseW':'avgUseM'),fmtL(d.avgUse)+' L',note,'use'],
    [t(W1?'avgBuyW':'avgBuyM'),fmtL(d.avgBuy)+' L',note,'buy'],
    [t('spent'),fmtMT(d.spent),'',''],
    [t('avgPrice'),d.avgPrice?fmtP(Math.round(d.avgPrice*100)/100)+' MT/L':'—','',''],
    [t('useCost'),d.avgPrice?fmtMT(d.useSum*d.avgPrice):'—',d.avgPrice?fmtL(d.useSum)+' L × '+fmtP(Math.round(d.avgPrice*100)/100)+' MT/L':t('useCostNote'),'']
  ];
  $('cStats').innerHTML=d.has?tiles.map(function(x){return '<div class="stat'+(x[3]?' s-'+x[3]:'')+'"><span class="mut">'+esc(x[0])+'</span><b class="num">'+esc(x[1])+'</b>'+(x[2]?'<small>'+esc(x[2])+'</small>':'')+'</div>'}).join(''):'';
  $('cLegend').innerHTML=d.has?'<span><i class="k buy"></i>'+esc(t('fBuy'))+'</span><span><i class="k use"></i>'+esc(t('fUse'))+'</span><span><i class="k avg"></i>'+esc(t('avgLine'))+'</span>':'';
  var bx=$('cBox'),tip=$('cTip');tip.hidden=true;
  var old=bx.querySelector('svg,p');if(old)old.remove();
  if(!d.has){var p=document.createElement('p');p.className='hint';p.textContent=t('noData');bx.insertBefore(p,tip);$('cTable').innerHTML='';return}

  var W=Math.max(300,bx.clientWidth||640),H=250,pl=46,pr=8,pt=24,pb=28,iw=W-pl-pr,ih=H-pt-pb,n=d.rows.length;
  var mx=d.avgUse;d.rows.forEach(function(r){mx=Math.max(mx,r.buy,r.use)});
  var step=niceStep(Math.max(mx,1)/4),top=Math.ceil(Math.max(mx,1)/step)*step;
  var y=function(v){return pt+ih-v/top*ih};
  var gw=iw/n,bw=Math.max(3,Math.min(18,(gw-8)/2)),s='';
  for(var v=0;v<=top+1e-9;v+=step){
    s+='<line class="grid" x1="'+pl+'" x2="'+(W-pr)+'" y1="'+y(v)+'" y2="'+y(v)+'"/>'
      +'<text class="ax" x="'+(pl-6)+'" y="'+(y(v)+4)+'" text-anchor="end">'+esc(fmtL(v))+'</text>';
  }
  s+='<text class="ax" x="'+(pl-6)+'" y="'+(pt-2)+'" text-anchor="end">L</text>';
  var every=gw<36?2:1;
  d.rows.forEach(function(r,i){
    var cx=pl+gw*i+gw/2;
    if(r.buy>0){var hb=ih-(y(r.buy)-pt);s+='<path class="b buy" d="'+barPath(cx-bw-1,y(r.buy),bw,Math.max(1,hb))+'"/>'}
    if(r.use>0){var hu=ih-(y(r.use)-pt);s+='<path class="b use" d="'+barPath(cx+1,y(r.use),bw,Math.max(1,hu))+'"/>'}
    if((n-1-i)%every===0)s+='<text class="ax'+(i===n-1?' cur':'')+'" x="'+cx+'" y="'+(H-8)+'" text-anchor="middle">'+esc(perLabel(r.k,per,i))+'</text>';
  });
  s+='<line class="base" x1="'+pl+'" x2="'+(W-pr)+'" y1="'+(pt+ih)+'" y2="'+(pt+ih)+'"/>';
  if(d.avgUse>0)s+='<line class="avg" x1="'+pl+'" x2="'+(W-pr)+'" y1="'+y(d.avgUse)+'" y2="'+y(d.avgUse)+'"/>';
  /* 触る・フォーカスするための透明な枠(棒より大きく) */
  d.rows.forEach(function(r,i){
    s+='<rect class="hit" data-i="'+i+'" tabindex="0" role="img" aria-label="'+esc(perLong(r.k,per)+': '+t('fBuy')+' '+fmtL(r.buy)+' L, '+t('fUse')+' '+fmtL(r.use)+' L')+'" x="'+(pl+gw*i)+'" y="'+pt+'" width="'+gw+'" height="'+ih+'"/>';
  });
  var svg='<svg class="chart" width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" role="group" aria-label="'+esc(t('chart')+' · '+t(S.cFuel))+'">'+s+'</svg>';
  bx.insertAdjacentHTML('afterbegin',svg);
  CH.geo={pl:pl,gw:gw,y:y};

  /* 表で見る */
  var th='<table class="mtab"><thead><tr><th>'+esc(t('period'))+'</th><th>'+esc(t('fBuy'))+' (L)</th><th>'+esc(t('fUse'))+' (L)</th><th>'+esc(t('spent').replace(/\s*[(（].*$/,''))+' (MT)</th></tr></thead><tbody>';
  d.rows.slice().reverse().forEach(function(r){th+='<tr><td>'+esc(perLong(r.k,per))+'</td><td class="num">'+esc(fmtL(r.buy))+'</td><td class="num">'+esc(fmtL(r.use))+'</td><td class="num">'+esc(r.spent?Math.round(r.spent).toLocaleString(LOC[lang]):'0')+'</td></tr>'});
  $('cTable').innerHTML=th+'</tbody></table>';
}
function showTip(i){
  if(!CH||!CH.geo)return;
  var r=CH.d.rows[i],tip=$('cTip'),bx=$('cBox');if(!r)return;
  tip.textContent='';
  var hd=document.createElement('b');hd.textContent=perLong(r.k,CH.per);tip.appendChild(hd);
  [[t('fBuy'),fmtL(r.buy)+' L'+(r.spent?' · '+fmtMT(r.spent):''),'buy'],[t('fUse'),fmtL(r.use)+' L','use']].forEach(function(x){
    var ln=document.createElement('div'),k=document.createElement('i');k.className='k '+x[2];ln.appendChild(k);
    ln.appendChild(document.createTextNode(x[0]+': '+x[1]));tip.appendChild(ln);
  });
  tip.hidden=false;
  var g=CH.geo,cx=g.pl+g.gw*i+g.gw/2,tw=tip.offsetWidth,th=tip.offsetHeight,bw=bx.clientWidth;
  tip.style.left=Math.max(0,Math.min(bw-tw,cx-tw/2))+'px';
  tip.style.top=(g.y(Math.max(r.buy,r.use))-th-8)+'px'; /* 棒の上に出す(箱より上にはみ出してもよい) */
}
function hideTip(){$('cTip').hidden=true}
(function(){
  var bx=$('cBox');
  function hit(e){var el=e.target.closest&&e.target.closest('[data-i]');return el?+el.getAttribute('data-i'):null}
  bx.addEventListener('mouseover',function(e){var i=hit(e);if(i!=null)showTip(i)});
  bx.addEventListener('focusin',function(e){var i=hit(e);if(i!=null)showTip(i)});
  bx.addEventListener('click',function(e){var i=hit(e);if(i!=null)showTip(i)});
  bx.addEventListener('mouseleave',hideTip);
  bx.addEventListener('focusout',hideTip);
  var rt=null;window.addEventListener('resize',function(){clearTimeout(rt);rt=setTimeout(renderChart,150)});
})();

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
  var rows=[[t('date'),t('kind'),t('fuel'),t('liters'),t('price'),t('amount')+' (MT)',t('dest'),t('note'),t('nameLbl').replace(/\s*[(（].*$/,'')]];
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
    if(r&&r.ok&&r.movs){S.base=r.movs;S.loaded=true;S.err=false;S.online=true;S.cached=Date.now();saveCache()}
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
function msg(text,err){var b=$('banner');b.className='banner '+(err?'error':'info');b.textContent=text;b.hidden=false;if(!err)setTimeout(render,2200)}

/* 書き込みは必ず一度キューに入れてから送る。圏外ならキューに残り、電波が戻ると送られる */
function mut(a,p){
  if(S.nome&&a!=='del')p.quem=S.nome;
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
        if(r&&r.ok){Q.shift();saveQ();done++;S.online=true;if(r.movs){S.base=r.movs;S.cached=Date.now();saveCache()}return step()}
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

function clearForm(){S.editId=null;$('fLitros').value='';$('fPreco').value='';$('fPreco').classList.remove('need');$('fNota').value='';$('fData').value=today()}
function startEdit(id){
  var m=S.movs.filter(function(x){return x.id===id})[0];if(!m)return;
  S.editId=id;S.tipo=m.tipo;S.comb=combOf(m);$('fData').value=m.data;$('fLitros').value=String(m.litros);$('fNota').value=m.nota||'';
  $('fPreco').value=m.preco>0?String(m.preco):'';
  if(m.destino)$('fDest').value=m.destino;
  render();$('pForm').scrollIntoView({behavior:'smooth',block:'start'});
}

var armed={};
document.addEventListener('click',function(e){
  var b=e.target.closest('button');if(!b)return;
  if(b.id==='btnSend'){S.sendErr='';flush();return}
  if(b.id==='btnDrop'){Q.shift();saveQ();S.sendErr='';S.errKind='';render();flush();return}
  if(b.hasAttribute('data-tipo')&&b.parentNode.id==='seg'){S.tipo=b.getAttribute('data-tipo');render();return}
  if(b.hasAttribute('data-comb')){S.comb=b.getAttribute('data-comb');render();return}
  if(b.hasAttribute('data-fc')){S.filtroC=b.getAttribute('data-fc');render();return}
  if(b.hasAttribute('data-f')){S.filtro=b.getAttribute('data-f');render();return}
  if(b.hasAttribute('data-cf')){S.cFuel=b.getAttribute('data-cf');render();return}
  if(b.hasAttribute('data-cp')){S.cPer=b.getAttribute('data-cp');render();return}
  if(b.hasAttribute('data-q')){var cur=num($('fLitros').value)||0;$('fLitros').value=String(cur+(+b.getAttribute('data-q')));preview();return}
  var act=b.getAttribute('data-act');
  if(act){
    var id=b.getAttribute('data-id');
    if(act==='del'){
      if(!armed[id]){armed[id]=1;b.textContent=t('confirm');setTimeout(function(){delete armed[id];if(b.isConnected)b.textContent=t('del')},4000);return}
      delete armed[id];if(S.editId===id)clearForm();mut('del',{id:id});
    }else if(act==='used'){mut('used',{id:id,nid:uid(),data:today()})}
    else if(act==='edit'){startEdit(id)}
  }
});
$('fLitros').addEventListener('input',function(){preview()});
$('fPreco').addEventListener('input',function(){this.classList.remove('need');preview()});
var saving=false;
$('btnSave').onclick=function(){
  if(saving)return; /* 二度押しで同じ記録が2件にならないように */
  if(!S.nome){msg(t('needName'),true);$('fNome').focus();return} /* 誰の記録か分かるように、名前がないと保存しない */
  var l=num($('fLitros').value);
  if(!(l>0)){msg(t('needLiters'),true);$('fLitros').focus();return}
  var p={tipo:S.tipo,comb:S.comb,data:$('fData').value||today(),litros:Math.round(l*10)/10,nota:$('fNota').value.trim().slice(0,120),destino:S.tipo==='compra'?'':$('fDest').value};
  if(S.tipo==='compra'){ /* 購入は単価(MT/L)が必須 */
    var pr=num($('fPreco').value);
    if(!(pr>0)){msg(t('needPrice'),true);$('fPreco').classList.add('need');$('fPreco').focus();return}
    p.preco=Math.round(pr*100)/100;
  }
  if(S.editId){p.id=S.editId;mut('edit',p)}else{p.id=uid();p.criado=Date.now();mut('add',p)}
  saving=true;$('btnSave').disabled=true;setTimeout(function(){saving=false;$('btnSave').disabled=false},900);
  clearForm();render();msg(S.online||DEMO?t('saved'):t('savedOffline'));
};
$('btnCancel').onclick=function(){clearForm();render()};
$('fNome').addEventListener('change',function(){var v=$('fNome').value.trim().slice(0,30);if(!v){msg(t('needName'),true);$('fNome').value=S.nome;return}S.nome=v;LS.setItem('fuel_nome',v);render()});
var checking=false;
function codeDone(){checking=false;var b=$('btnCode');b.disabled=false;b.textContent=t('activate');$('fCode').type='password'}
$('btnCode').onclick=function(){
  /* 管理者モードに入るには名前が必要(誰が記録したか残すため) */
  var nm=$('fNomeIn').value.trim().slice(0,30);
  if(!nm){msg(t('needName'),true);$('fNomeIn').classList.add('need');$('fNomeIn').focus();return}
  var code=$('fCode').value.trim();if(!code||checking)return;
  S.nome=nm;LS.setItem('fuel_nome',nm);
  checking=true;$('btnCode').disabled=true;$('btnCode').textContent=t('checking');
  api('check',{token:code}).then(function(r){codeDone();
    if(r&&r.ok){S.code=code;LS.setItem('fuel_code',code);S.admin=true;S.sendErr='';$('fCode').value='';render();flush()}
    else msg(t('badCode'),true);
  }).catch(function(){
    codeDone();
    /* 圏外では確かめられないので仮に通す。送信のときにサーバーが判定する(JatLog と同じ) */
    S.code=code;LS.setItem('fuel_code',code);S.admin=true;$('fCode').value='';render();msg(t('codeOffline'),true);
  });
};
$('btnEye').onclick=function(){var f=$('fCode');f.type=f.type==='password'?'text':'password';render();f.focus()};
$('btnCsv').onclick=exportCsv;
$('fData').addEventListener('input',dateWarn);$('fData').addEventListener('change',dateWarn);
/* Enter で実行(日本語入力の変換確定の Enter は除く) */
function onEnter(el,fn){el.addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){e.preventDefault();fn()}})}
onEnter($('fCode'),function(){$('btnCode').click()});
onEnter($('fNomeIn'),function(){$('fCode').focus()});
$('fNomeIn').addEventListener('input',function(){this.classList.remove('need')});
onEnter($('fLitros'),function(){$('btnSave').click()});
onEnter($('fPreco'),function(){$('btnSave').click()});
onEnter($('fNota'),function(){$('btnSave').click()});
document.addEventListener('keydown',function(e){if(e.key==='Escape'&&S.editId){clearForm();render()}});
$('btnOut').onclick=function(){LS.removeItem('fuel_code');S.code='';S.admin=false;clearForm();render()};
$('btnReload').onclick=function(){
  var p=(navigator.serviceWorker&&navigator.serviceWorker.getRegistrations)?navigator.serviceWorker.getRegistrations().then(function(rs){return Promise.all(rs.map(function(r){return r.update().catch(function(){})}))}):Promise.resolve();
  p.then(function(){return window.caches?caches.keys().then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k)}))}):0}).then(function(){location.reload()});
};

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
