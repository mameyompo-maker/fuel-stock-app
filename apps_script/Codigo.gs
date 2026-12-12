/**
 * @OnlyCurrentDoc
 * ↑ 権限を「このスプレッドシートだけ」に絞る(Google の高度な保護プログラムでも承認しやすくするため)。消さないこと。
 *
 * Fuel Stock — Google Apps Script (バックエンド)
 * 保存先: このスクリプトを「拡張機能 > Apps Script」から開いたスプレッドシート
 * 管理者コード: プロジェクトの設定 > スクリプト プロパティ に ACTIVATION_CODE を登録(ファイルには書かない)
 * 読み取り(list)は誰でも可。書き込みは token = ACTIVATION_CODE のときだけ。
 * 画面は圏外のとき操作を端末にためて後から送るので、add は同じ id が来たら二重に書かない。
 */
var SH_MOV = 'mov', SH_CFG = 'config';
var HEAD = ['id', 'tipo', 'data', 'litros', 'nota', 'destino', 'criado', 'quem', 'comb', 'preco'];
var TIPOS = ['compra', 'uso', 'reserva'];
var COMBS = ['gasoleo', 'gasolina']; // 燃料の種類。空欄(古い記録)は gasoleo として読む

function sheet_(name, header) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(header); sh.setFrozenRows(1); }
  return sh;
}
function movSheet_() {
  var sh = sheet_(SH_MOV, HEAD);
  // 旧版のシートに足りない見出し(quem, comb, preco)を足す
  var last = sh.getLastColumn();
  if (last < HEAD.length) sh.getRange(1, last + 1, 1, HEAD.length - last).setValues([HEAD.slice(last)]);
  return sh;
}
/* 設定シート(config)。人が読んで手で直せる形にしている:
     chave                | valor | explicação
     capacidade_gasoleo   | 1000  | タンクの容量 (L)。0 = 未設定
     capacidade_gasolina  | 0
     rapido               | 20    | 入力画面の「+20」などのボタン(行ごとに1つ)
     destino              | Viatura | 使い道の選択肢(行ごとに1つ)。「その他」で書かれたものも自動でここに足される
   行の順番は問わない。画面から設定を変えると、この順番に並べ直す。 */
var DEF_DEST = ['Viatura', 'Gerador'], DEF_RAP = [20, 50, 100, 200];
var EXPL = {
  capacidade_gasoleo: 'Capacidade do tanque de gasóleo (L). 0 = não definida',
  capacidade_gasolina: 'Capacidade do tanque de gasolina (L). 0 = não definida',
  rapido: 'Botão de quantidade rápida no formulário (L), um por linha',
  destino: 'Opção de destino (um por linha). Os escritos em «Outro» são acrescentados aqui'
};
function cfgSheet_() {
  var sh = sheet_(SH_CFG, ['chave', 'valor', 'explicação']);
  if (sh.getLastRow() < 2) writeCfg_({ dest: DEF_DEST.slice(), cap: { gasoleo: 1000, gasolina: 0 }, rapido: DEF_RAP.slice() }, sh);
  return sh;
}
function readCfg_(sh) {
  sh = sh || cfgSheet_();
  var v = sh.getDataRange().getValues(), cfg = { dest: [], cap: { gasoleo: 0, gasolina: 0 }, rapido: [] }, old = null, hasG = false, hasD = false, hasR = false;
  for (var i = 1; i < v.length; i++) {
    var k = String(v[i][0] || '').trim(), x = v[i][1];
    if (k === 'destino') { hasD = true; var d = String(x || '').trim(); if (d && !hasDest_(cfg.dest, d)) cfg.dest.push(d); }
    else if (k === 'rapido') { hasR = true; var r = Math.round(Number(x) * 10) / 10; if (r > 0 && cfg.rapido.indexOf(r) < 0) cfg.rapido.push(r); }
    else if (k === 'capacidade_gasoleo') { hasG = true; cfg.cap.gasoleo = Math.max(0, Number(x) || 0); }
    else if (k === 'capacidade_gasolina') cfg.cap.gasolina = Math.max(0, Number(x) || 0);
    else if (k === 'capacidade') old = Number(x) || 0; // v1.5 以前の1行(燃料を分ける前)。軽油の容量として読む
  }
  if (!hasG && old) cfg.cap.gasoleo = old;
  if (!hasD) cfg.dest = DEF_DEST.slice();
  if (!hasR || !cfg.rapido.length) cfg.rapido = DEF_RAP.slice();
  return cfg;
}
function writeCfg_(cfg, sh) {
  sh = sh || cfgSheet_();
  var rows = [['capacidade_gasoleo', cfg.cap.gasoleo || 0, EXPL.capacidade_gasoleo], ['capacidade_gasolina', cfg.cap.gasolina || 0, EXPL.capacidade_gasolina]];
  cfg.rapido.forEach(function (r, i) { rows.push(['rapido', r, i ? '' : EXPL.rapido]); });
  cfg.dest.forEach(function (d, i) { rows.push(['destino', txt_(d, 40), i ? '' : EXPL.destino]); });
  sh.getRange(1, 1, 1, 3).setValues([['chave', 'valor', 'explicação']]);
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, Math.max(3, sh.getLastColumn())).clearContent();
  sh.getRange(2, 1, rows.length, 3).setValues(rows);
  sh.getRange(2, 2, rows.length, 1).setHorizontalAlignment('left');
}
// 使い道の重複は、大文字・小文字とアクセント記号を区別せずに判定する(「Motas」と「motas」を2つにしない)
function key_(s) { return fold_(s).toLowerCase().replace(/\s+/g, ' '); }
function hasDest_(list, d) { var k = key_(d); return list.some(function (x) { return key_(x) === k; }); }
// 「その他」で書かれた使い道を選択肢に足す(同じものがあれば何もしない)
function learnDest_(d) {
  d = String(d || '').trim();
  if (!d || d === 'Outro') return;
  var sh = cfgSheet_(), cfg = readCfg_(sh);
  if (hasDest_(cfg.dest, d)) return;
  sh.appendRow(['destino', txt_(d, 40), '']);
}

