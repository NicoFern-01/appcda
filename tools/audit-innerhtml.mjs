import fs from 'node:fs';
import * as espree from 'espree';
// Auditoria estatica de sumideros HTML (innerHTML/outerHTML/insertAdjacentHTML) para ISO 5055 (CWE-79) e ISO 27001 A.8.28.
// Lista las expresiones ${...} que no pasan por escapeHtml/idParaOnclick/etc. ni se resuelven a un valor seguro.
// Uso: npm run audit:innerhtml   (solo lee; no modifica nada). Cada hallazgo debe revisarse a mano: son candidatos, no vulnerabilidades confirmadas.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const listar = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? listar(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []);
const files = process.argv.length > 2 ? process.argv.slice(2) : [path.join(raiz, 'app.js'), path.join(raiz, 'db.js'), ...listar(path.join(raiz, 'src'))];
const SAFE_FN = new Set(['escapeHtml','idParaOnclick','idComoClave','urlSegura','esc','escapeAttr','formatearMoneda','formatearFecha','formatMoney','fmtMoney','encodeURIComponent']);
const out = [];
for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  let ast;
  try { ast = espree.parse(src, { ecmaVersion: 2023, sourceType: file.includes('src') ? 'module' : 'script', loc: true, range: true }); }
  catch (e) { console.error('parse fail', file, e.message); continue; }
  const decls = new Map(), funcs = new Map();
  (function idx(n){ if(!n||typeof n.type!=='string')return;
    if(n.type==='VariableDeclarator'&&n.id.type==='Identifier'&&n.init){ (decls.get(n.id.name)||decls.set(n.id.name,[]).get(n.id.name)).push(n.init); }
    if(n.type==='AssignmentExpression'&&n.left.type==='Identifier'){ (decls.get(n.left.name)||decls.set(n.left.name,[]).get(n.left.name)).push(n.operator==='='?n.right:{type:'AugAssign',node:n.right}); }
    if(n.type==='FunctionDeclaration'&&n.id){ funcs.set(n.id.name,n); }
    for(const k of Object.keys(n)){ if(k==='loc'||k==='range')continue; const v=n[k]; if(Array.isArray(v))v.forEach(idx); else if(v&&typeof v.type==='string')idx(v);} })(ast);
  const returns = (fn) => { const r=[]; (function w(n){ if(!n||typeof n.type!=='string')return; if(n!==fn&&/Function/.test(n.type))return; if(n.type==='ReturnStatement'&&n.argument)r.push(n.argument); for(const k of Object.keys(n)){ if(k==='loc'||k==='range')continue; const v=n[k]; if(Array.isArray(v))v.forEach(w); else if(v&&typeof v.type==='string')w(v);} })(fn.body); if(fn.body.type!=='BlockStatement')r.push(fn.body); return r; };
  const seen = new Set();
  const txt = (n) => src.slice(n.range[0], n.range[1]).replace(/\s+/g, ' ');
  function numish(n){ return (n.type==='BinaryExpression'&&['-','*','/','%'].includes(n.operator))||(n.type==='CallExpression'&&n.callee.type==='MemberExpression'&&n.callee.object.name==='Math')||(n.type==='MemberExpression'&&/length/.test(n.property.name||''))||(n.type==='Literal'&&typeof n.value!=='string')||(n.type==='UpdateExpression'); }
  function leafOk(n) {
    switch (n.type) {
      case 'Literal': return true;
      case 'TemplateLiteral': return n.expressions.every(leafOk);
      case 'ConditionalExpression': return leafOk(n.consequent) && leafOk(n.alternate);
      case 'LogicalExpression': return leafOk(n.left) && leafOk(n.right);
      case 'BinaryExpression': return ['+','-','*','/','%'].includes(n.operator) ? (n.operator==='+' ? leafOk(n.left)&&leafOk(n.right) : true) : true;
      case 'UnaryExpression': return true;
      case 'CallExpression': {
        const c = n.callee;
        if (c.type === 'Identifier' && SAFE_FN.has(c.name)) return true;
        if (c.type === 'MemberExpression' && c.property.name === 'join') return true; // los elementos se revisan por separado
        if (c.type === 'MemberExpression' && ['map','filter','slice','sort'].includes(c.property.name)) return true;
        if (c.type === 'MemberExpression' && ['toFixed','toLocaleString','toISOString'].includes(c.property.name)) return true;
        if (c.type === 'Identifier' && /^(Number|parseInt|parseFloat|String\(Number)/.test(c.name) && c.name!=='String') return true;
        if (c.type==='Identifier' && funcs.has(c.name) && !seen.has('f:'+c.name)) { seen.add('f:'+c.name); const ok=returns(funcs.get(c.name)).every(leafOk); seen.delete('f:'+c.name); return ok; }
        if (c.type==='MemberExpression' && ['replace','trim','toUpperCase','toLowerCase','padStart'].includes(c.property.name)) return leafOk(c.object)||false;
        return false;
      }
      case 'ArrowFunctionExpression': return true;
      case 'MemberExpression': return /\.(length|size)$/.test(txt(n));
      case 'Identifier': { if(['undefined','NaN'].includes(n.name))return true; if(seen.has(n.name))return true; const d=decls.get(n.name); if(!d)return false; seen.add(n.name); const ok=d.every(x=>x.type==='AugAssign'?leafOk(x.node):numish(x)||leafOk(x)); seen.delete(n.name); return ok; }
      default: return false;
    }
  }
  function visitTemplates(n, sink) {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'TemplateLiteral') for (const e of n.expressions) if (!leafOk(e)) sink.push({ line: e.loc.start.line, expr: txt(e).slice(0,110) });
    if (n.type === 'BinaryExpression' && n.operator === '+') { /* concatenación: revisar operandos no literales */ }
    for (const k of Object.keys(n)) {
      if (k === 'loc' || k === 'range') continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach((x) => visitTemplates(x, sink)); else if (v && typeof v.type === 'string') visitTemplates(v, sink);
    }
  }
  function concatLeaves(n, sink) {
    if (n.type === 'BinaryExpression' && n.operator === '+') { concatLeaves(n.left, sink); concatLeaves(n.right, sink); }
    else if (n.type !== 'Literal' && n.type !== 'TemplateLiteral' && !leafOk(n)) sink.push({ line: n.loc.start.line, expr: 'CONCAT ' + txt(n).slice(0,100) });
  }
  function walk(n) {
    if (!n || typeof n.type !== 'string') return;
    let rhs = null, kind = '';
    if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && ['innerHTML','outerHTML'].includes(n.left.property.name)) { rhs = n.right; kind = n.left.property.name; }
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && n.callee.property.name === 'insertAdjacentHTML') { rhs = n.arguments[1]; kind = 'insertAdjacentHTML'; }
    if (rhs) {
      const sink = [];
      visitTemplates(rhs, sink);
      if (rhs.type !== 'TemplateLiteral' && rhs.type !== 'Literal') concatLeaves(rhs, sink);
      out.push({ file, line: n.loc.start.line, kind, total: sink.length, items: sink });
    }
    for (const k of Object.keys(n)) {
      if (k === 'loc' || k === 'range') continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v);
    }
  }
  walk(ast);
}
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(out, null, 1));
for (const o of out.filter((x) => x.total)) for (const i of o.items) console.log(path.relative(raiz, o.file) + ':' + i.line + '  ' + i.expr);
const sinks = out.length, flagged = out.filter(o => o.total);
console.log('sinks', sinks, 'con expresiones sin escapar', flagged.length, 'expresiones', flagged.reduce((a,o)=>a+o.total,0));



