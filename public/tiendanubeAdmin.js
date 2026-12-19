const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const remoteId=value=>/^[1-9]\d{0,19}$/.test(String(value??''));
const remoteKey=item=>`${item.product_id}:${item.variant_id}`;
const stockLabel=value=>value===null?'Sin control de stock':Number.isSafeInteger(value)?value<=0?'Agotado':`${value} unidad${value===1?'':'es'}`:'Sin dato';
const translated=value=>typeof value==='string'?value:value&&typeof value==='object'?[value.es,value.pt,value.en,value.value].find(v=>typeof v==='string')||'':'';
const variantLabel=values=>Array.isArray(values)?values.map(translated).filter(Boolean).join(' · '):translated(values);
const blockingLabels={
  FEATURE_FLAG_APAGADA:'El motor de sincronización está apagado en la configuración del servidor.',
  SIN_CONEXION:'Falta autorizar la cuenta de Tiendanube.',
  CONEXION_PAUSADA:'La sincronización está pausada para este negocio.',
  SIN_FECHA_DE_CORTE:'Falta definir desde qué fecha se procesarán los pedidos.',
  BASELINE_PENDIENTE:'Falta conciliar el stock inicial de las variantes.',
  WEBHOOKS_NO_VERIFICADOS:'Falta comprobar las notificaciones de ventas de Tiendanube.',
  SIN_VARIANTES_VINCULADAS:'No hay variantes vinculadas.',
  REVISIONES_PENDIENTES:'Hay movimientos que necesitan revisión manual.',
};

const altaLabels={SIN_SKU:'SKU',SIN_STOCK:'stock',SIN_PRECIO:'precio a 30 días',SIN_TALLE_O_COLOR:'talle y color en la tienda',SIN_NOMBRE:'nombre',
  SKU_REMOTO_YA_VINCULADO:'ese SKU ya está vinculado a otra prenda',SKU_REMOTO_AMBIGUO:'ese SKU está repetido en Tiendanube',NOMBRE_EN_VARIOS_PRODUCTOS:'el nombre aparece en varios productos de Tiendanube',
  ATRIBUTOS_REMOTOS_DISTINTOS:'el producto de Tiendanube no usa Color y Talle',TALLE_COLOR_YA_EXISTE_EN_TIENDANUBE:'ese talle y color ya existe en Tiendanube',LIMITE_API:'Tiendanube pidió esperar',ACCESO_REVOCADO:'Tiendanube rechazó el acceso'};

export function validarAutorizacionTiendanube(value){
  if(typeof value!=='string'||value.length>2048)throw Error('URL de autorización inválida');
  const url=new URL(value);
  if(url.protocol!=='https:'||!['tiendanube.com','www.tiendanube.com'].includes(url.hostname)||url.username||url.password||url.port||url.hash||!/^\/apps\/[1-9]\d{0,19}\/authorize\/?$/.test(url.pathname)||[...url.searchParams.keys()].length!==1||!/^[0-9a-f]{64}$/i.test(url.searchParams.get('state')||''))throw Error('URL de autorización inválida');
  return url.href;
}

