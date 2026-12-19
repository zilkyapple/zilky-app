import { clienteTiendanube, descifrarToken, validarIdExterno, centavosAPesos } from '../lib/tiendanube.js';
import { stockRemotoVerificado } from './tiendanubeSyncService.js';

// Creates in Tiendanube the Zilky garments that are not linked yet, and links
// them with a known starting point. A garment qualifies when it has SKU, stock,
// a 30-day price and a web listing with size and color (tienda_productos):
// that excludes non-clothing rows such as phones.
//
// - Same SKU already in Tiendanube and unlinked: link it (a retry after an
//   interrupted creation lands here, so creating is never repeated).
// - A sibling with the same name is linked: add a variant to that product.
// - Otherwise: create a hidden product (published=false).
//
// It runs under the same lock as the worker and only for an active
// connection. The created stock is Zilky's stock, so the baseline equals the
// remote stock the API reports back. It never edits Zilky stock or prices.
const fail=(code,extra={})=>Object.assign(new Error(code),{code,...extra});
const finito=v=>Number.isSafeInteger(v)&&v>=0;
const texto=v=>typeof v==='string'?v.trim().slice(0,250):'';
const normalizar=v=>texto(v).normalize('NFKC').toLocaleLowerCase('es-AR');
const idioma=v=>typeof v==='string'?v:(v?.es||v?.en||v?.pt||'');
const BACKOFF_MS=10*60*1000,MAX_BACKOFF_MS=24*60*60*1000;
const activa=c=>!!c&&c.pausada===false&&!!c.sync_activada_at&&!!c.sync_baseline_at&&!!c.sync_webhooks_at&&!c.sync_lease_token&&!c.sync_reserva_token;
const ruta=value=>encodeURIComponent(value).replace(/\./g,'%2E').replace(/[!'()*~]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());

// Local data is checked before any remote call; these codes need a fix in Zilky.
export function datosAlta(p){
  const faltan=[];
  if(!texto(p?.sku))faltan.push('SIN_SKU');
  if(!finito(p?.stock))faltan.push('SIN_STOCK');
  if(!Number.isSafeInteger(p?.precio_financiado_centavos)||p.precio_financiado_centavos<=0)faltan.push('SIN_PRECIO');
  if(!texto(p?.talle)||!texto(p?.color))faltan.push('SIN_TALLE_O_COLOR');
  if(!texto(p?.nombre))faltan.push('SIN_NOMBRE');
  return faltan;
}

export function crearServicioAltaTiendanube({db,
  apiFactory=con=>clienteTiendanube({tiendaId:con.store_id,accessToken:descifrarToken(con.token_cifrado),contactEmail:'zilkyindumentaria@gmail.com'}),
  now=()=>new Date(),log=(...a)=>console.warn(...a)}={}){
  if(!db?.transaction||!db?.prepare||!db?.query)throw new Error('Falta adaptador PostgreSQL');
  const iso=()=>new Date(now()).toISOString();

  // Qualifying, unlinked garments of an active connection, oldest first.
  const candidatosSql=`SELECT p.id,p.nombre,p.sku,p.stock,p.precio_financiado_centavos,p.foto_url,
      tp.nombre AS nombre_web,tp.descripcion,tp.categoria,tp.talle,tp.color,a.error,a.intentos,a.proximo_intento
    FROM productos p JOIN tienda_productos tp ON tp.producto_id=p.id AND tp.negocio_id=p.negocio_id
    LEFT JOIN tiendanube_variantes v ON v.producto_id=p.id
    LEFT JOIN tiendanube_altas a ON a.producto_id=p.id
    WHERE p.negocio_id=? AND v.producto_id IS NULL`;

  async function pendientes(n){
    const rows=await db.prepare(candidatosSql+' ORDER BY p.created_at,p.id LIMIT 200').all(n);
    return rows.map(r=>({producto_id:r.id,nombre:texto(r.nombre_web)||texto(r.nombre),talle:texto(r.talle),color:texto(r.color),
      faltan:datosAlta({...r,nombre:r.nombre_web||r.nombre}),error:r.error||null,intentos:r.intentos||0,proximo_intento:r.proximo_intento||null}));
  }

  async function registrarError(n,producto,codigo,intentos){
    const espera=Math.min(MAX_BACKOFF_MS,BACKOFF_MS*2**Math.min(intentos,8));
    await db.prepare(`INSERT INTO tiendanube_altas(producto_id,negocio_id,error,intentos,proximo_intento,actualizado_at)
      VALUES(?,?,?,1,?,NOW()) ON CONFLICT(producto_id) DO UPDATE SET error=EXCLUDED.error,intentos=tiendanube_altas.intentos+1,
      proximo_intento=EXCLUDED.proximo_intento,actualizado_at=NOW()`).run(producto,n,codigo,new Date(new Date(now()).valueOf()+espera).toISOString());
  }

  async function vincular(con,p,product_id,variante){
    const remoto=stockRemotoVerificado(variante,{product_id,variant_id:variante.id});
    if(texto(variante.sku)!==texto(p.sku))throw fail('SKU_REMOTO_DISTINTO');
    const ahora=iso();
    await db.prepare(`INSERT INTO tiendanube_variantes(producto_id,negocio_id,store_id,product_id,variant_id,sync_baseline_at,sync_stock_remoto)
      VALUES(?,?,?,?,?,?,?)`).run(p.id,con.negocio_id,con.store_id,String(product_id),String(variante.id),ahora,remoto);
    // Equal stock needs no write; otherwise the queue sends (Zilky - Tiendanube).
    await db.prepare(`INSERT INTO tiendanube_stock_outbox(producto_id,negocio_id,stock_deseado,estado) VALUES(?,?,?,?)
      ON CONFLICT(producto_id) DO UPDATE SET stock_deseado=EXCLUDED.stock_deseado,estado=EXCLUDED.estado,ultimo_error=NULL,
      proximo_intento=NOW(),actualizado_at=NOW()`).run(p.id,con.negocio_id,p.stock,remoto===p.stock?'sincronizado':'pendiente');
    await db.prepare('DELETE FROM tiendanube_altas WHERE producto_id=?').run(p.id);
    return {producto_id:p.id,product_id:String(product_id),variant_id:String(variante.id),stock_tiendanube:remoto};
  }

  async function altaUna(con,p,api){
    const nombre=texto(p.nombre_web)||texto(p.nombre),color=texto(p.color),talle=texto(p.talle),sku=texto(p.sku);
    const precio=centavosAPesos(p.precio_financiado_centavos);
    // 1) Same SKU already exists remotely: link it instead of creating again.
    let existente=null;
    try{existente=await api('GET',`/products/sku/${ruta(sku)}`);}catch(e){if(e?.status!==404)throw e;}
    if(existente){
      const pid=validarIdExterno(existente.id);
      const matches=(existente.variants||[]).filter(v=>texto(v?.sku)===sku);
      if(matches.length!==1)throw fail('SKU_REMOTO_AMBIGUO');
      const taken=await db.prepare('SELECT producto_id FROM tiendanube_variantes WHERE store_id=? AND variant_id=?').get(con.store_id,String(matches[0].id));
      if(taken)throw fail('SKU_REMOTO_YA_VINCULADO');
      return {...await vincular(con,p,pid,{product_id:pid,...matches[0]}),accion:'vinculada_existente'};
    }
    // 2) A linked sibling with the same name: add this size/color as a variant.
    const hermano=await db.prepare(`SELECT v.product_id FROM tiendanube_variantes v JOIN productos p ON p.id=v.producto_id
      LEFT JOIN tienda_productos tp ON tp.producto_id=p.id
      WHERE v.negocio_id=? AND v.store_id=? AND lower(COALESCE(NULLIF(tp.nombre,''),p.nombre))=lower(?) GROUP BY v.product_id ORDER BY v.product_id`).all(con.negocio_id,con.store_id,nombre);
    if(hermano.length>1)throw fail('NOMBRE_EN_VARIOS_PRODUCTOS');
    if(hermano.length===1){
      const pid=validarIdExterno(hermano[0].product_id);
      const prod=await api('GET',`/products/${pid}?fields=id%2Cattributes%2Cvariants`);
      const attrs=(prod?.attributes||[]).map(a=>normalizar(idioma(a)));
      const iColor=attrs.indexOf('color'),iTalle=attrs.indexOf('talle');
      if(attrs.length!==2||iColor<0||iTalle<0)throw fail('ATRIBUTOS_REMOTOS_DISTINTOS');
      const values=[];values[iColor]={es:color};values[iTalle]={es:talle};
      const repetida=(prod.variants||[]).some(v=>{const vals=(v.values||[]).map(x=>normalizar(idioma(x)));return vals[iColor]===normalizar(color)&&vals[iTalle]===normalizar(talle);});
      if(repetida)throw fail('TALLE_COLOR_YA_EXISTE_EN_TIENDANUBE');
      const creada=await api('POST',`/products/${pid}/variants`,{values,price:precio,stock:p.stock,sku});
      if(String(creada?.product_id??pid)!==pid||!creada?.id)throw fail('RESPUESTA_ALTA_INVALIDA');
      return {...await vincular(con,p,pid,{product_id:pid,...creada}),accion:'variante_agregada'};
    }
    // 3) New hidden product, in the category with the same name if there is one.
    let categoria=null;
    if(texto(p.categoria)){
      const cats=await api('GET','/categories?per_page=200&fields=id%2Cname');
      const match=(Array.isArray(cats)?cats:[]).filter(c=>normalizar(idioma(c?.name))===normalizar(p.categoria));
      if(match.length===1)categoria=Number(validarIdExterno(match[0].id));
    }
    const body={name:{es:nombre},description:{es:texto(p.descripcion)},attributes:[{es:'Color'},{es:'Talle'}],published:false,
      ...(categoria?{categories:[categoria]}:{}),variants:[{values:[{es:color},{es:talle}],price:precio,stock:p.stock,sku}]};
    const creado=await api('POST','/products',body);
    const pid=validarIdExterno(creado?.id);
    const variantes=(creado.variants||[]).filter(v=>texto(v?.sku)===sku);
    if(variantes.length!==1)throw fail('RESPUESTA_ALTA_INVALIDA');
    const result=await vincular(con,p,pid,{product_id:pid,...variantes[0]});
    // The photo is optional: a rejected image must not undo the link.
    if(/^https:\/\//i.test(p.foto_url||''))try{await api('POST',`/products/${pid}/images`,{src:p.foto_url});}catch(e){log('[tiendanube-alta] foto no cargada:',e?.status||'');}
    return {...result,accion:'producto_creado'};
  }

  // Processes up to `max` qualifying garments whose backoff has passed.
  async function procesar(n,{max=1,forzar=false}={}){
    const hechos=[];
    for(let i=0;i<max;i++){
      const r=await db.transaction(async()=>{
        const first=await db.prepare('SELECT store_id FROM tiendanube_conexiones WHERE negocio_id=?').get(n);
        if(!first)return {estado:'sin_conexion'};
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`tiendanube:privacidad:${first.store_id}`]);
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`tiendanube-sync:${n}`]);
        const con=await db.prepare('SELECT * FROM tiendanube_conexiones WHERE negocio_id=? FOR UPDATE').get(n);
        if(!activa(con)||con.store_id!==first.store_id)return {estado:'pausado'};
        const rows=await db.prepare(candidatosSql+` AND (a.producto_id IS NULL OR a.proximo_intento<=? OR ?)
          ORDER BY a.intentos NULLS FIRST,p.created_at,p.id LIMIT 50`).all(n,iso(),forzar);
        const p=rows.find(r=>!datosAlta({...r,nombre:r.nombre_web||r.nombre}).length);
        if(!p)return {estado:'vacio'};
        // Lock the garment: a sale cannot change its stock mid-creation.
        const locked=await db.prepare('SELECT stock FROM productos WHERE id=? AND negocio_id=? FOR UPDATE').get(p.id,n);
        if(!locked||locked.stock!==p.stock)return {estado:'cambio'};
        try{return {estado:'hecho',...await altaUna(con,p,apiFactory(con))};}
        catch(e){
          const codigo=e?.code||(e?.status===429?'LIMITE_API':e?.status===401||e?.status===403?'ACCESO_REVOCADO':e?.status?`TIENDANUBE_${Number(e.status)}`:'TIENDANUBE_NO_DISPONIBLE');
          log('[tiendanube-alta] no se pudo crear:',codigo);
          await registrarError(n,p.id,codigo,p.intentos||0);
          return {estado:'error',producto_id:p.id,codigo};
        }
      });
      if(r.estado==='cambio')continue;
      if(r.estado!=='hecho'&&r.estado!=='error')break;
      hechos.push(r);
      if(r.estado==='error')break;
    }
    return {procesadas:hechos};
  }
  return {pendientes,procesar};
}
