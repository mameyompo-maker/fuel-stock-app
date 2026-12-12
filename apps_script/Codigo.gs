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
function cfgSheet_() {
  var sh = sheet_(SH_CFG, ['chave', 'valor']);
  if (sh.getLastRow() < 2) sh.appendRow(['capacidade', 1000]);
  return sh;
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
  var cap = 1000, c = cfgSheet_().getDataRange().getValues();
  for (var j = 1; j < c.length; j++) if (c[j][0] === 'capacidade') cap = Number(c[j][1]) || 1000;
  return { ok: true, movs: movs, cap: cap };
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
        var vals = [tipo, "'" + cleanDate_(p.data), litros, txt_(p.nota, 120), txt_(p.destino, 20)];
        var comb = comb_(p.comb), preco = tipo === 'compra' ? preco_(p.preco) : '';
        if (p.action === 'add') {
          if (!row) movSheet_().appendRow([id || newId_()].concat(vals).concat([Number(p.criado) || Date.now(), txt_(p.quem, 30), comb, preco]));
          // 同じ id がもうある = 圏外からの再送。何もしない
        } else if (row) {
          movSheet_().getRange(row, 2, 1, 5).setValues([vals]);
          if (p.quem) movSheet_().getRange(row, 8).setValue(txt_(p.quem, 30));
          movSheet_().getRange(row, 9, 1, 2).setValues([[comb, preco]]);
        }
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
    } else if (p.action === 'cap') {
      var v = Number(p.litros);
      if (v > 0) {
        var sh = cfgSheet_(), d = sh.getDataRange().getValues(), done = false;
        for (var i = 1; i < d.length; i++) if (d[i][0] === 'capacidade') { sh.getRange(i + 1, 2).setValue(v); done = true; }
        if (!done) sh.appendRow(['capacidade', v]);
      }
      out = readAll_();
    } else out = { ok: false, error: 'unknown' };
  } catch (err) {
    out = { ok: false, error: String(err) };
  } finally {
    try { lock.releaseLock(); } catch (e2) {}
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