// La autorización de las rutas es responsabilidad del servidor. El gate de
// administrador y ctx.valid impiden además reutilizar una pantalla vieja.
export async function tiendanubeAdminView(view,ctx){
  const {api,setHTML,negocio}=ctx;
  const toast=typeof ctx.toast==='function'?ctx.toast:()=>{};
  if(ctx.admin!==true){setHTML(view,'<div class="empty-state"><p>Solo el administrador puede gestionar la integración con Tiendanube.</p></div>');return;}
  if(!negocio){setHTML(view,'<div class="empty-state"><p>Elegí un negocio para conectar su catálogo con Tiendanube.</p></div>');return;}
  const root=document.createElement('section');root.className='tienda-admin';view.replaceChildren(root);
  const query='?negocio_id='+encodeURIComponent(negocio);
  const valid=()=>root.isConnected&&view.contains(root)&&ctx.admin===true&&ctx.negocio===negocio&&(!ctx.valid||ctx.valid());
  let estado=null,diagnostico=null,webhooks=null,webhooksError=false,privacidad=[],privacidadError=false,privacyLoaded=false,privacyDetail=null,locales=[],remotos=[],loading=false,busy=false,loadId=0,needsRefresh=false,catalogError=false,diagnosticError=false,pauseConfirm=false,notice='',altas=[],altasError=false,altasLoaded=false;
  const linkedLocal=()=>new Set((estado?.links||[]).map(item=>String(item.producto_id)));
  const linkedRemote=()=>new Set((estado?.links||[]).map(remoteKey));
  const paused=()=>estado?.conexion?.pausada===true&&diagnostico?.conexion?.pausada===true;
  const canLink=()=>Boolean(estado?.conexion&&paused()&&estado.configuracion_servidor&&!loading&&!busy&&!needsRefresh&&!catalogError&&!diagnosticError);
  const canPause=()=>Boolean(estado?.conexion&&!paused()&&!loading&&!busy);
  const canSetup=()=>Boolean(estado?.conexion&&estado.configuracion_servidor&&paused()&&!loading&&!busy&&!needsRefresh&&!diagnosticError&&!webhooksError);
  const setupBlocked=()=>Boolean(webhooks?.error&&!['CONSULTA_WEBHOOKS_FALLIDA','REGISTRO_WEBHOOK_RECHAZADO','REGISTRO_WEBHOOKS_INCOMPLETO'].includes(webhooks.error));
  const call=(path,options)=>{if(!valid())throw Error('Pantalla vencida');return api(path,options);};
  const localText=item=>[item.nombre,item.variante,item.sku?`SKU ${item.sku}`:'',stockLabel(item.stock)].filter(Boolean).join(' · ');
  const remoteText=item=>[item.nombre,variantLabel(item.valores),item.sku?`SKU ${item.sku}`:'',stockLabel(item.stock)].filter(Boolean).join(' · ');
  const dateLabel=value=>{const d=new Date(value);return value&&Number.isFinite(d.valueOf())?d.toLocaleString('es-AR',{timeZone:'America/Argentina/Cordoba'}):'Sin fecha';};
  const privacyType={'customer-redact':'Redacción de datos de cliente','customer-data-request':'Solicitud de informe','store-redact':'Borrado de datos de integración','uninstalled':'Desinstalación'};
  const privacyState={pendiente_revision:'Pendiente de revisión',pendiente_entrega:'Informe pendiente de entrega',completada:'Completada'};

  function privacyReport(){
    if(!privacyDetail)return '';
    const report=privacyDetail.reporte||{};
    const fields={pedidos_solicitados:'Pedidos solicitados',pedidos_no_almacenados:'Pedidos no almacenados',pedidos_eliminados:'Resúmenes eliminados',eventos_eliminados:'Notificaciones eliminadas',informes_redactados:'Informes redactados',marcas_no_reimportar:'Marcas para no reimportar',pedidos_redactados:'Pedidos redactados en este informe'};
    const counts=Object.entries(fields).filter(([key])=>Number.isSafeInteger(report[key])&&report[key]>=0);
    const orders=Array.isArray(report.pedidos)?report.pedidos.filter(p=>p&&remoteId(p.order_id)):[];
    return `<div class="ta-notice" data-tn-privacy-detail><h3>${esc(privacyType[privacyDetail.tipo]||'Solicitud de privacidad')}</h3><p>${esc(privacyState[privacyDetail.estado]||'Estado sin comprobar')}</p>${counts.length?`<dl>${counts.map(([key,label])=>`<dt>${esc(label)}</dt><dd>${report[key]}</dd>`).join('')}</dl>`:''}${orders.length?`<p>Resúmenes guardados en la integración (sin datos de contacto):</p><ul>${orders.map(p=>`<li>Pedido ${esc(p.order_id)} · ${esc(['pendiente','open','closed','cancelled','archived'].includes(p.estado)?p.estado:'Sin clasificar')}</li>`).join('')}</ul>`:''}<p>Consultar este resumen no marca la solicitud como resuelta ni envía un informe. Las solicitudes pendientes necesitan completar su procedimiento de revisión o entrega.</p><p>No se eliminan clientes, ventas ni la web original de Zilky desde esta pantalla.</p></div>`;
  }

  function message(text,isError=false){
    if(!valid())return;
    notice=text;
    const status=root.querySelector('[data-tn-status]');if(status)status.textContent=text;
    if(isError)toast(text,true);
  }

  function currentSelection(){
    const localId=root.querySelector('[name="producto_id"]')?.value||'';
    const remoteValue=root.querySelector('[name="variante_remota"]')?.value||'';
    return {local:locales.find(item=>String(item.id)===localId),remote:remotos.find(item=>remoteKey(item)===remoteValue)};
  }

  function updateSelection(){
    if(!valid())return;
    const {local,remote}=currentSelection();
    const preview=root.querySelector('[data-tn-preview]');
    const alreadyLinked=(local&&linkedLocal().has(String(local.id)))||(remote&&linkedRemote().has(remoteKey(remote)));
    const complete=Boolean(local&&remote&&!alreadyLinked);
    if(preview)setHTML(preview,complete?`<div class="ta-notice"><p><strong>Inventario Zilky:</strong> ${esc(localText(local))}</p><p><strong>Variante Tiendanube:</strong> ${esc(remoteText(remote))}</p><p>Comprobá talle y color. No se elige una coincidencia automáticamente por el nombre.</p></div>`:'<p class="field-hint">Elegí una prenda de Zilky y su variante exacta en Tiendanube.</p>');
    const confirm=root.querySelector('[name="confirmar_variante"]');
    if(confirm)confirm.disabled=!canLink()||!complete;
    const submit=root.querySelector('[data-tn-link]');
    if(submit)submit.disabled=!canLink()||!complete||!confirm?.checked;
  }

  function render(){
    if(!valid())return;
    const connected=Boolean(estado?.conexion),configured=estado?.configuracion_servidor===true;
    const blocks=new Set(diagnostico?.bloqueos||[]);
    const prerequisitesComplete=diagnostico?.listo===true&&diagnostico.bloqueos.length===0&&configured&&connected;
    const connectionLabel=!connected?'No conectada':!diagnostico||diagnosticError?'Conectada · estado del motor sin comprobar':paused()?'Conectada · sincronización pausada':blocks.has('FEATURE_FLAG_APAGADA')?'Conectada · motor deshabilitado':prerequisitesComplete?'Conectada · requisitos del motor completos':'Conectada · preparación incompleta';
    const localLinked=linkedLocal(),remoteLinked=linkedRemote();
    setHTML(root,`<header class="ta-heading"><div><h1>Conexión con Tiendanube</h1><p>Vinculá las variantes existentes sin duplicar el inventario.</p></div><button type="button" class="btn btn-secondary" data-tn-refresh ${busy||loading?'disabled':''}>Actualizar estado</button></header>
      <nav class="ta-actions" aria-label="Revisión de Tiendanube"><a class="btn btn-secondary" href="#/tiendanube/baseline">Revisar inventarios</a>${connected&&paused()?'<a class="btn btn-primary" href="#/tiendanube/reanudar" data-tn-resume-link>Reanudar sincronización</a>':''}<a class="btn btn-secondary" href="#/tiendanube/privacidad">Gestionar privacidad</a></nav>
      <p data-tn-status role="status" aria-live="polite">${esc(loading?'Cargando conexión…':notice)}</p>
      <section class="card ta-form"><h2>Estado de la conexión</h2><p><strong>${esc(connectionLabel)}</strong></p>
      ${!configured?'<p class="ta-notice">Falta completar la configuración privada del servidor. No ingreses claves o contraseñas en esta pantalla.</p>':''}
      <p class="field-hint">Autorizar la cuenta o vincular una variante no activa la sincronización. La activación requiere revisar el stock y las pruebas. Esta pantalla no certifica una venta de punta a punta.</p>
      <p class="field-hint">La web original de Zilky se conserva. Esta pantalla no elimina productos, no registra pagos ni modifica comisiones.</p>
      <div class="ta-actions"><button type="button" class="btn btn-primary" data-tn-connect ${!configured||loading||busy?'disabled':''}>${connected?'Volver a autorizar Tiendanube':'Conectar Tiendanube'}</button>${connected?`<button type="button" class="btn btn-secondary" data-tn-pause ${!canPause()?'disabled':''}>${paused()?'Sincronización pausada':'Pausar sincronización'}</button>`:''}</div>
      ${pauseConfirm?'<div class="ta-notice" data-tn-pause-confirm><h3>Confirmar pausa</h3><p>Se detendrán las nuevas sincronizaciones de este negocio. Una operación ya en curso puede terminar. No se borrarán prendas, ventas ni la web original.</p><p>Mientras esté pausada, las ventas de ambos sitios deberán revisarse por separado.</p><div class="ta-actions"><button type="button" class="btn btn-primary" data-tn-pause-confirm-action>Confirmar pausa</button><button type="button" class="btn btn-secondary" data-tn-pause-cancel>Cancelar</button></div></div>':''}</section>
      <section class="card ta-form" data-tn-diagnostic><h2>Comprobaciones del motor</h2>${diagnosticError?'<p class="ta-notice">No se pudo obtener el diagnóstico. El estado de sincronización es desconocido; no se habilitan nuevos vínculos hasta actualizarlo.</p>':!diagnostico?'<p>Pendiente de comprobar.</p>':`<dl><dt>Cuenta de Tiendanube</dt><dd>${connected?'Autorización registrada':'Pendiente de autorizar'}</dd><dt>Configuración privada del servidor</dt><dd>${configured?'Completa':'Incompleta'}</dd><dt>Motor automático</dt><dd>${blocks.has('FEATURE_FLAG_APAGADA')?'Apagado en el servidor':'Habilitado por configuración; sujeto a las demás comprobaciones'}</dd><dt>Stock inicial</dt><dd>${!connected||blocks.has('BASELINE_PENDIENTE')?'Pendiente de conciliación':'Conciliado'}${diagnostico.sin_baseline?` · ${esc(diagnostico.sin_baseline)} variante(s) pendiente(s)`:''}</dd><dt>Notificaciones de Tiendanube</dt><dd>${!connected||blocks.has('WEBHOOKS_NO_VERIFICADOS')?'Sin verificar':'Verificadas'}</dd><dt>Fecha inicial de pedidos</dt><dd>${!connected||blocks.has('SIN_FECHA_DE_CORTE')?'Sin definir':'Definida'}</dd><dt>Ejecución de este negocio</dt><dd>${paused()?'Pausada':'No confirmada como pausada; depende de todas las verificaciones'}</dd><dt>Variantes vinculadas</dt><dd>${esc(diagnostico.variantes)}</dd><dt>Revisiones pendientes</dt><dd>${esc(diagnostico.revision)}</dd></dl>${diagnostico.bloqueos.length?`<ul>${diagnostico.bloqueos.map(code=>`<li>${esc(blockingLabels[code]||'Hay una comprobación adicional pendiente en el servidor.')}</li>`).join('')}</ul>`:prerequisitesComplete?'<p>Las comprobaciones previas están completas. Esto no reemplaza la prueba de una venta y su actualización de stock en ambos sistemas.</p>':'<p>La preparación todavía no está completa. Actualizá el diagnóstico antes de continuar.</p>'}`}</section>
      ${connected?`<section class="card ta-form" data-tn-webhooks><h2>Notificaciones de Tiendanube</h2><p>El registro en la API y la recepción de una notificación firmada son comprobaciones distintas.</p>${webhooksError||!webhooks?'<p>No se pudo comprobar la configuración de notificaciones.</p>':`<dl><dt>Registro en Tiendanube</dt><dd>${webhooks.registrados?'Verificado en la API':'Pendiente o requiere revisión'}</dd><dt>Registro confirmado desde</dt><dd>${esc(dateLabel(webhooks.registrados_at))}</dd><dt>Recepción firmada</dt><dd>${webhooks.recepcion_firmada_confirmada?'Comprobada':'Todavía no comprobada'}</dd><dt>Última recepción comprobada</dt><dd>${esc(dateLabel(webhooks.recepcion_at))}</dd></dl>${webhooks.error?'<p class="ta-notice">Hay una configuración que requiere revisión. Verificá el registro antes de volver a crear notificaciones.</p>':''}`}
      <div class="ta-actions"><button type="button" class="btn btn-secondary" data-tn-webhooks-register ${!canSetup()||setupBlocked()?'disabled':''}>Registrar notificaciones faltantes</button><button type="button" class="btn btn-secondary" data-tn-webhooks-verify ${!canSetup()?'disabled':''}>Verificar registro y recepción</button></div><p class="field-hint">Estas acciones requieren la conexión pausada. No activan el motor, no modifican stock ni crean compras de prueba.</p></section>`:''}
      <section class="card ta-form" data-tn-privacy><h2>Solicitudes de privacidad</h2>${privacidadError?'<p>No se pudieron consultar las solicitudes. No se puede dar por terminada la preparación de privacidad.</p>':!privacyLoaded?'<p>Pendiente de consultar.</p>':!privacidad.length?'<p>No hay solicitudes registradas para este negocio.</p>':`<ul>${privacidad.map(p=>`<li>${esc(privacyType[p.tipo]||'Solicitud de privacidad')} · ${esc(privacyState[p.estado]||'Estado sin comprobar')} · ${esc(dateLabel(p.creada_at))} <button type="button" class="btn btn-secondary" data-tn-privacy-open="${esc(p.id)}" ${busy||loading?'disabled':''}>Consultar resumen</button></li>`).join('')}</ul>`}${privacyReport()}</section>
      <section class="card ta-form"><h2>Variantes vinculadas</h2>${(estado?.links||[]).length?`<div class="table-responsive"><table><thead><tr><th>Prenda de Zilky</th><th>Stock local</th><th>Producto / variante Tiendanube</th><th>Estado</th></tr></thead><tbody>${estado.links.map(item=>`<tr><td>${esc(item.nombre||item.producto_id)}</td><td>${esc(stockLabel(item.stock))}</td><td>${esc(item.product_id)} / ${esc(item.variant_id)}</td><td>${esc(item.sincronizacion||'Pendiente de revisión')}</td></tr>`).join('')}</tbody></table></div>`:'<p>Todavía no hay variantes vinculadas para este negocio.</p>'}</section>
      ${connected&&(altasLoaded||altasError)?`<section class="card ta-form" data-tn-altas><h2>Prendas nuevas</h2><p class="field-hint">Cuando cargás una prenda nueva en Zilky (con SKU, stock, precio a 30 días, talle y color en la tienda), se crea sola en Tiendanube <strong>oculta</strong> y queda vinculada. Si ya hay una prenda con el mismo nombre, se agrega como talle o color de esa.</p>${altasError?'<p class="ta-notice">No se pudieron consultar las prendas nuevas.</p>':!altas.length?'<p>No hay prendas nuevas pendientes. Todas las prendas de la tienda están vinculadas.</p>':`<ul>${altas.map(a=>`<li>${esc(a.nombre)}${a.talle||a.color?` · ${esc([a.color,a.talle].filter(Boolean).join(' / '))}`:''} · ${esc(a.faltan?.length?'Falta completar en Zilky: '+a.faltan.map(c=>altaLabels[c]||c).join(', '):a.error?'No se pudo crear: '+(altaLabels[a.error]||a.error)+'. Se reintenta solo.':'En espera, se crea en unos segundos.')}</li>`).join('')}</ul><button type="button" class="btn btn-secondary" data-tn-altas-run ${busy||loading?'disabled':''}>Crear ahora</button>`}</section>`:''}
      ${connected?`<form class="card ta-form" data-tn-form><h2>Vincular una variante existente</h2><p class="field-hint">Este paso asocia dos fichas existentes. No publica nuevas prendas ni habilita la sincronización.</p>
      ${catalogError?'<p class="ta-notice">No se pudo leer el catálogo de Tiendanube. Actualizá el estado para volver a intentar.</p>':''}
      ${needsRefresh?'<p class="ta-notice">No se confirmó el resultado anterior. Actualizá el estado antes de intentar otra vinculación.</p>':''}
      <div class="ta-grid"><label>Prenda del inventario Zilky<select name="producto_id" ${!canLink()?'disabled':''}><option value="">Elegí una prenda</option>${locales.map(item=>`<option value="${esc(item.id)}" ${localLinked.has(String(item.id))?'disabled':''}>${esc(localText(item))}${localLinked.has(String(item.id))?' · Ya vinculada':''}</option>`).join('')}</select></label>
      <label>Variante de Tiendanube<select name="variante_remota" ${!canLink()?'disabled':''}><option value="">Elegí talle y color</option>${remotos.map(item=>`<option value="${esc(remoteKey(item))}" ${remoteLinked.has(remoteKey(item))?'disabled':''}>${esc(remoteText(item))}${remoteLinked.has(remoteKey(item))?' · Ya vinculada':''}</option>`).join('')}</select></label></div>
      <div data-tn-preview></div><label class="ta-check"><input type="checkbox" name="confirmar_variante" disabled> Confirmo que el talle y el color corresponden a la misma prenda.</label>
      <button type="submit" class="btn btn-primary" data-tn-link disabled>Guardar vínculo</button></form>`:''}`);
    updateSelection();
  }

  async function load(){
    if(!valid()||busy)return;
    const sequence=++loadId;loading=true;notice='';altas=[];altasError=false;altasLoaded=false;catalogError=false;diagnosticError=false;diagnostico=null;webhooks=null;webhooksError=false;privacidad=[];privacidadError=false;privacyLoaded=false;privacyDetail=null;pauseConfirm=false;render();
    try{
      const response=await call('/tiendanube/estado'+query);
      if(!valid()||sequence!==loadId)return;
      estado={conexion:response?.conexion||null,links:(Array.isArray(response?.links)?response.links:[]).filter(item=>item&&typeof item==='object'),configuracion_servidor:response?.configuracion_servidor===true};
      try{
        const ready=await call('/tiendanube/diagnostico'+query);
        if(!valid()||sequence!==loadId)return;
        if(typeof ready?.listo!=='boolean'||!Array.isArray(ready?.bloqueos))throw Error('Diagnóstico inválido');
        const count=value=>Number.isSafeInteger(value)&&value>=0?value:0;
        diagnostico={conexion:ready.conexion||null,listo:ready.listo,bloqueos:ready.bloqueos.filter(value=>typeof value==='string'),variantes:count(ready.variantes),sin_baseline:count(ready.sin_baseline),revision:count(ready.revision)};
      }catch{if(!valid()||sequence!==loadId)return;diagnosticError=true;}
      locales=[];remotos=[];
      if(estado.conexion&&estado.configuracion_servidor){
        try{
          const response=await call('/tiendanube/webhooks/estado'+query);
          if(!valid()||sequence!==loadId)return;
          if(typeof response?.registrados!=='boolean'||typeof response?.recepcion_firmada_confirmada!=='boolean')throw Error('Estado de notificaciones inválido');
          webhooks={registrados:response.registrados,registrados_at:response.registrados_at,recepcion_firmada_confirmada:response.recepcion_firmada_confirmada,recepcion_at:response.recepcion_at,error:typeof response.error==='string'?response.error:response.error?'ERROR_DESCONOCIDO':null};
        }catch{if(!valid()||sequence!==loadId)return;webhooksError=true;}
        try{
          const catalogo=await call('/tiendanube/catalogo'+query);
          if(!valid()||sequence!==loadId)return;
          locales=(Array.isArray(catalogo?.locales)?catalogo.locales:[]).filter(item=>item&&typeof item.id==='string'&&item.id);
          remotos=(Array.isArray(catalogo?.remotos)?catalogo.remotos:[]).filter(item=>item&&remoteId(item.product_id)&&remoteId(item.variant_id));
        }catch{if(!valid()||sequence!==loadId)return;catalogError=true;}
        try{
          const response=await call('/tiendanube/altas'+query);
          if(!valid()||sequence!==loadId)return;
          if(!Array.isArray(response?.pendientes))throw Error('Prendas nuevas inválidas');
          altas=response.pendientes.filter(a=>a&&typeof a.producto_id==='string');altasLoaded=true;
        }catch{if(!valid()||sequence!==loadId)return;altasError=true;}
      }
      {
        try{
          const response=await call('/tiendanube/privacidad'+query);
          if(!valid()||sequence!==loadId)return;
          if(!Array.isArray(response))throw Error('Solicitudes inválidas');
          privacidad=response.filter(p=>p&&typeof p.id==='string'&&p.id.length<=100).map(p=>({id:p.id,tipo:p.tipo,estado:p.estado,creada_at:p.creada_at}));
          privacyLoaded=true;
        }catch{if(!valid()||sequence!==loadId)return;privacidadError=true;}
      }
      needsRefresh=false;
    }catch{
      if(!valid()||sequence!==loadId)return;
      estado=null;diagnostico=null;locales=[];remotos=[];notice='No se pudo comprobar la conexión. Actualizá el estado para volver a intentar.';
    }finally{
      if(valid()&&sequence===loadId){loading=false;render();}
    }
  }

  async function connect(){
    if(!valid()||busy||loading||estado?.configuracion_servidor!==true)return;
    busy=true;render();
    try{
      const response=await call('/tiendanube/iniciar',{method:'POST',body:JSON.stringify({negocio_id:negocio})});
      if(!valid())return;
      const url=validarAutorizacionTiendanube(response?.url);
      if(typeof ctx.navigate==='function')ctx.navigate(url);else location.assign(url);
    }catch{message('No se pudo iniciar la autorización segura. No se cambió el stock.',true);}
    finally{if(valid()){busy=false;render();}}
  }

  async function link(){
    if(!valid()||!canLink())return;
    const {local,remote}=currentSelection();
    if(!local||!remote||linkedLocal().has(String(local.id))||linkedRemote().has(remoteKey(remote))||!root.querySelector('[name="confirmar_variante"]')?.checked)return;
    const body={negocio_id:negocio,producto_id:local.id,product_id:String(remote.product_id),variant_id:String(remote.variant_id)};
    busy=true;render();
    try{
      const result=await call('/tiendanube/vinculos',{method:'POST',body:JSON.stringify(body)});
      if(!valid())return;
      toast(result?.sincronizacion==='pausada'?'Vínculo guardado. La sincronización sigue pausada.':'Vínculo guardado. Revisá el estado antes de continuar.');
      busy=false;await load();
    }catch{
      if(valid()){needsRefresh=true;message('No se pudo confirmar la vinculación. Actualizá el estado antes de volver a intentar.',true);}
    }finally{if(valid()){busy=false;render();}}
  }

  async function pause(){
    if(!valid()||!canPause()||!pauseConfirm)return;
    busy=true;pauseConfirm=false;render();
    try{
      const result=await call('/tiendanube/pausar',{method:'POST',body:JSON.stringify({negocio_id:negocio})});
      if(!valid())return;
      if(result?.pausada!==true)throw Error('Pausa sin confirmar');
      toast('Pausa guardada. Se está comprobando el estado actualizado.');
      busy=false;await load();
    }catch{if(valid()){needsRefresh=true;message('No se pudo confirmar la pausa. Actualizá el estado antes de darla por aplicada.',true);}}
    finally{if(valid()){busy=false;render();}}
  }

  async function setupWebhooks(action){
    if(!valid()||!canSetup()||!['configurar','verificar'].includes(action)||(action==='configurar'&&setupBlocked()))return;
    busy=true;render();
    try{
      const response=await call('/tiendanube/webhooks/'+action,{method:'POST',body:JSON.stringify({negocio_id:negocio})});
      if(!valid())return;
      if(response?.stock_actualizado!==false||response?.sincronizacion_activada!==false||response?.pausada!==true)throw Error('Configuración sin confirmar');
      toast(response?.registrados===true&&response?.recepcion_firmada_confirmada===true?'Registro y recepción comprobados. La sincronización continúa pausada.':response?.registrados===true?'Registro comprobado. Falta comprobar la recepción firmada; la sincronización sigue pausada.':'Todavía faltan notificaciones por comprobar. La sincronización sigue pausada.');
      busy=false;await load();
    }catch{if(valid()){needsRefresh=true;message('No se pudo confirmar la configuración. Actualizá el estado y verificá el registro antes de volver a intentarlo.',true);}}
    finally{if(valid()){busy=false;render();}}
  }

  async function runAltas(){
    if(!valid()||busy||loading)return;
    busy=true;render();
    try{
      const response=await call('/tiendanube/altas/procesar',{method:'POST',body:JSON.stringify({negocio_id:negocio})});
      if(!valid())return;
      const hechas=(Array.isArray(response?.procesadas)?response.procesadas:[]).filter(r=>r?.estado==='hecho').length;
      toast(hechas?`${hechas} prenda(s) creada(s) en Tiendanube y vinculada(s).`:'No se creó ninguna prenda. Revisá lo que falta completar.');
      busy=false;await load();
    }catch{if(valid())message('No se pudieron crear las prendas nuevas. Probá de nuevo en unos minutos.',true);}
    finally{if(valid()){busy=false;render();}}
  }

  async function openPrivacy(id){
    if(!valid()||busy||loading||!privacidad.some(p=>p.id===id))return;
    busy=true;privacyDetail=null;render();
    try{
      const response=await call('/tiendanube/privacidad/'+encodeURIComponent(id)+query);
      if(!valid())return;
      if(response?.id!==id||response?.negocio_id!==negocio)throw Error('Solicitud sin confirmar');
      privacyDetail=response;
    }catch{if(valid())message('No se pudo consultar el resumen de privacidad.',true);}
    finally{if(valid()){busy=false;render();}}
  }

  root.addEventListener('click',event=>{
    const button=event.target.closest?.('button');if(!button||!root.contains(button)||button.disabled||!valid())return;
    if(button.hasAttribute('data-tn-refresh'))void load();
    if(button.hasAttribute('data-tn-connect'))void connect();
    if(button.hasAttribute('data-tn-pause')&&canPause()){pauseConfirm=true;render();}
    if(button.hasAttribute('data-tn-pause-cancel')){pauseConfirm=false;render();}
    if(button.hasAttribute('data-tn-pause-confirm-action'))void pause();
    if(button.hasAttribute('data-tn-webhooks-register'))void setupWebhooks('configurar');
    if(button.hasAttribute('data-tn-webhooks-verify'))void setupWebhooks('verificar');
    if(button.hasAttribute('data-tn-altas-run'))void runAltas();
    if(button.hasAttribute('data-tn-privacy-open'))void openPrivacy(button.getAttribute('data-tn-privacy-open'));
  });
  root.addEventListener('change',event=>{
    if(!valid())return;
    if(['producto_id','variante_remota'].includes(event.target.name)){
      const confirm=root.querySelector('[name="confirmar_variante"]');if(confirm)confirm.checked=false;
    }
    updateSelection();
  });
  root.addEventListener('submit',event=>{if(event.target.matches('[data-tn-form]')){event.preventDefault();void link();}});
  await load();
}
