import test from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { PGlite } from '@electric-sql/pglite';
import { crearServicioAltaTiendanube, datosAlta } from '../src/services/tiendanubeAltaService.js';
import { tiendanubeAltasSchema } from '../src/db/tiendanubeAltasSchema.js';

const now=()=>new Date('2026-12-19T18:00:00Z');
const lvl=(id,stock)=>[{id:1,variant_id:id,location_id:'L1',stock}];

async function fixture({remote={}}={}){
  const pg=new PGlite();await pg.waitReady;
  const als=new AsyncLocalStorage(),current=()=>als.getStore()||pg,calls=[],logs=[];
  const db={query:async(sql,params=[])=>current().query(sql,params),
    transaction:fn=>als.getStore()?fn():pg.transaction(tx=>als.run(tx,fn)),prepare(sql){
      let i=0;const converted=sql.replace(/\?/g,()=>'$'+(++i));
      return {get:async(...p)=>(await db.query(converted,p)).rows[0],all:async(...p)=>(await db.query(converted,p)).rows,
        run:async(...p)=>({changes:(await db.query(converted,p)).affectedRows??0})};
    }};
  await pg.exec(`
    CREATE TABLE negocios(id TEXT PRIMARY KEY);
    CREATE TABLE productos(id TEXT PRIMARY KEY,negocio_id TEXT,nombre TEXT,sku TEXT,stock INT,precio_financiado_centavos INT,foto_url TEXT,created_at TEXT);
    CREATE TABLE tienda_productos(producto_id TEXT,negocio_id TEXT,nombre TEXT,descripcion TEXT,categoria TEXT,talle TEXT,color TEXT);
    CREATE TABLE tiendanube_conexiones(negocio_id TEXT PRIMARY KEY,store_id TEXT,token_cifrado TEXT,pausada BOOLEAN,sync_activada_at TIMESTAMPTZ,
      sync_baseline_at TIMESTAMPTZ,sync_webhooks_at TIMESTAMPTZ,sync_lease_token TEXT,sync_reserva_token TEXT);
    CREATE TABLE tiendanube_variantes(producto_id TEXT PRIMARY KEY,negocio_id TEXT,store_id TEXT,product_id TEXT,variant_id TEXT,
      vinculada_at TIMESTAMPTZ DEFAULT NOW(),sync_baseline_at TIMESTAMPTZ,sync_stock_remoto INT,UNIQUE(store_id,variant_id));
    CREATE TABLE tiendanube_stock_outbox(producto_id TEXT PRIMARY KEY,negocio_id TEXT,stock_deseado INT,estado TEXT DEFAULT 'pendiente',
      ultimo_error TEXT,proximo_intento TIMESTAMPTZ DEFAULT NOW(),actualizado_at TIMESTAMPTZ DEFAULT NOW());
    INSERT INTO negocios VALUES('n1');
    INSERT INTO tiendanube_conexiones VALUES('n1','101','TOKEN',FALSE,'2026-12-18T20:25:00Z','2026-12-18T20:26:00Z','2026-12-17T23:16:00Z',NULL,NULL);
    INSERT INTO productos VALUES('p1','n1','REMERA NUEVA','NEW-001',2,4900000,'https://cdn.test/foto.jpg','2026-12-19 10:00');
    INSERT INTO tienda_productos VALUES('p1','n1','REMERA NUEVA','Algodón','Remera','M','Negro');
    INSERT INTO productos VALUES('iph','n1','iphone 13',NULL,NULL,0,NULL,'2026-12-01');
  `);
  await pg.exec(tiendanubeAltasSchema.replace(/REFERENCES \w+\(id\)/g,''));
  let nextId=900;
  const service=crearServicioAltaTiendanube({db,now,log:(...a)=>logs.push(a.join(' ')),apiFactory:()=>async(method,path,body)=>{
    calls.push({method,path,body});
    assert.match(path,/^\/(?:[a-z0-9/_?=&%-]+)$/i);
    if(remote.fail)throw Object.assign(Error('x'),{status:remote.fail});
    const url=new URL(path,'https://x.test');
    if(method==='GET'&&url.pathname.startsWith('/products/sku/')){
      const sku=decodeURIComponent(url.pathname.slice(14));
      if(remote.bySku?.[sku])return structuredClone(remote.bySku[sku]);
      throw Object.assign(Error('404'),{status:404});
    }
    if(method==='GET'&&url.pathname==='/categories')return [{id:42675284,name:{es:'Remera'}},{id:1,name:{es:'Buzo'}}];
    if(method==='GET'&&url.pathname==='/products/500')return structuredClone(remote.product500);
    if(method==='POST'&&url.pathname==='/products'){
      const id=++nextId,vid=id*10;
      return {id,variants:[{id:vid,product_id:id,sku:body.variants[0].sku,stock_management:true,stock:body.variants[0].stock,inventory_levels:lvl(vid,body.variants[0].stock)}]};
    }
    if(method==='POST'&&url.pathname==='/products/500/variants')return {id:5009,product_id:500,sku:body.sku,stock_management:true,stock:body.stock,inventory_levels:lvl(5009,body.stock)};
    if(method==='POST'&&/^\/products\/\d+\/images$/.test(url.pathname)){if(remote.imageFail)throw Object.assign(Error('img'),{status:422});return {id:1};}
    throw Error('Unexpected '+method+' '+path);
  }});
  const rows=async sql=>(await pg.query(sql)).rows;
  return {pg,service,calls,logs,rows,remote};
}

