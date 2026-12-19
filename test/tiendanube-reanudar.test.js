import test from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { PGlite } from '@electric-sql/pglite';
import { crearServicioReanudarTiendanube } from '../src/services/tiendanubeReanudarService.js';

const now=()=>new Date('2026-12-19T18:00:00Z');
const variant=(stock=3)=>({id:111,product_id:11,stock_management:true,stock,inventory_levels:[{id:9,variant_id:111,location_id:'L1',stock}]});

async function fixture({remoteStock=3,orders=null}={}){
  const pg=new PGlite();await pg.waitReady;
  const als=new AsyncLocalStorage(),apiCalls=[],current=()=>als.getStore()||pg;
  const state={remoteStock,orders};
  const db={query:async(sql,params=[])=>current().query(sql,params),
    transaction:fn=>als.getStore()?fn():pg.transaction(tx=>als.run(tx,fn)),prepare(sql){
      let i=0;const converted=sql.replace(/\?/g,()=>'$'+(++i));
      return {get:async(...p)=>(await db.query(converted,p)).rows[0],all:async(...p)=>(await db.query(converted,p)).rows,
        run:async(...p)=>({changes:(await db.query(converted,p)).affectedRows??0})};
    }};
  await pg.exec(`
    CREATE TABLE negocios(id TEXT PRIMARY KEY,organizacion_id TEXT);
    CREATE TABLE usuarios(id TEXT PRIMARY KEY,rol TEXT,activo INT);
    CREATE TABLE usuario_organizacion(usuario_id TEXT,organizacion_id TEXT,rol TEXT,activo INT);
    CREATE TABLE productos(id TEXT PRIMARY KEY,negocio_id TEXT,nombre TEXT,variante TEXT,stock INT);
    CREATE TABLE tiendanube_conexiones(negocio_id TEXT PRIMARY KEY,store_id TEXT,token_cifrado TEXT,pausada BOOLEAN,sync_motivo_pausa TEXT,
      sync_activada_at TIMESTAMPTZ,sync_baseline_at TIMESTAMPTZ,sync_webhooks_at TIMESTAMPTZ,sync_lease_token TEXT,sync_reserva_token TEXT,actualizada_at TIMESTAMPTZ);
    CREATE TABLE tiendanube_variantes(producto_id TEXT,negocio_id TEXT,store_id TEXT,product_id TEXT,variant_id TEXT,
      sync_baseline_at TIMESTAMPTZ,sync_stock_remoto INT,sync_verificar_despues TIMESTAMPTZ);
    CREATE TABLE tiendanube_stock_outbox(producto_id TEXT,negocio_id TEXT,stock_deseado INT,estado TEXT,envio_token TEXT,
      envio_put_iniciado BOOLEAN DEFAULT FALSE,ultimo_error TEXT,proximo_intento TIMESTAMPTZ,actualizado_at TIMESTAMPTZ);
    CREATE TABLE tiendanube_eventos(id INT,store_id TEXT,topic TEXT,recurso_id TEXT,sync_estado TEXT,error TEXT,procesado_at TIMESTAMPTZ);
    CREATE TABLE tiendanube_pedidos(negocio_id TEXT,store_id TEXT,order_id TEXT,pendiente_revision BOOLEAN);
    INSERT INTO negocios VALUES('n1','org1');
    INSERT INTO usuarios VALUES('admin','administrador',1),('emp','empleado',1);
    INSERT INTO usuario_organizacion VALUES('admin','org1','administrador',1),('emp','org1','empleado',1);
    INSERT INTO productos VALUES('p1','n1','REMERA STREET','Único',3);
    INSERT INTO tiendanube_conexiones VALUES('n1','101','TOKEN',TRUE,'STOCK_REMOTO_CAMBIO_FUERA_DE_COLA',
      '2026-12-18T20:25:00Z','2026-12-18T20:26:00Z','2026-12-17T23:16:00Z',NULL,NULL,NULL);
    INSERT INTO tiendanube_variantes VALUES('p1','n1','101','11','111','2026-12-18T20:26:00Z',3,NULL);
    INSERT INTO tiendanube_stock_outbox(producto_id,negocio_id,stock_deseado,estado) VALUES('p1','n1',3,'sincronizado');
    INSERT INTO tiendanube_eventos VALUES(81,'101','product/updated','11','revision_manual','STOCK_REMOTO_CAMBIO_FUERA_DE_COLA',NULL);
  `);
  const service=crearServicioReanudarTiendanube({database:db,now,apiFactory:()=>async(method,path)=>{
    apiCalls.push({method,path});assert.equal(method,'GET');
    assert.match(path,/^\/(?:[a-z0-9/_?=&%-]+)$/i);
    const url=new URL(path,'https://fixture.test');
    if(url.pathname==='/products')return url.searchParams.get('page')==='1'?[{id:99,variants:[{id:999,product_id:99}]},{id:11,variants:[variant(state.remoteStock)]}]:[];
    if(url.pathname==='/orders'){
      assert.equal(url.searchParams.get('created_at_min'),'2026-12-18T20:25:00.000Z');
      if(!state.orders)throw Object.assign(Error('Tiendanube respondió 404'),{status:404});
      return url.searchParams.get('page')==='1'?state.orders:[];
    }
    throw Error('Unexpected remote route');
  }});
  const row=async sql=>(await pg.query(sql)).rows[0];
  return {pg,service,apiCalls,state,row};
}

