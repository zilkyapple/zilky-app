const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const motivos={
  STOCK_REMOTO_CAMBIO_FUERA_DE_COLA:'El stock de una prenda cambió en Tiendanube sin un pedido que lo explique (por ejemplo, un cambio manual en el admin de Tiendanube).',
  PAUSA_ADMINISTRADOR:'La pausaste desde la pantalla de conexión.',
  ACCESO_REVOCADO:'Tiendanube rechazó el acceso de la app.',
  RESULTADO_POST_STOCK_AMBIGUO:'No se pudo confirmar si un cambio de stock llegó a Tiendanube.',
  ENVIO_INTERRUMPIDO_REVISAR:'Un envío de stock se interrumpió a mitad de camino.',
  STOCK_O_BASELINE_INVALIDO:'Una prenda vinculada no tiene un stock válido para sincronizar.',
  VINCULO_INVALIDO:'Un vínculo entre Zilky y Tiendanube no es válido.',
  VARIANTE_SIN_BASELINE:'Una prenda vinculada no tiene punto de partida.',
  STOCK_LOCAL_INSUFICIENTE:'Llegó un pedido de Tiendanube sin stock suficiente en Zilky.',
  MULTIPLES_UBICACIONES_NO_CONFIGURADAS:'La tienda usa varias ubicaciones de stock.',
};
const bloqueos={
  NO_ESTA_PAUSADA:'La sincronización ya está activa. No hay nada que reanudar.',
  NUNCA_ACTIVADA:'La sincronización nunca se activó. Usá primero la revisión inicial de inventarios.',
  WEBHOOKS_NO_VERIFICADOS:'Faltan verificar las notificaciones de Tiendanube.',
  OPERACION_EN_CURSO:'Hay una operación a medio terminar. Hace falta revisarla antes de reanudar.',
  SIN_VARIANTES_VINCULADAS:'No hay prendas vinculadas.',
  VINCULO_DE_OTRA_TIENDA:'Hay una prenda vinculada a otra tienda.',
  VARIANTE_SIN_PUNTO_DE_PARTIDA:'Hay una prenda vinculada sin punto de partida. Hace falta conciliarla antes de reanudar.',
  STOCK_LOCAL_SIN_CONTROL:'Hay una prenda vinculada sin stock cargado en Zilky.',
  ENVIO_DE_STOCK_INCIERTO:'No se sabe si un cambio de stock llegó a Tiendanube. Hace falta revisarlo a mano.',
  PEDIDO_EN_REVISION:'Hay un pedido de Tiendanube en revisión. Hace falta resolverlo antes de reanudar.',
  AVISO_EN_REVISION:'Hay un aviso de Tiendanube en revisión.',
  VARIANTE_REMOTA_NO_ENCONTRADA:'Una prenda vinculada ya no existe en Tiendanube.',
  STOCK_REMOTO_SIN_CONTROL:'Una prenda en Tiendanube no tiene el control de stock activado.',
  STOCK_REMOTO_NO_VERIFICABLE:'No se pudo leer el stock de una prenda en Tiendanube.',
  MULTIPLES_UBICACIONES_NO_CONFIGURADAS:'La tienda usa varias ubicaciones de stock.',
  VARIANTE_REMOTA_DISTINTA:'Una prenda de Tiendanube no coincide con su vínculo.',
  PEDIDOS_SIN_PROCESAR:'Hay pedidos de Tiendanube que Zilky todavía no procesó. Podrían explicar la diferencia, así que no se corrige.',
  DEMASIADOS_PEDIDOS_PARA_VERIFICAR:'Hay demasiados pedidos para verificar en una sola revisión.',
  DIFERENCIAS_REQUIEREN_CONFIRMACION:'Hay prendas con stock distinto en Tiendanube. Confirmá la corrección para reanudar.',
};