// アクセント記号の有無は区別しない(í と i を同じに扱う。スマホでアクセントを打たなくても通るように)
function fold_(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim(); }
function isAdmin_(token) {
  var code = PropertiesService.getScriptProperties().getProperty('ACTIVATION_CODE');
  return !!code && fold_(token) !== '' && fold_(token) === fold_(code);
}
function today_() { return Utilities.formatDate(new Date(), 'Africa/Maputo', 'yyyy-MM-dd'); }
function fmtDate_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, 'Africa/Maputo', 'yyyy-MM-dd');
  return String(v);
}
function cleanDate_(s) { s = String(s || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : today_(); }
function cleanId_(s) { s = String(s || ''); return /^[A-Za-z0-9_-]{4,40}$/.test(s) ? s : ''; }
function txt_(s, n) { return String(s || '').replace(/^[=+\-@]/, "'$&").slice(0, n); } // 数式として解釈させない

function readAll_() {
  var v = movSheet_().getDataRange().getValues(), movs = [];
  for (var i = 1; i < v.length; i++) {
    if (!v[i][0]) continue;
    movs.push({ id: String(v[i][0]), tipo: v[i][1], data: fmtDate_(v[i][2]), litros: Number(v[i][3]), nota: String(v[i][4] || ''), destino: String(v[i][5] || ''), criado: Number(v[i][6]), quem: String(v[i][7] || ''), comb: comb_(v[i][8]), preco: Number(v[i][9]) || 0 });
  }
  var cfg = readCfg_();
  return { ok: true, movs: movs, cfg: cfg, cap: cfg.cap.gasoleo || 1000 }; // cap は古い画面のために残す
}
function findRow_(id) {
  var v = movSheet_().getRange(1, 1, Math.max(1, movSheet_().getLastRow()), 1).getValues();
  for (var i = 1; i < v.length; i++) if (String(v[i][0]) === String(id)) return i + 1;
  return 0;
}
function comb_(s) { return COMBS.indexOf(s) >= 0 ? s : 'gasoleo'; }
function preco_(s) { var n = Math.round(Number(s) * 100) / 100; return n > 0 ? n : ''; } // MT/L。購入のときだけ使う
function newId_() { return Utilities.getUuid().slice(0, 8); }

function doGet(e) {
  var p = (e && e.parameter) || {}, out;
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    if (p.action === 'list') out = readAll_();
    else if (p.action === 'check') out = { ok: isAdmin_(p.token) };
    else if (!isAdmin_(p.token)) out = { ok: false, error: 'auth' };
    else if (p.action === 'add' || p.action === 'edit') {
      var tipo = p.tipo, litros = Math.round(Number(p.litros) * 10) / 10;
      if (TIPOS.indexOf(tipo) < 0 || !(litros > 0)) out = { ok: false, error: 'bad' };
      else {
        var id = cleanId_(p.id), row = id ? findRow_(id) : 0;
        var vals = [tipo, "'" + cleanDate_(p.data), litros, txt_(p.nota, 120), txt_(String(p.destino || '').trim(), 40)];
        var comb = comb_(p.comb), preco = tipo === 'compra' ? preco_(p.preco) : '';
        if (p.action === 'add') {
          if (!row) movSheet_().appendRow([id || newId_()].concat(vals).concat([Number(p.criado) || Date.now(), txt_(p.quem, 30), comb, preco]));
          // 同じ id がもうある = 圏外からの再送。何もしない
        } else if (row) {
          movSheet_().getRange(row, 2, 1, 5).setValues([vals]);
          if (p.quem) movSheet_().getRange(row, 8).setValue(txt_(p.quem, 30));
          movSheet_().getRange(row, 9, 1, 2).setValues([[comb, preco]]);
        }
        if (tipo !== 'compra' && p.novo) learnDest_(p.destino); // 「その他」で書かれたものだけ
        out = readAll_();
      }
    } else if (p.action === 'del') {
      var r = findRow_(p.id); if (r) movSheet_().deleteRow(r);
      out = readAll_();
    } else if (p.action === 'used') {
      var rw = findRow_(p.id);
      if (rw) {
        var x = movSheet_().getRange(rw, 1, 1, 10).getValues()[0];
        if (x[1] === 'reserva') {
          movSheet_().deleteRow(rw);
          var nid = cleanId_(p.nid);
          if (!nid || !findRow_(nid)) movSheet_().appendRow([nid || newId_(), 'uso', "'" + cleanDate_(p.data), x[3], (String(x[4] || '') + ' (reserva)').trim(), x[5], Date.now(), txt_(p.quem || x[7], 30), comb_(x[8]), '']);
        }
      }
      out = readAll_();
    } else if (p.action === 'cap') { // 古い画面から来る容量の変更(軽油のタンクとして扱う)
      var cs = cfgSheet_(), cc = readCfg_(cs), v = Number(p.litros);
      if (v > 0) { cc.cap.gasoleo = v; writeCfg_(cc, cs); }
      out = readAll_();
    } else if (p.action === 'cfg') {
      // 管理者が画面から設定を変える。1回に1項目だけ(圏外でためた操作が、ほかの端末の変更を消さないように)
      //   k=dest+ v=名前 / k=dest- v=名前 / k=cap comb=gasoleo|gasolina v=L / k=rapido v=20,50,100
      var sh2 = cfgSheet_(), cf = readCfg_(sh2), k = p.k, val = String(p.v || '').trim(), okc = true;
      if (k === 'dest+') { if (val && val !== 'Outro' && !hasDest_(cf.dest, val)) cf.dest.push(val.slice(0, 40)); }
      else if (k === 'dest-') { cf.dest = cf.dest.filter(function (x) { return key_(x) !== key_(val); }); }
      else if (k === 'cap') { var n = Math.round(Number(val) * 10) / 10; if (COMBS.indexOf(p.comb) >= 0 && n >= 0 && n < 1e7) cf.cap[p.comb] = n; else okc = false; }
      else if (k === 'rapido') {
        var rs = []; val.split(/[,;\s]+/).forEach(function (x) { var r = Math.round(Number(x) * 10) / 10; if (r > 0 && r < 1e6 && rs.indexOf(r) < 0) rs.push(r); });
        if (rs.length) cf.rapido = rs.slice(0, 8); else okc = false;
      } else okc = false;
      if (okc) { writeCfg_(cf, sh2); out = readAll_(); } else out = { ok: false, error: 'bad' };
    } else out = { ok: false, error: 'unknown' };
  } catch (err) {
    out = { ok: false, error: String(err) };
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