test('reanudar: Tiendanube volvió al valor esperado, se reanuda sin corregir y se resuelve el aviso',async()=>{
  const f=await fixture();try{
    // An outbound row parked without an uncertain write goes back to the queue.
    await f.pg.exec(`UPDATE tiendanube_stock_outbox SET estado='revision_manual',ultimo_error='VINCULO_INVALIDO'`);
    const view=await f.service.revisar('n1','admin');
    assert.equal(view.pausada,true);assert.equal(view.motivo_pausa,'STOCK_REMOTO_CAMBIO_FUERA_DE_COLA');
    assert.equal(view.reanudable,true);assert.deepEqual(view.bloqueos,[]);assert.deepEqual(view.diferencias,[]);
    assert.equal(view.avisos_a_resolver,1);assert.equal(view.salidas_a_reencolar,1);
    assert.equal((await f.row('SELECT pausada FROM tiendanube_conexiones')).pausada,true,'revisar no escribe');
    // No difference: the order list is not read.
    assert.deepEqual(f.apiCalls.map(c=>new URL(c.path,'https://x.test').pathname),['/products']);
    await assert.rejects(f.service.reanudar('n1',{negocio_id:'n1'},'admin'),{code:'REANUDAR_SIN_CONFIRMACION',status:400});
    const r=await f.service.reanudar('n1',{negocio_id:'n1',confirmo:true},'admin');
    assert.equal(r.reanudada,true);assert.equal(r.diferencias_corregidas,0);assert.equal(r.stock_modificado,false);
    const con=await f.row('SELECT pausada,sync_motivo_pausa FROM tiendanube_conexiones');
    assert.equal(con.pausada,false);assert.equal(con.sync_motivo_pausa,null);
    const ev=await f.row('SELECT sync_estado,error,procesado_at FROM tiendanube_eventos');
    assert.equal(ev.sync_estado,'ignorado');assert.equal(ev.error,'RESUELTO_AL_REANUDAR');assert.ok(ev.procesado_at);
    assert.equal((await f.row('SELECT estado FROM tiendanube_stock_outbox')).estado,'pendiente');
    assert.equal((await f.row('SELECT stock FROM productos WHERE id=\'p1\'')).stock,3);
    assert.equal(f.apiCalls.some(c=>c.method!=='GET'),false);
    const again=await f.service.revisar('n1','admin');
    assert.deepEqual(again.bloqueos,['NO_ESTA_PAUSADA']);assert.equal(again.reanudable,false);
  }finally{await f.pg.close();}
});

test('reanudar: con stock distinto en Tiendanube exige confirmar y corrige Tiendanube con el stock de Zilky',async()=>{
  const f=await fixture({remoteStock:2});try{
    const view=await f.service.revisar('n1','admin');
    assert.equal(view.reanudable,true);assert.deepEqual(view.bloqueos,['DIFERENCIAS_REQUIEREN_CONFIRMACION']);
    assert.deepEqual(view.diferencias.map(d=>[d.nombre,d.stock_zilky,d.stock_tiendanube,d.esperado_en_tiendanube]),[['REMERA STREET',3,2,3]]);
    assert.equal(view.pedidos_sin_registrar,0,'Tiendanube responde 404 cuando no hay pedidos');
    await assert.rejects(f.service.reanudar('n1',{confirmo:true},'admin'),e=>e.code==='REANUDAR_CON_BLOQUEOS'&&e.bloqueos.includes('DIFERENCIAS_REQUIEREN_CONFIRMACION'));
    assert.equal((await f.row('SELECT pausada FROM tiendanube_conexiones')).pausada,true);
    await assert.rejects(f.service.reanudar('n1',{confirmo:true,corregir_diferencias:'si'},'admin'),{code:'REANUDAR_SOLICITUD_INVALIDA'});
    const r=await f.service.reanudar('n1',{confirmo:true,corregir_diferencias:true},'admin');
    assert.equal(r.reanudada,true);assert.equal(r.diferencias_corregidas,1);
    const link=await f.row('SELECT sync_stock_remoto FROM tiendanube_variantes');assert.equal(link.sync_stock_remoto,2);
    const o=await f.row('SELECT estado,stock_deseado FROM tiendanube_stock_outbox');assert.equal(o.estado,'pendiente');assert.equal(o.stock_deseado,3);
    assert.equal((await f.row('SELECT stock FROM productos')).stock,3,'Zilky no cambia');
    assert.equal((await f.row('SELECT pausada FROM tiendanube_conexiones')).pausada,false);
  }finally{await f.pg.close();}
});