test('alta: una prenda nueva se crea oculta en Tiendanube con talle, color, precio y categoría, y queda vinculada',async()=>{
  const f=await fixture();try{
    const pend=await f.service.pendientes('n1');
    assert.deepEqual(pend.map(p=>[p.producto_id,p.faltan]),[['p1',[]]],'el iphone sin ficha web no es una prenda');
    const r=await f.service.procesar('n1',{max:5});
    assert.equal(r.procesadas.length,1);assert.equal(r.procesadas[0].accion,'producto_creado');
    const post=f.calls.find(c=>c.method==='POST'&&c.path==='/products').body;
    assert.equal(post.published,false);assert.deepEqual(post.attributes,[{es:'Color'},{es:'Talle'}]);assert.deepEqual(post.categories,[42675284]);
    assert.deepEqual(post.variants,[{values:[{es:'Negro'},{es:'M'}],price:'49000.00',stock:2,sku:'NEW-001'}]);
    assert.deepEqual(f.calls.find(c=>c.path.endsWith('/images')).body,{src:'https://cdn.test/foto.jpg'});
    const [link]=await f.rows('SELECT product_id,variant_id,sync_stock_remoto,sync_baseline_at FROM tiendanube_variantes');
    assert.equal(link.product_id,'901');assert.equal(link.variant_id,'9010');assert.equal(link.sync_stock_remoto,2);assert.ok(link.sync_baseline_at);
    const [o]=await f.rows('SELECT stock_deseado,estado FROM tiendanube_stock_outbox');assert.equal(o.stock_deseado,2);assert.equal(o.estado,'sincronizado');
    assert.equal((await f.rows('SELECT stock FROM productos WHERE id=\'p1\''))[0].stock,2);
    assert.deepEqual(await f.service.pendientes('n1'),[]);
    f.calls.length=0;await f.service.procesar('n1',{max:5});assert.equal(f.calls.length,0,'nada más que crear');
  }finally{await f.pg.close();}
});

test('alta: si ya hay una prenda con el mismo nombre vinculada, agrega el talle/color respetando el orden de atributos',async()=>{
  const f=await fixture();try{
    await f.pg.exec(`INSERT INTO productos VALUES('p0','n1','REMERA NUEVA','NEW-000',1,4900000,NULL,'2026-12-01');
      INSERT INTO tienda_productos VALUES('p0','n1','REMERA NUEVA','','Remera','S','Negro');
      INSERT INTO tiendanube_variantes(producto_id,negocio_id,store_id,product_id,variant_id,sync_baseline_at,sync_stock_remoto) VALUES('p0','n1','101','500','5001',NOW(),1);`);
    f.remote.product500={id:500,attributes:[{es:'Talle'},{es:'Color'}],variants:[{id:5001,values:[{es:'S'},{es:'Negro'}]}]};
    const r=await f.service.procesar('n1');
    assert.equal(r.procesadas[0].accion,'variante_agregada');
    assert.deepEqual(f.calls.find(c=>c.method==='POST').body,{values:[{es:'M'},{es:'Negro'}],price:'49000.00',stock:2,sku:'NEW-001'});
    assert.equal(f.calls.some(c=>c.path==='/products'&&c.method==='POST'),false);
    assert.deepEqual((await f.rows("SELECT product_id,variant_id FROM tiendanube_variantes WHERE producto_id='p1'"))[0],{product_id:'500',variant_id:'5009'});
    // The same size/color twice is refused instead of duplicated.
    await f.pg.exec(`DELETE FROM tiendanube_variantes WHERE producto_id='p1';DELETE FROM tiendanube_stock_outbox;`);
    f.remote.product500.variants.push({id:5009,values:[{es:'M'},{es:'negro'}]});
    const again=await f.service.procesar('n1',{forzar:true});
    assert.equal(again.procesadas[0].codigo,'TALLE_COLOR_YA_EXISTE_EN_TIENDANUBE');
  }finally{await f.pg.close();}
});

