import { clienteTiendanube, descifrarToken, validarIdExterno } from '../lib/tiendanube.js';
import { stockRemotoVerificado } from './tiendanubeSyncService.js';

const fail=(code,status=409,extra={})=>Object.assign(new Error(code),{code,status,...extra});
const POR_PAGINA_PRODUCTOS=200,POR_PAGINA_PEDIDOS=100,MAX_PAGINAS=10,MAX_LLAMADAS=30,MAX_MS=25000;
const ORDER_PREFIX='order/';
const finito=v=>Number.isSafeInteger(v)&&v>=0;
const iso=v=>v!=null&&Number.isFinite(new Date(v).valueOf())?new Date(v).toISOString():null;
const texto=v=>typeof v==='string'?v.slice(0,300):'';
const unique=rows=>[...new Set(rows)].sort();

/**
 * Resume a paused, already activated connection, only after a fresh check.
 *
 * Resuming is safe when Tiendanube still holds the stock the engine last
 * confirmed for every linked variant (sync_stock_remoto). Then nothing moved
 * outside the queue, and the pause can be lifted: product/updated notices in
 * manual review are acknowledged (they asked for this same re-read) and
 * outbox rows parked without an uncertain write go back to the queue.
 *
 * When Tiendanube differs, Zilky is the source of truth: with explicit
 * confirmation, the observed remote stock becomes the new baseline and the
 * queue pushes Zilky's stock back. This is refused while any Tiendanube order
 * after the activation cutoff is not recorded, because an unprocessed order
 * would explain the difference and must discount Zilky instead.
 *
 * Never resumes over an uncertain write, an order under manual review, a
 * lease or a central reservation. Never edits local stock, prices or money.
 */
