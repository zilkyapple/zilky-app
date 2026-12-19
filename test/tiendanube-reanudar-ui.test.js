import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';
import { JSDOM } from 'jsdom';

process.env.DOTENV_CONFIG_PATH='/__zilky_reanudar_fixture_no_env__';
process.env.DATABASE_URL='postgresql://fixture:fixture@127.0.0.1:1/isolated';
process.env.JWT_SECRET='fixture-only-reanudar-not-production';
const {pool}=await import('../src/db/connection.js');
pool.query=pool.connect=async()=>{throw Error('NETWORK_DATABASE_FORBIDDEN_IN_TEST');};
const {crearRouterReanudarTiendanube}=await import('../src/routes/tiendanubeReanudar.js');

const read=name=>fs.readFileSync(new URL('../public/'+name,import.meta.url),'utf8');
const flush=async()=>{for(let i=0;i<5;i++)await new Promise(resolve=>setImmediate(resolve));};
const view=(extra={})=>({negocio_id:'n1',store_id:'101',pausada:true,motivo_pausa:'STOCK_REMOTO_CAMBIO_FUERA_DE_COLA',reanudable:true,
  reanudada:false,bloqueos:[],diferencias:[],stock_modificado:false,...extra});

async function server(servicio){
  const app=express();app.use(express.json());
  app.use((req,res,next)=>{if(req.headers['x-user']){req.usuarioId=req.headers['x-user'];req.usuario={id:req.usuarioId,rol:req.headers['x-role']||'administrador'};}next();});
  app.use('/api/tiendanube',crearRouterReanudarTiendanube({servicio}));
  const s=app.listen(0,'127.0.0.1');await new Promise(r=>s.once('listening',r));
  const base='http://127.0.0.1:'+s.address().port;
  return {close:()=>new Promise(r=>s.close(r)),req:async(path,{user='admin',role='administrador',method='GET',body}={})=>{
    const r=await fetch(base+'/api/tiendanube'+path,{method,headers:{'Content-Type':'application/json',...(user?{'x-user':user,'x-role':role}:{})},...(body?{body:JSON.stringify(body)}:{})});
    return {status:r.status,cache:r.headers.get('cache-control'),body:await r.json()};
  }};
}

test('reanudar HTTP exige sesión de administrador y limpia los códigos de bloqueo',async()=>{
  const calls=[];
  const s=await server({revisar:async(...a)=>{calls.push(a);return view();},
    reanudar:async()=>{throw Object.assign(Error('REANUDAR_CON_BLOQUEOS'),{code:'REANUDAR_CON_BLOQUEOS',status:409,bloqueos:['PEDIDO_EN_REVISION','<script>']});}});
  try{
    assert.equal((await s.req('/reanudar?negocio_id=n1',{user:null})).status,401);
    assert.equal((await s.req('/reanudar?negocio_id=n1',{user:'emp',role:'empleado'})).status,403);
    assert.equal(calls.length,0);
    const ok=await s.req('/reanudar?negocio_id=n1');assert.equal(ok.status,200);assert.equal(ok.cache,'no-store');assert.deepEqual(calls[0],['n1','admin']);
    const no=await s.req('/reanudar',{method:'POST',body:{negocio_id:'n1',confirmo:true}});
    assert.equal(no.status,409);assert.equal(no.body.code,'REANUDAR_CON_BLOQUEOS');assert.deepEqual(no.body.bloqueos,['PEDIDO_EN_REVISION']);
  }finally{await s.close();}
});

function browser(respond){
  const dom=new JSDOM('<!doctype html><main id="view"></main>',{url:'https://fixture.test/',runScripts:'outside-only'}),w=dom.window;
  w.eval(read('vendor/purify.min.js'));
  w.eval('(()=>{'+read('tiendanubeReanudar.js').replace(/export (?=(?:async )?function)/g,'')+'\nwindow.mount=tiendanubeReanudarView;})();');
  const el=w.document.getElementById('view'),calls=[];
  const ctx={admin:true,negocio:'n1',valid:()=>true,setHTML:(n,html)=>n.innerHTML=w.DOMPurify.sanitize(html,{USE_PROFILES:{html:true}}),
    api:async(path,opts={})=>{calls.push({path,opts});return respond(path,opts);}};
  return {w,el,calls,mount:()=>w.mount(el,ctx),q:s=>el.querySelector(s)};
}

test('reanudar UI: sin diferencias reanuda con un clic y explica el motivo de la pausa',async()=>{
  const b=browser((path,opts)=>opts.method==='POST'?view({reanudada:true,pausada:false,diferencias_corregidas:0}):view());
  try{
    await b.mount();
    assert.match(b.el.textContent,/sin un pedido que lo explique/);assert.match(b.el.textContent,/Se puede reanudar sin corregir nada/);
    assert.equal(b.q('input[name="corregir_diferencias"]'),null);
    b.q('[data-tn-resume]').click();await flush();
    assert.deepEqual(JSON.parse(b.calls[1].opts.body),{negocio_id:'n1',confirmo:true});
    assert.ok(b.q('[data-tn-resume-done]'));assert.match(b.el.textContent,/Sincronización reanudada/);
  }finally{b.w.close();}
});

test('reanudar UI: con diferencias exige marcar la corrección y muestra los bloqueos',async()=>{
  const diff={producto_id:'p1',nombre:'REMERA STREET',variante:'Único',variant_id:'111',stock_zilky:3,stock_tiendanube:2,esperado_en_tiendanube:3};
  let blocked=false;
  const b=browser((path,opts)=>{
    if(opts.method!=='POST')return view({diferencias:[diff],bloqueos:['DIFERENCIAS_REQUIEREN_CONFIRMACION']});
    if(blocked)throw Object.assign(Error('Todavía hay algo por resolver.'),{code:'REANUDAR_CON_BLOQUEOS',status:409,bloqueos:['PEDIDOS_SIN_PROCESAR']});
    return view({reanudada:true,pausada:false,diferencias_corregidas:1});
  });
  try{
    await b.mount();
    assert.match(b.q('[data-tn-resume-diffs]').textContent,/REMERA STREET/);assert.match(b.el.textContent,/Tiendanube se corrige con el stock de Zilky/);
    b.q('[data-tn-resume]').click();await flush();
    assert.equal(b.calls.length,1,'sin marcar no llama al servidor');assert.match(b.el.textContent,/Marcá la corrección/);
    blocked=true;b.q('input[name="corregir_diferencias"]').checked=true;b.q('[data-tn-resume]').click();await flush();
    assert.deepEqual(JSON.parse(b.calls[1].opts.body),{negocio_id:'n1',confirmo:true,corregir_diferencias:true});
    assert.match(b.q('[data-tn-resume-blockers]').textContent,/pedidos de Tiendanube que Zilky todavía no procesó/);assert.equal(b.q('[data-tn-resume]'),null);
    blocked=false;b.q('[data-tn-resume-refresh]').click();await flush();
    b.q('input[name="corregir_diferencias"]').checked=true;b.q('[data-tn-resume]').click();await flush();
    assert.match(b.el.textContent,/corregir 1 prenda/);
  }finally{b.w.close();}
});