export async function tiendanubeReanudarView(view,ctx){
  const {setHTML,negocio}=ctx;
  if(ctx.admin!==true){setHTML(view,'<div class="empty-state"><p>Solo el administrador puede reanudar la sincronización.</p></div>');return;}
  if(!negocio){setHTML(view,'<div class="empty-state"><p>Elegí un negocio.</p></div>');return;}
  const root=document.createElement('section');root.className='tienda-admin';view.replaceChildren(root);
  const valid=()=>root.isConnected&&view.contains(root)&&ctx.admin===true&&ctx.negocio===negocio&&(!ctx.valid||ctx.valid());
  let report=null,busy=false,message='',done=null;
  const call=async(path,opts)=>{
    if(!valid())throw Error('Pantalla vencida');
    const r=await ctx.api(path,opts);
    if(!valid()||r?.negocio_id!==negocio)throw Error('Pantalla vencida');
    return r;
  };
  const safe=r=>{
    if(typeof r?.reanudable!=='boolean'||!Array.isArray(r.bloqueos)||!Array.isArray(r.diferencias)||r.stock_modificado!==false)throw Error('Respuesta inválida');
    return r;
  };
  const errorText=e=>typeof e?.code==='string'&&e?.status&&typeof e.message==='string'?e.message.slice(0,300):'No se pudo revisar. La sincronización sigue como estaba.';
  function render(){
    if(!valid())return;
    const diffs=report?.diferencias||[];
    const hard=(report?.bloqueos||[]).filter(c=>c!=='DIFERENCIAS_REQUIEREN_CONFIRMACION');
    setHTML(root,`<header class="ta-heading"><div><h1>Reanudar sincronización</h1><p>Tiendanube · se verifica el stock antes de reanudar</p></div>
      <button type="button" class="btn btn-secondary" data-tn-resume-refresh ${busy?'disabled':''}>Volver a revisar</button></header>
      <p role="status" aria-live="polite">${esc(busy?'Revisando Tiendanube…':message)}</p>
      ${done?`<section class="card ta-form" data-tn-resume-done><h2>Sincronización reanudada</h2>
        <p>${done.diferencias_corregidas?`Se van a corregir ${esc(done.diferencias_corregidas)} prenda(s) en Tiendanube con el stock de Zilky.`:'Tiendanube y Zilky coincidían. No hizo falta corregir nada.'}</p>
        <p>Recordá: el stock se cambia siempre desde Zilky App, nunca a mano en el admin de Tiendanube.</p></section>`:''}
      ${report&&!done?`<section class="card ta-form"><h2>${report.pausada?'Estado actual: pausada':'Estado actual: activa'}</h2>
        ${report.pausada?`<p><strong>Motivo:</strong> ${esc(motivos[report.motivo_pausa]||'Hay un motivo técnico registrado.')}</p>`:''}
        ${hard.length?`<ul data-tn-resume-blockers>${hard.map(c=>`<li>${esc(bloqueos[c]||'Hay un dato pendiente de revisión.')}</li>`).join('')}</ul>`:''}
        ${diffs.length?`<h3>Prendas con stock distinto en Tiendanube</h3>
          <div style="overflow-x:auto"><table data-tn-resume-diffs><thead><tr><th>Prenda</th><th>Zilky</th><th>Tiendanube</th></tr></thead><tbody>
          ${diffs.map(d=>`<tr><td>${esc(d.nombre)}${d.variante?`<br><small>${esc(d.variante)}</small>`:''}</td><td>${esc(d.stock_zilky)}</td><td>${esc(d.stock_tiendanube)}</td></tr>`).join('')}
          </tbody></table></div>
          <p>Si reanudás, Tiendanube se corrige con el stock de Zilky. Zilky no cambia.</p>`:report.reanudable?'<p>Tiendanube tiene el stock que Zilky esperaba en todas las prendas. Se puede reanudar sin corregir nada.</p>':''}
        ${report.reanudable?`${diffs.length?`<label class="ta-check"><input type="checkbox" name="corregir_diferencias" ${busy?'disabled':''}> Corregir Tiendanube con el stock de Zilky.</label>`:''}
          <button type="button" class="btn btn-primary" data-tn-resume ${busy?'disabled':''}>Reanudar sincronización</button>`:''}
      </section>`:''}`);
  }
  async function load(){
    if(!valid()||busy)return;
    busy=true;message='';done=null;render();
    try{report=safe(await call('/tiendanube/reanudar?negocio_id='+encodeURIComponent(negocio)));}
    catch(e){if(valid()){report=null;message=errorText(e);}}
    finally{if(valid()){busy=false;render();}}
  }
  async function resume(){
    if(!valid()||busy||!report?.reanudable)return;
    const needs=report.diferencias.length>0,box=root.querySelector('input[name="corregir_diferencias"]');
    if(needs&&!box?.checked){message='Marcá la corrección para reanudar.';render();return;}
    busy=true;message='';render();
    try{
      const r=await call('/tiendanube/reanudar',{method:'POST',body:JSON.stringify({negocio_id:negocio,confirmo:true,...(needs?{corregir_diferencias:true}:{})})});
      if(r?.reanudada!==true||r.stock_modificado!==false)throw Error('Respuesta inválida');
      done=r;message='Sincronización reanudada.';
    }catch(e){if(valid()){
      message=errorText(e);
      if(Array.isArray(e?.bloqueos)&&report)report={...report,reanudable:false,bloqueos:e.bloqueos.filter(c=>typeof c==='string')};
    }}
    finally{if(valid()){busy=false;render();}}
  }
  root.addEventListener('click',e=>{
    if(e.target.closest('[data-tn-resume-refresh]'))void load();
    if(e.target.closest('[data-tn-resume]'))void resume();
  });
  await load();
}