test('alta: un SKU que ya existe en Tiendanube se vincula sin crear otra vez (reintento seguro)',async()=>{
  const f=await fixture({remote:{bySku:{'NEW-001':{id:777,variants:[{id:7771,product_id:777,sku:'NEW-001',stock_management:true,stock:1,inventory_levels:lvl(7771,1)}]}}}});
  try{
    const r=await f.service.procesar('n1');
    assert.equal(r.procesadas[0].accion,'vinculada_existente');assert.equal(f.calls.some(c=>c.method==='POST'),false);
    const [link]=await f.rows('SELECT variant_id,sync_stock_remoto FROM tiendanube_variantes');assert.deepEqual(link,{variant_id:'7771',sync_stock_remoto:1});
    const [o]=await f.rows('SELECT stock_deseado,estado FROM tiendanube_stock_outbox');assert.deepEqual(o,{stock_deseado:2,estado:'pendiente'},'la cola lleva Tiendanube al stock de Zilky');
  }finally{await f.pg.close();}
});

test('alta: faltan datos, errores con espera, conexión pausada y SKU ya vinculado',async()=>{
  const f=await fixture({remote:{fail:503}});try{
    await f.pg.exec(`INSERT INTO productos VALUES('p2','n1','BUZO SIN SKU','',1,5000000,NULL,'2026-12-19 11:00');
      INSERT INTO tienda_productos VALUES('p2','n1','BUZO SIN SKU','','Buzo','L','Gris');`);
    const pend=await f.service.pendientes('n1');
    assert.deepEqual(pend.find(p=>p.producto_id==='p2').faltan,['SIN_SKU']);
    const r=await f.service.procesar('n1',{max:5});
    assert.deepEqual(r.procesadas.map(x=>[x.producto_id,x.codigo]),[['p1','TIENDANUBE_503']]);
    const [a]=await f.rows('SELECT error,intentos,proximo_intento FROM tiendanube_altas');
    assert.equal(a.error,'TIENDANUBE_503');assert.equal(a.intentos,1);assert.equal(a.proximo_intento.toISOString(),'2026-12-19T18:10:00.000Z');
    f.calls.length=0;await f.service.procesar('n1');assert.equal(f.calls.length,0,'espera antes de reintentar');
    await f.service.procesar('n1',{forzar:true});assert.equal(f.calls.length,1,'Crear ahora no espera');
    assert.equal((await f.rows('SELECT intentos FROM tiendanube_altas'))[0].intentos,2);
    assert.equal((await f.rows('SELECT COUNT(*)::int AS n FROM tiendanube_variantes'))[0].n,0);
    await f.pg.exec('UPDATE tiendanube_conexiones SET pausada=TRUE');f.calls.length=0;
    assert.deepEqual(await f.service.procesar('n1',{forzar:true}),{procesadas:[]});assert.equal(f.calls.length,0);
  }finally{await f.pg.close();}
  const g=await fixture({remote:{bySku:{'NEW-001':{id:777,variants:[{id:7771,product_id:777,sku:'NEW-001',stock_management:true,stock:1,inventory_levels:lvl(7771,1)}]}}}});
  try{
    await g.pg.exec(`INSERT INTO productos VALUES('px','n1','OTRA','X',1,1,NULL,'2026-01-01');
      INSERT INTO tiendanube_variantes(producto_id,negocio_id,store_id,product_id,variant_id) VALUES('px','n1','101','777','7771');`);
    const r=await g.service.procesar('n1');assert.equal(r.procesadas[0].codigo,'SKU_REMOTO_YA_VINCULADO');
  }finally{await g.pg.close();}
  assert.deepEqual(datosAlta({sku:'A',stock:0,precio_financiado_centavos:100,talle:'S',color:'Negro',nombre:'X'}),[]);
});