export function crearServicioReanudarTiendanube({database,
  apiFactory=con=>clienteTiendanube({tiendaId:con.store_id,accessToken:descifrarToken(con.token_cifrado),contactEmail:'zilkyindumentaria@gmail.com'}),
  now=()=>new Date(),clock=Date.now}={}){
  let currentDb=database;
  const obtenerDb=async()=>currentDb||(currentDb=(await import('../db/connection.js')).db);

  async function autorizar(db,n,actor){
    if(typeof n!=='string'||!/^[A-Za-z0-9_-]{1,200}$/.test(n)||typeof actor!=='string'||!actor)throw fail('REANUDAR_IDENTIFICADOR_INVALIDO',400);
    const row=await db.prepare(`SELECT n.id FROM negocios n
      JOIN usuario_organizacion uo ON uo.organizacion_id=n.organizacion_id
      JOIN usuarios u ON u.id=uo.usuario_id
      WHERE n.id=? AND uo.usuario_id=? AND uo.activo=1 AND uo.rol='administrador'
        AND u.activo=1 AND u.rol='administrador'`).get(n,actor);
    if(!row)throw fail('REANUDAR_SIN_PERMISO',403);
  }

  async function evaluar(n,actor,{aplicar=false,corregir=false}={}){
    const db=await obtenerDb();
    return db.transaction(async()=>{
      await autorizar(db,n,actor);
      const first=await db.prepare('SELECT store_id FROM tiendanube_conexiones WHERE negocio_id=?').get(n);
      if(!first)throw fail('REANUDAR_SIN_CONEXION');
      const store=validarIdExterno(first.store_id);
      // Same lock order as the worker and the baseline: no tick can run
      // between this check and the resume.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`tiendanube:privacidad:${store}`]);
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`tiendanube-sync:${n}`]);
      const con=await db.prepare('SELECT * FROM tiendanube_conexiones WHERE negocio_id=? FOR UPDATE').get(n);
      if(!con||String(con.store_id)!==store)throw fail('REANUDAR_CONEXION_CAMBIO');
      const base={negocio_id:n,store_id:store,pausada:con.pausada===true,motivo_pausa:texto(con.sync_motivo_pausa)||null};
      if(con.pausada!==true)return {...base,reanudable:false,reanudada:false,bloqueos:['NO_ESTA_PAUSADA'],diferencias:[],stock_modificado:false};
      const bloqueos=[];
      if(!iso(con.sync_activada_at)||!con.sync_baseline_at)bloqueos.push('NUNCA_ACTIVADA');
      if(!con.sync_webhooks_at)bloqueos.push('WEBHOOKS_NO_VERIFICADOS');
      if(con.sync_lease_token||con.sync_reserva_token)bloqueos.push('OPERACION_EN_CURSO');
      if(bloqueos.length)return {...base,reanudable:false,reanudada:false,bloqueos,diferencias:[],stock_modificado:false};

      const links=await db.prepare(`SELECT v.producto_id,v.store_id,v.product_id,v.variant_id,v.sync_baseline_at,v.sync_stock_remoto,
        p.nombre,p.variante,p.stock FROM tiendanube_variantes v JOIN productos p ON p.id=v.producto_id AND p.negocio_id=v.negocio_id
        WHERE v.negocio_id=? ORDER BY v.producto_id FOR UPDATE OF v,p`).all(n);
      const outbox=await db.prepare(`SELECT producto_id,estado,envio_token,envio_put_iniciado,ultimo_error
        FROM tiendanube_stock_outbox WHERE negocio_id=? ORDER BY producto_id FOR UPDATE`).all(n);
      const eventos=await db.prepare(`SELECT id,topic,recurso_id,sync_estado,error FROM tiendanube_eventos
        WHERE store_id=? AND procesado_at IS NULL AND sync_estado<>'ignorado' ORDER BY id FOR UPDATE`).all(store);
      const pedidosRevision=await db.prepare('SELECT order_id FROM tiendanube_pedidos WHERE negocio_id=? AND store_id=? AND pendiente_revision=TRUE').all(n,store);
      if(!links.length)bloqueos.push('SIN_VARIANTES_VINCULADAS');
      if(links.some(l=>String(l.store_id)!==store))bloqueos.push('VINCULO_DE_OTRA_TIENDA');
      if(links.some(l=>!l.sync_baseline_at||!finito(l.sync_stock_remoto)))bloqueos.push('VARIANTE_SIN_PUNTO_DE_PARTIDA');
      if(links.some(l=>!finito(l.stock)))bloqueos.push('STOCK_LOCAL_SIN_CONTROL');
      if(outbox.some(o=>o.envio_token||o.envio_put_iniciado))bloqueos.push('ENVIO_DE_STOCK_INCIERTO');
      if(eventos.some(e=>e.topic.startsWith(ORDER_PREFIX)&&e.sync_estado==='revision_manual')||pedidosRevision.length)bloqueos.push('PEDIDO_EN_REVISION');
      if(eventos.some(e=>!e.topic.startsWith(ORDER_PREFIX)&&e.topic!=='product/updated'&&e.sync_estado==='revision_manual'))bloqueos.push('AVISO_EN_REVISION');
      if(bloqueos.length)return {...base,reanudable:false,reanudada:false,bloqueos:unique(bloqueos),diferencias:[],stock_modificado:false};

      const api=apiFactory(con),started=clock();let calls=0;
      const get=async path=>{
        if(++calls>MAX_LLAMADAS||clock()-started>MAX_MS)throw fail('REANUDAR_LIMITE_LECTURA',503);
        try{return await api('GET',path);}catch(e){
          // Tiendanube answers 404 for a list page past the end (also page 1).
          if(e?.status===404&&/^\/(?:products|orders)\?/.test(path))return [];
          console.error('[tiendanube-reanudar] lectura fallida:',e?.status||'',String(path).split('?')[0]);
          throw fail(e?.status===401||e?.status===403?'REANUDAR_ACCESO_REVOCADO':'REANUDAR_LECTURA_FALLIDA',502);
        }
      };
      const wanted=new Set(links.map(l=>validarIdExterno(l.product_id))),products=new Map();
      for(let page=1;page<=MAX_PAGINAS;page++){
        const rows=await get(`/products?page=${page}&per_page=${POR_PAGINA_PRODUCTOS}&fields=id%2Cvariants`);
        if(!Array.isArray(rows)||rows.length>POR_PAGINA_PRODUCTOS)throw fail('REANUDAR_RESPUESTA_INVALIDA',502);
        for(const raw of rows){const id=validarIdExterno(raw?.id);if(wanted.has(id))products.set(id,raw);}
        if(rows.length<POR_PAGINA_PRODUCTOS||[...wanted].every(id=>products.has(id)))break;
      }
      const diferencias=[];
      for(const l of links){
        const raw=products.get(String(l.product_id));
        const v=Array.isArray(raw?.variants)?raw.variants.filter(x=>String(x?.id)===String(l.variant_id)):[];
        if(v.length!==1){bloqueos.push('VARIANTE_REMOTA_NO_ENCONTRADA');continue;}
        let remoto;
        try{remoto=stockRemotoVerificado({product_id:raw.id,...v[0]},l);}catch(e){bloqueos.push(e?.code||'STOCK_REMOTO_NO_VERIFICABLE');continue;}
        if(remoto!==l.sync_stock_remoto)diferencias.push({producto_id:l.producto_id,nombre:texto(l.nombre),variante:texto(l.variante),
          variant_id:String(l.variant_id),stock_zilky:l.stock,stock_tiendanube:remoto,esperado_en_tiendanube:l.sync_stock_remoto});
      }
      // Orders since the cutoff that Zilky never recorded could explain a
      // difference. They must be processed, not overwritten.
      let pedidosSinRegistrar=0;
      if(diferencias.length){
        const desde=iso(con.sync_activada_at),seen=new Set();let completo=false;
        for(let page=1;page<=MAX_PAGINAS;page++){
          const q=new URLSearchParams({page:String(page),per_page:String(POR_PAGINA_PEDIDOS),status:'any',created_at_min:desde,fields:'id,status'});
          const rows=await get('/orders?'+q.toString().replace(/\./g,'%2E'));
          if(!Array.isArray(rows)||rows.length>POR_PAGINA_PEDIDOS)throw fail('REANUDAR_RESPUESTA_INVALIDA',502);
          for(const o of rows){if(o?.status!=='cancelled')seen.add(validarIdExterno(o?.id));}
          if(rows.length<POR_PAGINA_PEDIDOS){completo=true;break;}
        }
        if(!completo)bloqueos.push('DEMASIADOS_PEDIDOS_PARA_VERIFICAR');
        const ids=[...seen];
        const registrados=ids.length?await db.prepare('SELECT order_id FROM tiendanube_pedidos WHERE store_id=? AND order_id=ANY(?::text[])').all(store,ids):[];
        const ok=new Set(registrados.map(r=>String(r.order_id)));
        pedidosSinRegistrar=ids.filter(id=>!ok.has(id)).length;
        if(pedidosSinRegistrar||eventos.some(e=>e.topic.startsWith(ORDER_PREFIX)))bloqueos.push('PEDIDOS_SIN_PROCESAR');
        if(!corregir)bloqueos.push('DIFERENCIAS_REQUIEREN_CONFIRMACION');
      }
      const duros=unique(bloqueos).filter(c=>c!=='DIFERENCIAS_REQUIEREN_CONFIRMACION');
      const reanudable=duros.length===0;
      const resumen={...base,reanudable,reanudada:false,bloqueos:unique(bloqueos),diferencias,pedidos_sin_registrar:pedidosSinRegistrar,
        avisos_a_resolver:eventos.filter(e=>e.topic==='product/updated'&&e.sync_estado==='revision_manual').length,
        salidas_a_reencolar:outbox.filter(o=>o.estado==='revision_manual').length,stock_modificado:false};
      if(!aplicar||!reanudable||(diferencias.length&&!corregir))return resumen;

      const ahora=iso(now());
      for(const d of diferencias){
        const r=await db.prepare(`UPDATE tiendanube_variantes SET sync_stock_remoto=?,sync_verificar_despues=NULL
          WHERE producto_id=? AND negocio_id=? AND store_id=? AND variant_id=?`).run(d.stock_tiendanube,d.producto_id,n,store,d.variant_id);
        if(Number(r?.changes)!==1)throw fail('REANUDAR_VINCULO_CAMBIO');
        // Queue Zilky's stock: the worker sends (Zilky - Tiendanube) as a variation.
        await db.prepare(`UPDATE tiendanube_stock_outbox SET estado='pendiente',stock_deseado=?,ultimo_error=NULL,proximo_intento=NOW(),actualizado_at=NOW()
          WHERE producto_id=? AND negocio_id=? AND envio_token IS NULL`).run(d.stock_zilky,d.producto_id,n);
      }
      await db.prepare(`UPDATE tiendanube_stock_outbox SET estado='pendiente',ultimo_error=NULL,proximo_intento=NOW(),actualizado_at=NOW()
        WHERE negocio_id=? AND estado='revision_manual' AND envio_token IS NULL AND envio_put_iniciado=FALSE`).run(n);
      await db.prepare(`UPDATE tiendanube_eventos SET sync_estado='ignorado',error='RESUELTO_AL_REANUDAR',procesado_at=NOW()
        WHERE store_id=? AND procesado_at IS NULL AND topic='product/updated' AND sync_estado='revision_manual'`).run(store);
      const r=await db.prepare(`UPDATE tiendanube_conexiones SET pausada=FALSE,sync_motivo_pausa=NULL,actualizada_at=NOW()
        WHERE negocio_id=? AND store_id=? AND pausada=TRUE AND sync_lease_token IS NULL AND sync_reserva_token IS NULL`).run(n,store);
      if(Number(r?.changes)!==1)throw fail('REANUDAR_CONEXION_CAMBIO');
      return {...resumen,reanudada:true,pausada:false,reanudada_at:ahora,diferencias_corregidas:diferencias.length,
        bloqueos:[],stock_modificado:false};
    });
  }

  async function revisar(n,actor){return evaluar(n,actor);}
  async function reanudar(n,input,actor){
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['negocio_id','confirmo','corregir_diferencias'].includes(k))
      ||(input.negocio_id!==undefined&&input.negocio_id!==n))throw fail('REANUDAR_SOLICITUD_INVALIDA',400);
    if(input.confirmo!==true)throw fail('REANUDAR_SIN_CONFIRMACION',400);
    if(input.corregir_diferencias!==undefined&&typeof input.corregir_diferencias!=='boolean')throw fail('REANUDAR_SOLICITUD_INVALIDA',400);
    const result=await evaluar(n,actor,{aplicar:true,corregir:input.corregir_diferencias===true});
    if(!result.reanudada)throw fail('REANUDAR_CON_BLOQUEOS',409,{bloqueos:result.bloqueos});
    return result;
  }
  return {revisar,reanudar};
}

export const reanudarTiendanube=crearServicioReanudarTiendanube();