test('reanudar: no corrige diferencias si hay pedidos de Tiendanube sin procesar',async()=>{
  const f=await fixture({remoteStock:2,orders:[{id:500,status:'open'},{id:501,status:'cancelled'}]});try{
    const view=await f.service.revisar('n1','admin');
    assert.equal(view.reanudable,false);assert.ok(view.bloqueos.includes('PEDIDOS_SIN_PROCESAR'));assert.equal(view.pedidos_sin_registrar,1);
    await assert.rejects(f.service.reanudar('n1',{confirmo:true,corregir_diferencias:true},'admin'),{code:'REANUDAR_CON_BLOQUEOS'});
    await f.pg.exec(`INSERT INTO tiendanube_pedidos VALUES('n1','101','500',FALSE)`);
    const ok=await f.service.revisar('n1','admin');
    assert.equal(ok.reanudable,true);assert.equal(ok.pedidos_sin_registrar,0);
    await f.pg.exec(`INSERT INTO tiendanube_eventos VALUES(90,'101','order/created','502','pendiente',NULL,NULL)`);
    assert.ok((await f.service.revisar('n1','admin')).bloqueos.includes('PEDIDOS_SIN_PROCESAR'),'un pedido en cola explica la diferencia');
  }finally{await f.pg.close();}
});

test('reanudar: bloquea envíos inciertos, pedidos en revisión, operaciones en curso, permisos y conexiones nunca activadas',async()=>{
  const cases=[
    [`UPDATE tiendanube_stock_outbox SET envio_token='t',estado='revision_manual'`,'ENVIO_DE_STOCK_INCIERTO'],
    [`UPDATE tiendanube_stock_outbox SET envio_put_iniciado=TRUE`,'ENVIO_DE_STOCK_INCIERTO'],
    [`INSERT INTO tiendanube_eventos VALUES(91,'101','order/paid','600','revision_manual','STOCK_LOCAL_INSUFICIENTE',NULL)`,'PEDIDO_EN_REVISION'],
    [`INSERT INTO tiendanube_pedidos VALUES('n1','101','601',TRUE)`,'PEDIDO_EN_REVISION'],
    [`UPDATE tiendanube_conexiones SET sync_lease_token='lease'`,'OPERACION_EN_CURSO'],
    [`UPDATE tiendanube_conexiones SET sync_activada_at=NULL`,'NUNCA_ACTIVADA'],
    [`UPDATE tiendanube_variantes SET sync_baseline_at=NULL`,'VARIANTE_SIN_PUNTO_DE_PARTIDA'],
    [`UPDATE productos SET stock=NULL`,'STOCK_LOCAL_SIN_CONTROL'],
  ];
  for(const [sql,code] of cases){
    const f=await fixture();try{
      await f.pg.exec(sql);
      const view=await f.service.revisar('n1','admin');
      assert.equal(view.reanudable,false,code);assert.ok(view.bloqueos.includes(code),`${code}: ${view.bloqueos}`);
      await assert.rejects(f.service.reanudar('n1',{confirmo:true,corregir_diferencias:true},'admin'),{code:'REANUDAR_CON_BLOQUEOS'});
      assert.equal((await f.row('SELECT pausada FROM tiendanube_conexiones')).pausada,true,code);
    }finally{await f.pg.close();}
  }
  const f=await fixture();try{
    await assert.rejects(f.service.revisar('n1','emp'),{code:'REANUDAR_SIN_PERMISO',status:403});
    await assert.rejects(f.service.reanudar('n1',{confirmo:true,extra:1},'admin'),{code:'REANUDAR_SOLICITUD_INVALIDA'});
    await assert.rejects(f.service.reanudar('n1',{confirmo:true,negocio_id:'n2'},'admin'),{code:'REANUDAR_SOLICITUD_INVALIDA'});
  }finally{await f.pg.close();}
});
