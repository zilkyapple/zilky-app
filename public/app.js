// =============================================================
// Zilky · Frontend (sin build step: JS plano + fetch a /api/*)
// =============================================================

const state = {
  negocios: [],
  negocioActual: null, // null = "Todos los negocios"
  cobranzaTab: 'hoy',
  cobranzaVentana: 7,
  clientesTab: 'todos',
  usuario: null,
  calMes: null, // 'YYYY-MM'
};

// ---------------- Sesión ----------------
function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function setHTML(element, html) {
  if(element) {
    element.innerHTML=DOMPurify.sanitize(html,{USE_PROFILES:{html:true,svg:true},FORBID_TAGS:['style'],FORBID_ATTR:['srcdoc']});
    aplicarPermisosUI(element);
  }
}
function puede(permiso, negocioId=state.negocioActual) {
  if(state.usuario?.rol==='administrador')return true;
  if (['dashboard_financiero.ver', 'comprobantes.ver'].includes(permiso)) return false;
  return (state.usuario?.negocios||[]).some(n=>n.activo===1 && (!negocioId||n.negocio_id===negocioId)
    && parseJsonSeguro(n.permisos)[permiso]===true
    && (!['cobranzas.ver','cuotas.editar'].includes(permiso) || parseJsonSeguro(n.permisos)['clientes.ver']===true));
}
function puedeEditarCuotas(negocioId) {
  return state.usuario?.rol==='administrador' || Boolean(negocioId && puede('cuotas.editar',negocioId) && puede('clientes.ver',negocioId));
}
function aplicarPermisosUI(root) {
  const admin=state.usuario?.rol==='administrador';
  const links={'#/productos':'productos.ver','#/comprobantes':'comprobantes.ver','#/ventas/nueva':'ventas.crear','#/clientes':'clientes.ver','#/cobrar':'cobranzas.ver','#/calendario':'cobranzas.ver'};
  root.querySelectorAll('a[href]').forEach(a=>{const href=a.getAttribute('href');if(links[href])a.hidden=!puede(links[href]);if(href?.startsWith('#/ventas/nueva/'))a.hidden=!puede('ventas.crear');if(href==='#/configuracion')a.hidden=!admin;if(href==='#/empleados')a.hidden=!puede('empleados.gestionar',null);});
  root.querySelectorAll('a[href="#/tienda"]').forEach(a=>a.hidden=!admin&&!puede('tienda.editar')&&!puede('tienda.pedidos'));
  root.querySelectorAll('a[href="#/tiendanube"]').forEach(a=>a.hidden=!admin);
  root.querySelectorAll('a[href="#/tiendanube/pedidos"]').forEach(a=>a.hidden=!admin&&(!puede('tienda.pedidos')||!puede('ventas.crear')));
  const actions={'registrar-pago':'pagos.registrar','pago-general':'pagos.registrar','editar-cliente':'clientes.editar','editar-seguimiento':'clientes.editar','crear-cliente-inline':'clientes.editar','nueva-venta':'ventas.crear','ir-cobrar':'cobranzas.ver','anular-comprobante':'comprobantes.anular','corregir-financiacion':'cuotas.editar'};
  root.querySelectorAll('[data-action]').forEach(el=>{const action=el.dataset.action;if(actions[action])el.hidden=!puede(actions[action],el.dataset.negocio||state.negocioActual);if(['abrir-crear-negocio','crear-producto'].includes(action))el.hidden=!admin;});
}
const TOKEN_KEY = 'zilky_token';
const getToken = () => localStorage.getItem(TOKEN_KEY);
const setToken = (t) => localStorage.setItem(TOKEN_KEY, t);
const clearToken = () => localStorage.removeItem(TOKEN_KEY);

function showAuthScreen() {
  state.usuario = null; state.negocios = []; state.negocioActual = null;
  document.getElementById('negocioNombre').textContent = 'Todos los negocios';
  document.getElementById('brandMark').textContent = esSaaS() ? 'C' : 'Z';
  aplicarClaseNegocio();
  setHTML(document.getElementById('view'), '');
  closeSheet();
  document.getElementById('authScreen').style.display = 'flex';
  document.getElementById('root').style.display = 'none';
}
function hideAuthScreen() {
  document.getElementById('authScreen').style.display = 'none';
  document.getElementById('root').style.display = '';
}

// ---------------- API helper ----------------
async function api(path, opts = {}) {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...opts,
  });
  let body = null;
  try { body = await res.json(); } catch { /* sin body */ }
  if (res.status === 401 && token === getToken() && path !== '/auth/login' && path !== '/auth/registro') {
    clearToken();
    showAuthScreen();
  }
  if (res.status === 402 && body?.code === 'SUSCRIPCION_INACTIVA' && path !== '/suscripcion' && location.hash !== '#/suscripcion') location.hash = '#/suscripcion';
  if (!res.ok) throw Object.assign(new Error(body?.error || `Error ${res.status}`), {status:res.status,...(typeof body?.code==='string'?{code:body.code}:{})});
  return body;
}

// Otra pestaña puede iniciar sesión con otra cuenta. Retirar de inmediato
// los datos anteriores y recargar permisos conserva la sesión compartida.
window.addEventListener('storage', async (event) => {
  if (event.storageArea !== localStorage || (event.key !== TOKEN_KEY && event.key !== null)) return;
  if (event.oldValue === event.newValue) return;
  showAuthScreen();
  if (getToken()) await arrancarApp();
});

// ---------------- Formato ----------------
const formatARS = (centavos) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format((centavos || 0) / 100);
const toCentavos = (pesos) => Math.round(Number(pesos || 0) * 100);
const fmtFecha = (iso) => {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};
function fechaHoraPagoAR(iso) {
  const fecha = new Date(iso);
  if (!Number.isFinite(fecha.getTime())) return {fecha:String(iso||'').slice(0,10),hora:String(iso||'').slice(11,19)};
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone:'America/Argentina/Buenos_Aires',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',
  }).formatToParts(fecha).reduce((acc,p)=>({...acc,[p.type]:p.value}),{});
  return {fecha:`${partes.year}-${partes.month}-${partes.day}`,hora:`${partes.hour}:${partes.minute}:${partes.second}`};
}
const iniciales = (n = '', a = '') => `${(n[0] || '').toUpperCase()}${(a[0] || '').toUpperCase()}` || '?';
const todayISO = () => {
  // La fecha operativa debe coincidir con todayAR() del backend, aun de noche.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const ESTADO_LABEL = {
  proxima: 'Próxima', activa: 'Activa', vence_hoy: 'Vence hoy', gracia: 'En gracia',
  mora: 'En mora', pagada: 'Pagada', pagada_anticipada: 'Pagada (anticipada)',
  refinanciada: 'Refinanciada', anulada: 'Anulada', incobrable: 'Incobrable',
};

// ---------------- Toast ----------------
function toast(msg, isError = false) {
  const root = document.getElementById('toastRoot');
  const el = document.createElement('div');
  el.className = 'toast' + (isError ? ' error' : '');
  el.textContent = msg;
  root.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 250); }, 2800);
}

// ---------------- Sheet (modal inferior) ----------------
function openSheet(html) {
  // El contenido es una plantilla controlada por la aplicación; sus datos
  // dinámicos ya pasan por esc() y setHTML vuelve a sanitizar todo el markup.
  setHTML(document.getElementById('sheetRoot'), `<div class="sheet" id="activeSheet">${html}</div>`);
  document.getElementById('sheetBackdrop').classList.add('open');
  requestAnimationFrame(() => document.getElementById('activeSheet')?.classList.add('open'));
}
function closeSheet() {
  const closingSheet = document.getElementById('activeSheet');
  closingSheet?.classList.remove('open');
  document.getElementById('sheetBackdrop').classList.remove('open');
  setTimeout(() => { if (document.getElementById('activeSheet') === closingSheet) setHTML(document.getElementById('sheetRoot'), ''); }, 200);
}
document.getElementById('sheetBackdrop').addEventListener('click', closeSheet);

// ---------------- Negocio activo ----------------
function negocioNombre(id) {
  if (!id) return 'Todos los negocios';
  return state.negocios.find((n) => n.id === id)?.nombre || '—';
}
function aplicarClaseNegocio() {
  document.body.classList.remove('negocio-apple', 'negocio-indumentaria');
  const n = state.negocios.find((x) => x.id === state.negocioActual);
  if (n && /apple/i.test(n.nombre)) document.body.classList.add('negocio-apple');
  else if (n && /indument/i.test(n.nombre)) document.body.classList.add('negocio-indumentaria');
}
function setNegocio(negId) {
  state.negocioActual = negId;
  document.getElementById('negocioNombre').textContent = negocioNombre(negId);
  document.getElementById('brandMark').textContent = negId ? negocioNombre(negId)[0].toUpperCase() : 'Z';
  aplicarClaseNegocio();
  render();
}
function abrirSelectorNegocio() {
  const opciones = [{ id: '', nombre: 'Todos los negocios' }, ...state.negocios];
  openSheet(`
    <div class="sheet-handle"></div>
    <div class="sheet-title">Cambiar de negocio</div>
    <div class="sheet-sub">El dashboard, cobranza y calendario se filtran automáticamente.</div>
    ${opciones.map((n) => `
      <div class="list-item" data-action="elegir-negocio" data-id="${esc(n.id)}">
        <span class="avatar" style="background:${esc(n.color || 'var(--surface-2)')}22;color:${esc(n.color || 'var(--text-muted)')}">${esc(n.id ? n.nombre[0].toUpperCase() : '✦')}</span>
        <div class="list-item-body"><div class="list-item-title">${esc(n.nombre)}</div></div>
        ${(n.id || '') === (state.negocioActual || '') ? '<span class="badge badge-pagada">Activo</span>' : ''}
      </div>
    `).join('')}
    <button class="btn btn-secondary btn-block" style="margin-top:12px" data-action="abrir-crear-negocio">+ Crear negocio nuevo</button>
  `);
}
function abrirCrearNegocio() {
  closeSheet();
  setTimeout(() => openSheet(`
    <div class="sheet-handle"></div>
    <div class="sheet-title">Negocio nuevo</div>
    <div class="field"><label>Nombre</label><input id="nnNombre" placeholder="Ej: Zilky Reparaciones" /></div>
    <div class="field">
      <label>Color</label>
      <div class="tabs" id="nnColores">
        ${['#22D3B6', '#4C9BFF', '#F5A524', '#FB4B62', '#A78BFA'].map((c, i) => `<button type="button" data-color="${esc(c)}" class="${esc(i === 0 ? 'active' : '')}" style="background:${esc(c)}22;color:${esc(c)};border-color:${esc(c)}55">●</button>`).join('')}
      </div>
    </div>
    <div class="field-row">
      <div class="field"><label>Días de gracia</label><input type="number" id="nnGracia" value="7" /></div>
      <div class="field"><label>Mora (% por semana)</label><input type="number" id="nnMora" value="2" /></div>
    </div>
    <div class="sheet-actions">
      <button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>
      <button class="btn btn-primary" id="btnGuardarNegocio">Crear</button>
    </div>
  `), 210);
  setTimeout(() => {
    let colorElegido = '#22D3B6';
    document.getElementById('nnColores')?.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      document.querySelectorAll('#nnColores button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active'); colorElegido = b.dataset.color;
    });
    document.getElementById('btnGuardarNegocio')?.addEventListener('click', async () => {
      const nombre = document.getElementById('nnNombre').value.trim();
      if (!nombre) return toast('Ponele un nombre', true);
      try {
        const n = await api('/negocios', {
          method: 'POST',
          body: JSON.stringify({
            nombre, color: colorElegido,
            dias_gracia: Number(document.getElementById('nnGracia').value || 7),
            mora_valor: Number(document.getElementById('nnMora').value || 2),
          }),
        });
        state.negocios.push(n);
        closeSheet();
        toast(`"${nombre}" creado ✓`);
        setNegocio(n.id);
      } catch (err) { toast(err.message, true); }
    });
  }, 250);
}

// ---------------- Router ----------------
function parseHash() {
  const h = location.hash.replace(/^#\//, '') || 'inicio';
  return h.split('/').filter(Boolean);
}
window.addEventListener('hashchange', render);

async function render() {
  const parts = parseHash();
  const root = parts[0] || 'inicio';
  document.querySelectorAll('.nav-item').forEach((a) => a.classList.toggle('active', a.dataset.route === root));

  // Cada navegación tiene su propio contenedor: una respuesta tardía no
  // puede escribir datos del negocio anterior en la pantalla vigente.
  const view = document.createElement('div');
  document.getElementById('view').replaceChildren(view);
  setHTML(view, '<div class="skeleton">Cargando…</div>');

  const permisosRuta = {
    inicio: 'dashboard_financiero.ver', clientes: 'clientes.ver',
    cobrar: 'cobranzas.ver', calendario: 'cobranzas.ver',
    ventas: 'ventas.crear', productos: 'productos.ver',
    comprobantes: 'comprobantes.ver', empleados: 'empleados.gestionar',
  };
  const pedidosTiendanube = root === 'tiendanube' && parts.length === 2 && parts[1] === 'pedidos';
  if ((['configuracion','caja','contratos','exportaciones'].includes(root) || (root === 'tiendanube' && !pedidosTiendanube)) && state.usuario?.rol !== 'administrador') {
    setHTML(view, '<div class="empty-state"><p>Requiere administrador</p></div>');
    return;
  }
  const permisoRuta = root === 'comprobantes' && parts[1] === 'cliente' && parts[2] ? 'clientes.ver' : permisosRuta[root];
  if (permisoRuta && !puede(permisoRuta, root === 'empleados' ? null : state.negocioActual)) {
    setHTML(view, '<div class="empty-state"><p>No tenés permiso para realizar esta acción</p></div>');
    return;
  }

  if ((root === 'tienda' && !funcionOn('tienda')) || (root === 'tiendanube' && !funcionOn('tiendanube'))) { setHTML(view, notFound()); return; }
  try {
    if (root === 'suscripcion') { await viewSuscripcion(view); return; }
    if (root === 'plataforma') { await viewPlataforma(view); return; }
    if (root === 'inicio') await viewInicio(view);
    else if (root === 'clientes' && parts[1]) await viewClienteDetail(view, parts[1]);
    else if (root === 'clientes') await viewClientes(view);
    else if (root === 'cobrar') await viewCobrar(view);
    else if (root === 'calendario') await viewCalendario(view);
    else if (root === 'ventas' && parts[1] === 'historial') await viewHistorialVentas(view);
    else if (root === 'ventas') await viewVentaNueva(view, parts[1] === 'nueva' ? parts[2] || null : parts[1] || null);
    else if (root === 'productos') await viewProductos(view);
    else if (root === 'tienda') await viewTienda(view);
    else if (pedidosTiendanube) await viewTiendanubePedidos(view);
    else if (root === 'tiendanube' && parts.length === 2 && parts[1] === 'baseline') await viewTiendanube(view,'baseline');
    else if (root === 'tiendanube' && parts.length === 2 && parts[1] === 'privacidad') await viewTiendanube(view,'privacidad');
    else if (root === 'tiendanube') await viewTiendanube(view);
    else if (root === 'comprobantes') await viewComprobantes(view, parts[1] === 'cliente' ? parts[2] || null : null);
    else if (root === 'configuracion') await viewConfiguracion(view);
    else if (root === 'empleados') await viewEmpleados(view);
    else if (root === 'caja') await viewCaja(view);
    else if (root === 'exportaciones') { const {exportacionesView}=await import('./exportaciones.js'); await exportacionesView(view,{api,setHTML,negocio:state.negocioActual,toast}); }
    else if (root === 'comisiones') { const {comisionesView}=await import('./comisiones.js'); await comisionesView(view,{api,setHTML,negocio:state.negocioActual,admin:state.usuario?.rol==='administrador',toast,usuarioId:state.usuario?.id}); }
    else if (root === 'contratos') { const {contractsEditor}=await import('./contratosEditor.js'); await contractsEditor(view,{api,setHTML,negocios:state.negocios,negocioActual:state.negocioActual,toast}); }
    else if (root === 'mas') await viewMas(view);
    else setHTML(view, notFound());
  } catch (err) {
    setHTML(view, `<div class="empty-state"><p>${esc(err.message)}</p></div>`);
  }
}
const notFound = () => '<div class="empty-state"><p>No encontrado.</p></div>';

async function viewTiendanube(view,tipo='conexion') {
  const negocio=state.negocioActual,usuarioId=state.usuario?.id,token=getToken();
  const valid=()=>view.isConnected&&state.negocioActual===negocio&&getToken()===token&&state.usuario?.id===usuarioId&&state.usuario?.rol==='administrador';
  const scopedApi=async(path,options)=>{
    if(!valid())throw Error('La sesión o el negocio cambió.');
    const result=await api(path,options);
    if(!valid())throw Error('La sesión o el negocio cambió.');
    return result;
  };
  const component=tipo==='baseline'?(await import('./tiendanubeBaseline.js')).tiendanubeBaselineView:
    tipo==='privacidad'?(await import('./tiendanubePrivacidad.js')).tiendanubePrivacidadView:
      (await import('./tiendanubeAdmin.js')).tiendanubeAdminView;
  if(valid())await component(view,{api:scopedApi,setHTML,negocio,toast,admin:true,valid});
}

async function viewTiendanubePedidos(view) {
  const negocio=state.negocioActual,usuarioId=state.usuario?.id,rol=state.usuario?.rol,token=getToken();
  const permitted=()=>rol==='administrador'||(puede('tienda.pedidos',negocio)&&puede('ventas.crear',negocio));
  const valid=()=>view.isConnected&&state.negocioActual===negocio&&getToken()===token&&state.usuario?.id===usuarioId&&state.usuario?.rol===rol&&permitted();
  if(!negocio||!permitted()){setHTML(view,'<div class="empty-state"><p>Elegí un negocio en el que tengas permiso para gestionar pedidos y ventas.</p></div>');return;}
  const scopedApi=async(path,options)=>{if(!valid())throw Error('La sesión o el negocio cambió.');const result=await api(path,options);if(!valid())throw Error('La sesión o el negocio cambió.');return result;};
  const {tiendanubePedidosView}=await import('./tiendanubePedidos.js');
  if(valid())await tiendanubePedidosView(view,{api:scopedApi,setHTML,negocio,usuarioId,admin:rol==='administrador',puede,valid});
}

async function viewTienda(view) {
  const negocio=state.negocioActual,usuario=state.usuario,token=getToken(),usuarioId=state.usuario?.id,rol=state.usuario?.rol;
  if(!negocio){setHTML(view,'<div class="empty-state"><p>Elegí un negocio en Cambiar para administrar su tienda web.</p></div>');return;}
  const permitido=()=>puede('tienda.editar',negocio)||puede('tienda.pedidos',negocio);
  if(!permitido()){setHTML(view,'<div class="empty-state"><p>No tenés permiso para administrar la tienda de este negocio.</p></div>');return;}
  const valid=()=>view.isConnected&&getToken()===token&&state.negocioActual===negocio&&state.usuario?.id===usuarioId&&state.usuario?.rol===rol&&permitido();
  async function requestFile(path,opts={}) {
    if(!valid())throw new Error('La sesión o el negocio cambió. Volvé a abrir la tienda.');
    const res=await fetch('/api'+path,{...opts,headers:{Authorization:'Bearer '+token,...opts.headers}});
    if(!res.ok){let error;try{error=await res.json();}catch{}throw Object.assign(new Error(error?.error||'No se pudo completar la operación'),{status:res.status});}
    if(!valid())throw new Error('La sesión o el negocio cambió. Volvé a abrir la tienda.');
    return res;
  }
  const upload=async(path,file,{solicitudId}={})=>{
    const res=await requestFile(path,{method:'POST',headers:{'Content-Type':file.type||'application/octet-stream','X-Filename':encodeURIComponent(file.name||'archivo'),...(solicitudId?{'X-Solicitud-Id':solicitudId}:{})},body:file});return res.json();
  };
  const mediaPreview=async path=>(await requestFile(path)).blob();
  const download=async(path,filename='contactos-tienda.csv')=>{
    const blob=await(await requestFile(path)).blob();if(!valid())return;
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  const {tiendaAdminView}=await import('./tiendaAdmin.js?v=20261102-cobros-encargos');
  if(valid())await tiendaAdminView(view,{api,setHTML,toast,negocio,admin:usuario?.rol==='administrador',puede,usuario,valid,refresh:render,upload,mediaPreview,download});
}

async function viewHistorialVentas(view) {
  const token=getToken(),negocio=state.negocioActual,usuarioId=state.usuario?.id,rol=state.usuario?.rol;
  const isCurrent=()=>view.isConnected&&getToken()===token&&state.negocioActual===negocio&&state.usuario?.id===usuarioId&&state.usuario?.rol===rol;
  const {ventasHistorial}=await import('./ventasHistorial.js?v=20261019-venta-error');
  if(isCurrent())await ventasHistorial(view,{api,setHTML,negocio,admin:rol==='administrador',toast,usuarioId,isCurrent});
}

async function abrirEliminarVentaError(ventaId,negocio) {
  if(state.usuario?.rol!=='administrador')return toast('Requiere administrador',true);
  const token=getToken(),scope=state.negocioActual,usuarioId=state.usuario.id;
  openSheet('<div id="ventaErrorPanel"><p>Cargando revisión…</p></div><button class="btn btn-secondary" style="margin-top:14px" data-action="cerrar-sheet">Cancelar</button>');
  const sheet=document.getElementById('activeSheet'),view=sheet.querySelector('#ventaErrorPanel');
  const isCurrent=()=>view.isConnected&&sheet.isConnected&&document.getElementById('activeSheet')===sheet&&document.getElementById('sheetBackdrop').classList.contains('open')&&getToken()===token&&state.negocioActual===scope&&state.usuario?.id===usuarioId&&state.usuario?.rol==='administrador';
  try{
    const {eliminarVentaPorError}=await import('./ventaError.js?v=20261019-venta-error');
    if(isCurrent())await eliminarVentaPorError(view,{api,setHTML,negocio,ventaId,usuarioId,admin:true,toast,isCurrent,onSuccess:()=>{if(isCurrent()){closeSheet();render();}}});
  }catch(error){if(isCurrent())setHTML(view,`<p>${esc(error.message)}</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cerrar</button>`);}
}

// ---------------- Vista: Inicio (dashboard) ----------------
async function viewInicio(view) {
  if(state.usuario?.rol!=='administrador')return setHTML(view,'<div class="empty-state"><p>Requiere administrador</p></div>');
  const token=getToken(),negocio=state.negocioActual,usuarioId=state.usuario.id;
  const vigente=()=>view.isConnected&&getToken()===token&&state.negocioActual===negocio&&state.usuario?.rol==='administrador'&&state.usuario.id===usuarioId;
  if(!vigente())return;
  let r;
  try{r=await api(`/dashboard/resumen${negocio?`?negocio_id=${encodeURIComponent(negocio)}`:''}`,{cache:'no-store'});}catch(error){if(vigente())throw error;return;}
  if(!vigente())return;
  setHTML(view, `
    <div class="dashboard-heading"><h1>Resumen financiero</h1><button type="button" class="btn btn-secondary" data-dashboard-refresh>Actualizar</button></div>
    ${proyeccionCobrosHtml(r.proyeccionCobros)}
    <div class="section-title">Indicadores ${esc(negocio ? '· ' + negocioNombre(negocio) : 'generales')}</div>
    <div class="kpi-grid">
      <div class="kpi kpi-wide">
        <div><div class="kpi-label">Vendido (total)</div><div class="kpi-value">${esc(formatARS(r.vendidoTotalCentavos))}</div></div>
        <div style="text-align:right"><div class="kpi-label">Cobrado este mes</div><div class="kpi-value accent">${esc(formatARS(r.cobradoMesCentavos))}</div></div>
      </div>
      <div class="kpi"><div class="kpi-label">Cobrado hoy</div><div class="kpi-value">${esc(formatARS(r.cobradoHoyCentavos))}</div></div>
      <div class="kpi"><div class="kpi-label">Por cobrar hoy</div><div class="kpi-value">${esc(formatARS(r.porCobrarHoyCentavos))}</div></div>
      <div class="kpi"><div class="kpi-label">Saldo pendiente total</div><div class="kpi-value">${esc(formatARS(r.saldoPendienteTotalCentavos))}</div></div>
      <div class="kpi"><div class="kpi-label">Saldo vencido</div><div class="kpi-value ${esc(r.saldoVencidoCentavos > 0 ? 'danger' : '')}">${esc(formatARS(r.saldoVencidoCentavos))}</div></div>
      <div class="kpi"><div class="kpi-label">Clientes en mora</div><div class="kpi-value ${esc(r.clientesEnMora > 0 ? 'danger' : '')}">${esc(r.clientesEnMora)}</div></div>
      <div class="kpi"><div class="kpi-label">Monto en riesgo</div><div class="kpi-value danger">${esc(formatARS(r.montoEnRiesgoCentavos))}</div></div>
      <div class="kpi kpi-wide">
        <div><div class="kpi-label">Ventas activas</div><div class="kpi-value">${esc(r.ventasActivas)}</div></div>
        <div style="text-align:right"><div class="kpi-label">Ventas finalizadas</div><div class="kpi-value">${esc(r.ventasFinalizadas)}</div></div>
      </div>
    </div>
    ${r.porNegocio ? `
      <div class="section-title">Por negocio (cobrado este mes)</div>
      <div class="negocio-split">
        ${r.porNegocio.map((n) => `
          <div class="negocio-chip" data-action="ir-negocio" data-id="${esc(n.negocio_id)}">
            <span class="lbl"><span class="dot" style="background:${esc(n.color)}"></span>${esc(n.nombre)}</span>
            <div class="val">${esc(formatARS(n.cobradoMesCentavos))}</div>
            <div class="lbl" style="margin-top:2px">vendido: ${esc(formatARS(n.vendidoTotalCentavos))}</div>
          </div>
        `).join('')}
      </div>
    ` : ''}
    <div class="section-title">Accesos rápidos</div>
    <div class="quick-actions">
      <a class="btn btn-secondary" href="#/cobrar">${iconCobrar()}Cobrar</a>
      <a class="btn btn-secondary" href="#/calendario">${iconCalendario()}Calendario</a>
      <a class="btn btn-secondary" href="#/ventas/nueva">${iconVenta()}Nueva venta</a>
      <a class="btn btn-secondary" href="#/clientes">${iconClientes()}Clientes</a>
    </div>
  `);
  conectarProyeccionCobros(view,r.proyeccionCobros,vigente);
  let actualizando=false;
  view.querySelectorAll('[data-dashboard-refresh]').forEach(button=>button.addEventListener('click',async()=>{
    if(actualizando||!vigente())return;
    actualizando=true;view.querySelectorAll('[data-dashboard-refresh]').forEach(el=>el.disabled=true);
    try{await viewInicio(view);}catch(error){if(vigente()){toast(error.message,true);view.querySelectorAll('[data-dashboard-refresh]').forEach(el=>el.disabled=false);}}
    finally{actualizando=false;}
  }));
}

function indiceMesProyeccion(mes) {
  if(typeof mes!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)||Number(mes.slice(0,4))<1)return null;
  return Number(mes.slice(0,4))*12+Number(mes.slice(5,7))-1;
}
function mesProyeccion(indice) {
  return `${String(Math.floor(indice/12)).padStart(4,'0')}-${String(indice%12+1).padStart(2,'0')}`;
}
function nombreMesProyeccion(mes) {
  if(indiceMesProyeccion(mes)===null)return 'Mes sin fecha';
  return `${['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'][Number(mes.slice(5,7))-1]} de ${mes.slice(0,4)}`;
}
function modeloProyeccionCobros(p) {
  if(!p||indiceMesProyeccion(p.desdeMes)===null)return null;
  const inicio=indiceMesProyeccion(p.desdeMes),meses=new Map();
  for(const mes of p.meses||[]){const indice=indiceMesProyeccion(mes.mes);if(indice!==null&&indice>=inicio)meses.set(indice,mes);}
  let ultimo=Math.max(inicio+11,indiceMesProyeccion(p.hastaMes)??inicio);
  for(const indice of meses.keys())ultimo=Math.max(ultimo,indice);
  return {inicio,ultimo,meses,paginas:Math.ceil((ultimo-inicio+1)/12)};
}
function proyeccionCobrosContenido(p,modelo,pagina=0,seleccion=modelo.inicio,detalleAbierto=false) {
  const inicioPagina=modelo.inicio+pagina*12,finPagina=Math.min(modelo.ultimo,inicioPagina+11);
  const cuotas=n=>`${Number.isSafeInteger(n)?n:0} ${n===1?'cuota pendiente':'cuotas pendientes'}`;
  const elegido=modelo.meses.get(seleccion)||{pendienteCentavos:0,cuotas:0,vencidoCentavos:0};
  const metricas=[
    ['mesActual','Por cobrar este mes',p.mesActual],
    ['mesSiguiente','Próximo mes',p.mesSiguiente],
    ['proximos7Dias','Próximos 7 días',p.proximos7Dias],
    ['proximos14Dias','Próximos 14 días',p.proximos14Dias],
  ];
  return `<h2 id="proyeccionTitulo">Cobros previstos</h2>
    <div class="projection-grid">${metricas.map(([key,titulo,m={}])=>`<article class="projection-metric" data-projection-metric="${esc(key)}"><h3>${esc(titulo)}</h3>
      <div class="projection-amount">${esc(formatARS(m.pendienteCentavos))}</div><p>${esc(cuotas(m.cuotas))}</p>
    </article>`).join('')}</div>
    <div class="projection-month-picker"><label for="proyeccionMes">Consultar un mes<input id="proyeccionMes" type="month" min="${esc(mesProyeccion(modelo.inicio))}" max="${esc(mesProyeccion(modelo.ultimo))}" value="${esc(mesProyeccion(seleccion))}"></label>
      <div class="projection-shortcuts">${[[1,'Mes siguiente'],[2,'En 2 meses'],[3,'En 3 meses']].map(([offset,titulo])=>`<button type="button" class="btn btn-secondary" data-projection-offset="${offset}" aria-pressed="${seleccion===modelo.inicio+offset?'true':'false'}">${esc(titulo)}</button>`).join('')}</div>
    </div>
    <div class="projection-selected" data-projection-selected aria-live="polite"><div><p>Por cobrar en <strong>${esc(nombreMesProyeccion(mesProyeccion(seleccion)))}</strong></p><p>${esc(cuotas(elegido.cuotas))}</p></div><strong class="projection-selected-amount">${esc(formatARS(elegido.pendienteCentavos))}</strong></div>
    <p class="projection-cutoff">Al ${esc(fmtFecha(p.fechaCorte))} · ${esc(state.negocioActual?negocioNombre(state.negocioActual):'Todos los negocios')}</p>
    <p class="projection-help">Capital pendiente según vencimiento. No incluye mora ni ventas futuras. Los vencidos no se suman a 7/14 días.</p>
    ${p.mesActual?.vencidoCentavos>0?`<p class="projection-overdue-tag">Este mes incluye ${esc(formatARS(p.mesActual.vencidoCentavos))} vencidos.</p>`:''}
    <p class="projection-help projection-range">7 días: del ${esc(fmtFecha(p.proximos7Dias?.desde))} al ${esc(fmtFecha(p.proximos7Dias?.hasta))}. 14 días: del ${esc(fmtFecha(p.proximos14Dias?.desde))} al ${esc(fmtFecha(p.proximos14Dias?.hasta))}. Hoy incluido. Los próximos 14 días incluyen los próximos 7 días; los importes no se suman entre sí.</p>
    <p class="projection-overdue">Capital vencido de todos los meses: <strong>${esc(formatARS(p.vencidoTotalCentavos))}</strong></p>
    <details class="projection-detail" data-projection-detail ${detalleAbierto?'open':''}><summary>Ver detalle de meses</summary>
    <p class="projection-help" data-projection-range>${esc(nombreMesProyeccion(mesProyeccion(inicioPagina)))} a ${esc(nombreMesProyeccion(mesProyeccion(finPagina)))} · Página ${pagina+1} de ${modelo.paginas}</p>
    <div class="projection-months" data-projection-months>${Array.from({length:finPagina-inicioPagina+1},(_,i)=>{
      const indice=inicioPagina+i,mes=modelo.meses.get(indice)||{pendienteCentavos:0,cuotas:0,vencidoCentavos:0},fecha=mesProyeccion(indice);
      return `<div class="projection-month${indice===seleccion?' projection-month-selected':''}" data-projection-month="${esc(fecha)}" ${indice===seleccion?'aria-current="date"':''}><div><strong>${esc(nombreMesProyeccion(fecha))}</strong><p>${esc(cuotas(mes.cuotas))}</p>${mes.vencidoCentavos>0?`<p class="projection-overdue-tag">Vencido: ${esc(formatARS(mes.vencidoCentavos))}</p>`:''}</div><div class="projection-month-amount">${esc(formatARS(mes.pendienteCentavos))}</div></div>`;
    }).join('')}</div>
    <div class="projection-nav"><button type="button" class="btn btn-secondary" data-projection-prev ${pagina===0?'disabled':''}>12 meses anteriores</button><button type="button" class="btn btn-secondary" data-projection-next ${pagina>=modelo.paginas-1?'disabled':''}>12 meses siguientes</button></div>
    <p class="projection-help">Podés recorrer todos los meses hasta ${esc(nombreMesProyeccion(mesProyeccion(modelo.ultimo)))}. Es una previsión de cobros; no representa facturación fiscal.</p></details>`;
}
function proyeccionCobrosHtml(p) {
  if(state.usuario?.rol!=='administrador')return '';
  const modelo=modeloProyeccionCobros(p);
  if(!modelo)return '<section class="cash-projection" data-projection-unavailable role="status"><h2>Cobros previstos</h2><p>No se pudo cargar la previsión de cobros. Actualizá el resumen para volver a intentarlo.</p><button type="button" class="btn btn-secondary" data-dashboard-refresh>Actualizar resumen</button></section>';
  return `<section class="cash-projection" data-cash-projection aria-labelledby="proyeccionTitulo">${proyeccionCobrosContenido(p,modelo)}</section>`;
}
function conectarProyeccionCobros(view,p,vigente) {
  const section=view.querySelector('[data-cash-projection]'),modelo=modeloProyeccionCobros(p);
  if(!section||!modelo||!vigente())return;
  let pagina=0,seleccion=modelo.inicio;
  const actualizar=(nueva,nuevaSeleccion=seleccion)=>{
    if(!vigente()||!section.isConnected||!Number.isInteger(nueva)||nueva<0||nueva>=modelo.paginas)return;
    const abierto=section.querySelector('[data-projection-detail]')?.open===true;
    pagina=nueva;seleccion=nuevaSeleccion;setHTML(section,proyeccionCobrosContenido(p,modelo,pagina,seleccion,abierto));
  };
  section.addEventListener('click',event=>{
    const button=event.target.closest('[data-projection-prev],[data-projection-next],[data-projection-offset]');if(!button||button.disabled||!section.contains(button)||!vigente())return;
    if(button.hasAttribute('data-projection-offset')){
      const offset=Number(button.dataset.projectionOffset);if(![1,2,3].includes(offset))return;
      actualizar(Math.floor(offset/12),modelo.inicio+offset);section.querySelector(`[data-projection-offset="${offset}"]`)?.focus();return;
    }
    const anterior=button.hasAttribute('data-projection-prev');actualizar(pagina+(anterior?-1:1));
    section.querySelector(anterior?'[data-projection-prev]':'[data-projection-next]')?.focus();
  });
  section.addEventListener('change',event=>{
    if(event.target.id!=='proyeccionMes'||!vigente())return;
    const indice=indiceMesProyeccion(event.target.value);
    if(indice===null||indice<modelo.inicio||indice>modelo.ultimo){event.target.value=mesProyeccion(seleccion);return;}
    actualizar(Math.floor((indice-modelo.inicio)/12),indice);
    section.querySelector('#proyeccionMes')?.focus();
  });
}

// ---------------- Vista: Clientes (global) ----------------
async function viewClientes(view, q = '') {
  const puedeVerCobranzas = puede('cobranzas.ver');
  if (!puedeVerCobranzas) state.clientesTab = 'todos';
  setHTML(view, `
    <div class="section-title">Clientes</div>
    <div class="search-box">${iconSearch()}<input id="clienteSearch" placeholder="Buscar por nombre, DNI, teléfono o Instagram" value="${esc(q)}" /></div>
    <div class="tabs" id="clientesTabs">
      <button data-tab="todos" class="${esc(state.clientesTab === 'todos' ? 'active' : '')}">Todos</button>
      ${puedeVerCobranzas ? `<button data-tab="deuda" class="${esc(state.clientesTab === 'deuda' ? 'active' : '')}">Con deuda</button>
      <button data-tab="finalizados" class="${esc(state.clientesTab === 'finalizados' ? 'active' : '')}">Finalizados${esc(state.negocioActual ? '' : ' (elegí negocio)')}</button>` : ''}
    </div>
    <div id="clientesList"><div class="skeleton">Buscando…</div></div>
  `);
  const input = document.getElementById('clienteSearch');
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  let t;
  const list = view.querySelector('#clientesList');
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => renderClientesList(input.value.trim(), list), 220); });
  document.getElementById('clientesTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.clientesTab = b.dataset.tab;
    document.querySelectorAll('#clientesTabs button').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    renderClientesList(input.value.trim(), list);
  });
  await renderClientesList(q, list);
}

const solicitudesClientes = new WeakMap();
async function renderClientesList(q, list = document.getElementById('clientesList')) {
  if (!list?.isConnected) return;
  const solicitud = {};
  solicitudesClientes.set(list, solicitud);
  const vigente = () => list.isConnected && solicitudesClientes.get(list) === solicitud;
  setHTML(list, '<div class="skeleton">Buscando…</div>');
  try {
    if (state.clientesTab === 'finalizados' && !state.negocioActual) {
      setHTML(list, `<div class="empty-state"><p>Elegí un negocio arriba para ver esta lista.</p></div>`);
      return;
    }

    if (state.clientesTab === 'finalizados') {
      const resultado = await api(`/clientes/finalizados?negocio_id=${state.negocioActual}`);
      if (!vigente()) return;
      const busqueda = q.trim().toLowerCase();
      const finalizados = busqueda ? resultado.filter(c =>
        [c.nombre, c.apellido, c.dni, c.telefono, c.instagram].some(valor => String(valor || '').toLowerCase().includes(busqueda))
      ) : resultado;
      setHTML(list, !finalizados.length ? `<div class="empty-state"><p>${busqueda ? 'No hay clientes finalizados que coincidan.' : 'Todavía nadie terminó de pagar acá.'}</p></div>` : finalizados.map((c) => `
        <div class="list-item" data-action="ver-cliente" data-id="${esc(c.id)}">
          <span class="avatar">${esc(iniciales(c.nombre, c.apellido))}</span>
          <div class="list-item-body">
            <div class="list-item-title">${esc(c.nombre)} ${esc(c.apellido || '')}</div>
            <div class="list-item-sub">${esc(c.total_compras)} compra(s) · última: ${esc(fmtFecha(c.ultima_compra))}</div>
          </div>
          <span class="chev">${iconChevron()}</span>
        </div>
      `).join(''));
      return;
    }

    const params=new URLSearchParams();
    if(q)params.set('q',q);
    if(state.negocioActual)params.set('negocio_id',state.negocioActual);
    if(state.clientesTab==='deuda')params.set('con_deuda','1');
    const filtrados=await api(`/clientes?${params}`);
    if (!vigente()) return;

    if (!filtrados.length) {
      setHTML(list, `<div class="empty-state">${iconClientes(40)}<p>No hay clientes${esc(q ? ' que coincidan' : ' todavía')}.</p></div>`);
      return;
    }
    setHTML(list, filtrados.map((c) => `
      <div class="list-item" data-action="ver-cliente" data-id="${esc(c.id)}">
        <span class="avatar">${esc(iniciales(c.nombre, c.apellido))}</span>
        <div class="list-item-body">
          <div class="list-item-title">${esc(c.nombre)} ${esc(c.apellido || '')}</div>
          <div class="list-item-sub">${esc(c.telefono ? '📞 ' + c.telefono : '')}${esc(c.instagram ? ' · ' + c.instagram : '')}</div>
        </div>
        <span class="chev">${iconChevron()}</span>
      </div>
    `).join(''));
  } catch (err) {
    if (vigente()) setHTML(list, `<div class="empty-state"><p>${esc(err.message)}</p></div>`);
  }
}

// ---------------- Vista: Detalle de cliente ----------------
function accionesClienteHtml(c) {
  return `
    <div class="quick-actions" style="margin-top:14px">
      <a class="btn btn-secondary" href="${esc(waLink(c.whatsapp || c.telefono, mensajeSaludo(c)))}" target="_blank" rel="noopener noreferrer">${iconWhatsapp()}WhatsApp</a>
      <a class="btn btn-secondary" href="tel:${esc(c.telefono || '')}">${iconLlamar()}Llamar</a>
      <a class="btn btn-secondary" href="#/ventas/nueva/${esc(c.id)}">${iconVenta()}Nueva venta</a>
      <button class="btn btn-secondary" data-action="editar-seguimiento" data-id="${esc(c.id)}">${iconNota()}Seguimiento</button>
      <button class="btn btn-secondary" data-action="editar-cliente" data-id="${esc(c.id)}">Editar datos</button>
      ${state.usuario?.rol==='administrador'?`<button class="btn btn-secondary" data-action="eliminar-cliente" data-id="${esc(c.id)}">Eliminar cliente</button>`:''}
      ${state.negocioActual && puede('clientes.ver') ? `<a class="btn btn-secondary" href="#/comprobantes/cliente/${esc(c.id)}">${iconNota()}Comprobantes</a>` : ''}
    </div>
  `;
}

function datosClienteHtml(c) {
  const datos = [
    ['DNI', c.dni], ['Teléfono', c.telefono], ['WhatsApp', c.whatsapp],
    ['Instagram', c.instagram], ['Dirección', c.direccion], ['Ciudad', c.ciudad],
    ['Provincia', c.provincia], ['Nacimiento', c.fecha_nacimiento ? fmtFecha(c.fecha_nacimiento) : ''],
    ['Trabajo', c.trabajo], ['Frecuencia de pago', c.frecuencia_pago], ['Notas', c.notas],
  ].filter(([, valor]) => valor !== null && valor !== undefined && String(valor).trim());
  const estados = { contactado: 'Contactado', no_interesado: 'No interesado', volver_a_contactar: 'Volver a contactar' };
  return `
    <details class="client-section" open>
      <summary>Datos personales</summary>
      ${datos.length ? `<dl class="client-data">${datos.map(([nombre, valor]) => `<div><dt>${esc(nombre)}</dt><dd>${esc(valor)}</dd></div>`).join('')}</dl>` : '<p class="field-hint">Sin datos adicionales registrados.</p>'}
    </details>
    <details class="client-section">
      <summary>Seguimiento comercial${c.seguimiento_estado ? ` · ${esc(estados[c.seguimiento_estado] || c.seguimiento_estado)}` : ''}</summary>
      <p>${esc(c.seguimiento_nota || 'Sin nota de seguimiento.')}</p>
      ${c.seguimiento_fecha ? `<p class="field-hint">Última actualización: ${esc(fmtFecha(c.seguimiento_fecha))}</p>` : ''}
    </details>
  `;
}

async function viewClienteDetail(view, id) {
  const filtro = state.negocioActual ? `?negocio_id=${state.negocioActual}` : '';
  const c = await api(`/clientes/${id}${filtro}`);
  if (!view.isConnected) return;
  state.fichaCliente = c;
  const riesgoClass = { bajo: 'riesgo-bajo', medio: 'riesgo-medio', alto: 'riesgo-alto', critico: 'riesgo-critico' }[c.riesgo?.nivel] || 'riesgo-bajo';
  const h = c.historial;
  const cabecera = `
    <a class="btn btn-ghost" href="#/clientes">${iconChevronLeft()}Volver a clientes</a>
    <div class="profile-header">
      <span class="avatar">${esc(iniciales(c.nombre, c.apellido))}</span>
      <div><div class="profile-name">${esc(c.nombre)} ${esc(c.apellido || '')}</div><div class="profile-sub">${esc(c.telefono || 'Sin teléfono')} ${esc(c.instagram ? '· ' + c.instagram : '')}</div></div>
    </div>
    <p class="field-hint">Ficha del cliente · ${esc(state.negocioActual ? negocioNombre(state.negocioActual) : 'Negocios autorizados')}</p>
    <div class="tabs" style="margin-top:14px">
      <button data-action="ver-cliente-negocio" data-id="" class="${esc(!state.negocioActual ? 'active' : '')}">Todos los autorizados</button>
      ${state.negocios.filter(n => puede('clientes.ver', n.id)).map((n) => `<button data-action="ver-cliente-negocio" data-id="${esc(n.id)}" data-cid="${esc(c.id)}" class="${esc(state.negocioActual === n.id ? 'active' : '')}">${esc(n.nombre)}</button>`).join('')}
    </div>
    ${accionesClienteHtml(c)}
    ${datosClienteHtml(c)}
  `;
  if(!h){setHTML(view, `${cabecera}<p>No tenés permiso para ver el historial financiero de este cliente.</p>`);return;}

  setHTML(view, `${cabecera}
    ${gestionCobranzaHtml(c)}
    <div class="debt-hero">
      <div class="lbl">Deuda ${esc(state.negocioActual ? 'en ' + negocioNombre(state.negocioActual) : 'en los negocios autorizados')}</div>
      <div class="amt">${esc(formatARS(c.deudaTotalCentavos))}</div>
      ${deudaDesgloseHtml(c)}
      ${saldoFavorHtml(c)}
      ${pagoGeneralBotonHtml(c)}
      <div class="meta">
        ${vencimientosClienteHtml(c)}
        &nbsp;·&nbsp; <span class="badge badge-${esc(riesgoClass)}">Riesgo ${esc(c.riesgo?.nivel || 'bajo')}</span>
      </div>
    </div>

    <details class="client-section">
    <summary>Historial financiero</summary>
    <div class="card">
      <div class="cuota-row"><div class="cn">Compras</div><div class="amt">${esc(h.cantidadCompras)}</div></div>
      <div class="cuota-row"><div class="cn">Cuotas pagadas a tiempo / tarde</div><div class="amt">${esc(h.cuotasPagadasATiempo)} / ${esc(h.cuotasPagadasTarde)}</div></div>
      ${h.cuotasPagadas > 0 ? `<div class="cuota-row"><div class="cn">Cuotas pagadas a tiempo (%)</div><div class="amt">${esc(Math.round(100*h.cuotasPagadasATiempo/h.cuotasPagadas))}%</div></div>` : ''}
      <div class="cuota-row"><div class="cn">Atraso promedio / máximo</div><div class="amt">${esc(h.atrasoPromedioDias)}d / ${esc(h.atrasoMaximoDias)}d</div></div>
      <div class="cuota-row"><div class="cn">Total cobrado histórico</div><div class="amt">${esc(formatARS(h.totalCobradoCentavos))}</div></div>
      <div class="cuota-row"><div class="cn">Compras finalizadas</div><div class="amt">${esc(h.comprasFinalizadas)}</div></div>
      <div class="cuota-row"><div class="cn">Última compra / último pago</div><div class="amt" style="font-size:12px">${esc(fmtFecha(h.fechaUltimaCompra))} · ${esc(fmtFecha(h.fechaUltimoPago))}</div></div>
    </div>
    </details>

    <details class="client-section" open>
    <summary>Financiaciones y cuotas (${esc(c.creditos.length)})</summary>
    ${c.creditos.length === 0 ? `<div class="empty-state"><p>${c.pagos.some(p=>p.tipo==='pedido_web')?'No tiene financiaciones registradas': 'Todavía no compró nada'}${esc(state.negocioActual ? ' en ' + negocioNombre(state.negocioActual) : '')}.</p></div>` : c.creditos.map((cr) => creditoCardHtml(cr, c.pagos)).join('')}
    </details>

    <details class="client-section">
    <summary>Historial de pagos (${esc(c.pagos.length)})</summary>
    ${c.pagos.length === 0 ? `<div class="empty-state"><p>Sin pagos registrados.</p></div>` : `
      <div class="card">
        ${c.pagos.map(p=>pagoHistorialHtml(p)).join('')}
      </div>
    `}
    </details>
  `);
}

// Separa la deuda total en capital y mora con el mismo criterio que el backend
// (cuotas sin estado manual), y muestra aparte lo que ya está vencido para cobrar.
function deudaDesgloseHtml(c) {
  const cuotas = (c.creditos || []).flatMap(cr => cr.cuotas || []).filter(cu => !cu.estado_manual);
  const capital = cuotas.reduce((s, cu) => s + Math.max(0, cu.saldo_pendiente_centavos || 0), 0);
  const mora = cuotas.reduce((s, cu) => s + Math.max(0, cu.moraPendiente || 0), 0);
  const compras = (c.creditos || []).filter(cr => !['anulada','devuelta'].includes(cr.venta_estado) && (cr.cuotas || []).some(cu => !cu.estado_manual && ((cu.saldo_pendiente_centavos || 0) > 0 || (cu.moraPendiente || 0) > 0))).length;
  const exigible = Number.isSafeInteger(c.saldoExigibleCentavos) ? c.saldoExigibleCentavos : null;
  return `<div class="debt-desglose">
    <div><span>Capital</span><strong>${esc(formatARS(capital))}</strong></div>
    <div class="${esc(mora > 0 ? 'dato-mal' : '')}"><span>Mora</span><strong>${esc(formatARS(mora))}</strong></div>
    ${exigible !== null ? `<div class="${esc(exigible > 0 ? 'dato-alerta' : '')}"><span>Vencido a cobrar</span><strong>${esc(formatARS(exigible))}</strong></div>` : `<div><span>Compras con deuda</span><strong>${esc(compras)}</strong></div>`}
  </div>`;
}
const MEDIO_LABEL={efectivo:'Efectivo',transferencia:'Transferencia',tarjeta:'Tarjeta',mercado_pago:'Mercado Pago',otro:'Otro',saldo_a_favor:'Saldo a favor descontado',no_especificado:'Sin especificar'};
const medioPago=m=>MEDIO_LABEL[m]||m||'';
function etiquetaPago(tipo) { return tipo==='entrega_inicial'?'Entrega inicial':tipo==='pedido_web'?'Cobro de pedido web':'Pago de cuota'; }
function pagoHistorialHtml(p) {
  const momento=fechaHoraPagoAR(p.fecha_hora);
  const desglose=Number.isSafeInteger(p.capital_aplicado_centavos)&&Number.isSafeInteger(p.mora_aplicada_centavos);
  return `<div class="hist-row" style="display:block">
    <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;flex-wrap:wrap">
      <div style="min-width:0;flex:1 1 150px"><div class="hd">${esc(etiquetaPago(p.tipo))} · ${esc(medioPago(p.medio_pago))}${p.anulado?' · <span style="color:var(--danger)">ANULADO</span>':''}</div>
        <div class="hm">${esc(fmtFecha(momento.fecha))} ${esc(momento.hora.slice(0,5))}</div></div>
      <div class="amt" style="white-space:nowrap;${esc(p.anulado?'color:var(--text-faint);text-decoration:line-through':'')}">+${esc(formatARS(p.monto_centavos))}</div>
    </div>
    ${!['entrega_inicial','pedido_web'].includes(p.tipo)&&desglose?`<p class="field-hint" style="margin:8px 0">Aplicado a capital: ${esc(formatARS(p.capital_aplicado_centavos))} · A mora: ${esc(formatARS(p.mora_aplicada_centavos))}${p.remanente_centavos>0?` · A saldo a favor: ${esc(formatARS(p.remanente_centavos))}`:''}${p.anulado?' · Aplicación anulada.':''}</p>`:''}
    ${p.tipo==='pedido_web'?'<p class="field-hint">Cobro registrado desde Tienda web y pedidos.</p>':''}
    ${(p.aplicaciones||[]).length?`<details style="margin-top:8px"><summary>Ver aplicación del pago</summary>${p.aplicaciones.map(a=>`<p class="field-hint">Cuota ${esc(a.numero)} · Capital: ${esc(formatARS(a.capital_centavos))} · Mora: ${esc(formatARS(a.interes_mora_centavos))}</p>`).join('')}</details>`:''}
    ${state.usuario?.rol==='administrador'&&p.tipo!=='pedido_web'&&!p.anulado&&p.id&&p.negocio_id?`<button class="btn btn-secondary" style="margin-top:10px" data-action="corregir-fecha-pago" data-id="${esc(p.id)}" data-negocio="${esc(p.negocio_id)}">Corregir fecha del pago</button>`:''}
    ${(p.correcciones_fecha||[]).length?`<details style="margin-top:10px"><summary>Correcciones de fecha (${esc(p.correcciones_fecha.length)})</summary>${p.correcciones_fecha.map(c=>{
      const anterior=fechaHoraPagoAR(c.fecha_anterior),nueva=fechaHoraPagoAR(c.fecha_nueva);
      return `<p class="field-hint">${esc(fmtFecha(c.fecha_hora))} · ${esc(c.autor||'Administrador')}<br>${esc(fmtFecha(anterior.fecha))} ${esc(anterior.hora)} → ${esc(fmtFecha(nueva.fecha))} ${esc(nueva.hora)} (Argentina)<br>${esc(c.motivo)}</p>`;
    }).join('')}</details>`:''}
  </div>`;
}

function gestionCobranzaHtml(c) {
  const gestiones=c.gestionCobranza||[];
  if(!gestiones.length)return '';
  const admin=state.usuario?.rol==='administrador';
  return `<details class="client-section" ${gestiones.some(g=>g.gestion_especial===1)?'open':''}>
    <summary>Gestión de cobranza y antecedentes</summary>
    ${gestiones.map(g=>`<div class="card"><strong>${esc(negocioNombre(g.negocio_id))} · ${g.gestion_especial===1?'Gestión especial':'Cobranza normal'}</strong>
      <p>Modo: ${esc(modosCobranza[g.modo]||'Revisión')}</p>
      ${puede('clientes.editar',g.negocio_id)&&puede('cobranzas.ver',g.negocio_id)?`<button class="btn btn-secondary" data-action="contactos-cobranza" data-id="${esc(c.id)}" data-negocio="${esc(g.negocio_id)}">Gestionar contactos</button>`:''}
      ${admin?`<button class="btn btn-secondary" data-action="whatsapp-preparacion" data-id="${esc(c.id)}" data-negocio="${esc(g.negocio_id)}">Previsualizar automatización</button>`:''}
      ${historialContactosHtml(c,g.negocio_id)}
      ${(g.historialModo||[]).length?`<details><summary>Cambios del modo de cobranza</summary>${g.historialModo.map(h=>`<p>${esc(fmtFecha(h.fecha_hora))} · ${esc(h.autor||'Sistema')} · ${esc(modosCobranza[parseJsonSeguro(h.datos_nuevos).modo]||'Revisión')}: ${esc(h.motivo)}</p>`).join('')}</details>`:''}
      ${g.proximo_contacto?`<p>Próximo seguimiento: ${esc(fmtFecha(g.proximo_contacto))}</p>`:''}
      <p class="field-hint">La clasificación es manual. No elimina deuda ni bloquea pagos. Los antecedentes se conservan.</p>
      ${admin?`<button class="btn btn-secondary" data-action="gestion-cliente" data-id="${esc(c.id)}" data-negocio="${esc(g.negocio_id)}" data-tipo="${g.gestion_especial===1?'salida':'entrada'}">${g.gestion_especial===1?'Volver a cobranza normal':'Pasar a Gestión especial'}</button>`:''}
      ${g.gestion_especial===1 && puede('cobranzas.ver',g.negocio_id)?`<button class="btn btn-secondary" data-action="mensaje-especial" data-id="${esc(c.id)}" data-negocio="${esc(g.negocio_id)}">Preparar mensaje</button>`:''}
      ${g.gestion_especial===1 && puede('clientes.editar',g.negocio_id)&&puede('cobranzas.ver',g.negocio_id)?`<button class="btn btn-secondary" data-action="gestion-cliente" data-id="${esc(c.id)}" data-negocio="${esc(g.negocio_id)}" data-tipo="seguimiento">Registrar seguimiento</button>`:''}
      ${(g.historial||[]).length?`<ol>${g.historial.map(e=>`<li><strong>${esc({entrada:'Ingresó a Gestión especial',salida:'Volvió a cobranza normal',seguimiento:'Seguimiento registrado'}[e.accion]||e.accion)}</strong> · ${esc(fmtFecha(e.fecha))} ${esc(e.fecha?.slice(11,16))}
        <p>Por: ${esc(e.usuario_nombre)} · Deuda en ese momento: ${esc(formatARS(e.deuda_centavos))}</p><p>${esc(e.nota)}</p>${e.proximo_contacto?`<p>Próximo contacto previsto: ${esc(fmtFecha(e.proximo_contacto))}</p>`:''}</li>`).join('')}</ol>`:'<p>Sin antecedentes de Gestión especial.</p>'}
    </div>`).join('')}
  </details>`;
}
function proximoMesISO() {
  const [y,m,d]=todayISO().split('-').map(Number),ultimo=new Date(Date.UTC(y,m+1,0)).getUTCDate();
  return new Date(Date.UTC(y,m,Math.min(d,ultimo))).toISOString().slice(0,10);
}
function abrirGestionCliente(clienteId,negocioId,accion) {
  const permitido=()=>accion==='seguimiento'?puede('clientes.editar',negocioId)&&puede('cobranzas.ver',negocioId):state.usuario?.rol==='administrador';
  if(!permitido())return toast('No tenés permiso para esta acción',true);
  if(state.negocioActual!==negocioId)return toast('Seleccioná el negocio de esta cuenta',true);
  const token=getToken(),solicitudId=crypto.randomUUID();
  const titulo={entrada:'Pasar a Gestión especial',salida:'Volver a cobranza normal',seguimiento:'Registrar seguimiento'}[accion];
  if(!titulo)return;
  openSheet(`<div class="sheet-title">${esc(titulo)}</div><p>La deuda y los pagos se conservan. Este cambio quedará en el historial del cliente dentro de este negocio.</p>
    <div class="field"><label for="gestionNota">${accion==='seguimiento'?'Resultado del seguimiento':'Motivo'}</label><textarea id="gestionNota" maxlength="2000"></textarea></div>
    ${accion!=='salida'?`<div class="field"><label for="gestionFecha">Próximo contacto</label><input id="gestionFecha" type="date" min="${esc(todayISO())}" value="${esc(proximoMesISO())}"></div><p class="field-hint">Fecha sugerida mensual, editable. No se envían mensajes automáticamente.</p>`:''}
    <div class="sheet-actions"><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button><button id="gestionGuardar" class="btn btn-primary">Guardar</button></div>`);
  const sheet=document.getElementById('activeSheet');
  const vigente=()=>sheet.isConnected&&document.getElementById('activeSheet')===sheet&&document.getElementById('sheetBackdrop').classList.contains('open')&&state.negocioActual===negocioId&&getToken()===token&&permitido();
  let enviado=null;
  sheet.querySelector('#gestionGuardar').addEventListener('click',async(e)=>{
    const button=e.currentTarget;if(button.disabled||!vigente())return;
    const nota=sheet.querySelector('#gestionNota').value.trim(),fecha=sheet.querySelector('#gestionFecha')?.value||null;
    if(!nota || (accion!=='salida'&&!fecha))return toast('Completá motivo y próximo contacto',true);
    enviado||={accion,nota,proximo_contacto:fecha,solicitud_id:solicitudId};
    button.disabled=true;sheet.querySelectorAll('input,textarea').forEach(el=>el.disabled=true);
    try {
      await api(`/clientes/${encodeURIComponent(clienteId)}/gestion-especial${accion==='seguimiento'?'/seguimiento':''}?negocio_id=${encodeURIComponent(negocioId)}`,{method:'POST',body:JSON.stringify(enviado)});
      if(vigente()){closeSheet();toast('Gestión guardada en el historial');render();}
    }catch(err){if(vigente()){button.disabled=false;toast(err.message+' · Podés reintentar sin duplicar.',true);}}
  });
}
function gestionEspecialListHtml(items) {
  return `<p class="field-hint">Cuentas seleccionadas manualmente. Conservan su deuda y también aparecen en Todas. Abrí la ficha para registrar pagos o volver a cobranza normal.</p>
    ${!items.length?'<div class="empty-state"><p>No hay cuentas con deuda en Gestión especial.</p></div>':items.map(c=>`<div class="list-item" data-action="ver-cliente" data-id="${esc(c.cliente_id)}">
      <div class="list-item-body"><div class="list-item-title">${esc(c.cliente_nombre)} ${esc(c.cliente_apellido||'')}</div><div class="list-item-sub">${esc(negocioNombre(c.negocio_id))} · ${esc(c.cuotas)} cuota(s) pendiente(s)</div>
        <div class="field-hint">${c.proximo_contacto?`Seguimiento: ${esc(fmtFecha(c.proximo_contacto))}${c.proximo_contacto<=todayISO()?' · Para revisar':''}`:'Sin próximo contacto'}</div></div>
      <div class="list-item-trail"><div class="list-item-amount">${esc(formatARS(c.deudaCentavos))}</div><button class="btn btn-secondary" data-action="mensaje-especial" data-id="${esc(c.cliente_id)}" data-negocio="${esc(c.negocio_id)}" data-stop-propagation="true">Preparar mensaje</button></div></div>`).join('')}`;
}
async function abrirMensajeEspecial(clienteId,negocioId) {
  if(!puede('cobranzas.ver',negocioId))return toast('No tenés permiso de cobranzas',true);
  const token=getToken(),negocioActual=state.negocioActual;
  openSheet('<div class="sheet-title">Mensaje de seguimiento</div><p>Cargando…</p>');
  const sheet=document.getElementById('activeSheet');
  const vigente=()=>sheet.isConnected&&document.getElementById('activeSheet')===sheet&&document.getElementById('sheetBackdrop').classList.contains('open')&&getToken()===token&&state.negocioActual===negocioActual&&puede('cobranzas.ver',negocioId);
  try {
    const c=await api(`/clientes/${encodeURIComponent(clienteId)}?negocio_id=${encodeURIComponent(negocioId)}`);
    if(!vigente())return;
    if(!(c.gestionCobranza||[]).some(g=>g.negocio_id===negocioId&&g.gestion_especial===1))return setHTML(sheet,'<p>Esta cuenta ya no está en Gestión especial. Actualizá la vista.</p>');
    const mensaje=mensajeSaludo(c);
    setHTML(sheet,`<div class="sheet-title">Mensaje de seguimiento</div><p>Revisá y editá el texto antes de abrir WhatsApp. No se envía ni se marca como enviado desde Zilky.</p><div class="field"><label for="gestionMensaje">Mensaje</label><textarea id="gestionMensaje" maxlength="4000">${esc(mensaje)}</textarea></div>
      ${c.whatsapp||c.telefono?'<a id="gestionWhatsapp" class="btn btn-primary" target="_blank" rel="noopener noreferrer">Abrir en WhatsApp</a>':'<p>Este cliente no tiene teléfono registrado. Podés copiar el texto.</p>'}
      <button class="btn btn-secondary" data-action="cerrar-sheet">Cerrar</button>`);
    const actualizar=()=>{const a=sheet.querySelector('#gestionWhatsapp');if(a)a.setAttribute('href',waLink(c.whatsapp||c.telefono,sheet.querySelector('#gestionMensaje').value));};
    sheet.querySelector('#gestionMensaje').addEventListener('input',actualizar);actualizar();
    sheet.querySelector('#gestionWhatsapp')?.addEventListener('click',e=>{if(!vigente())e.preventDefault();});
  }catch(err){if(vigente())setHTML(sheet,`<p>${esc(err.message)}</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cerrar</button>`);}
}

const MODALIDAD_LABEL = { libre: 'Pago libre', cuotas: 'Cuotas mensuales', unico: 'Pago único' };
// Clasifica cada cuota en una sola categoría visible para los filtros del plan de pago.
function categoriaCuota(cu) {
  if (cu.estado_manual) return 'otras';
  const saldo = cu.saldo_pendiente_centavos || 0, mora = cu.moraPendiente || 0;
  if (saldo <= 0 && mora <= 0) return 'pagada';
  if ((cu.diasAtraso || 0) > 0 || mora > 0 || ['gracia', 'mora'].includes(cu.estado)) return 'vencida';
  return 'pendiente';
}
// Totales de una compra calculados con los mismos criterios que la deuda del cliente:
// las cuotas con estado manual (refinanciadas, incobrables, etc.) no suman deuda.
function resumenCompra(cr) {
  const cuotas = cr.cuotas || [], activas = cuotas.filter(c => !c.estado_manual);
  const suma = (lista, campo) => lista.reduce((s, c) => s + Math.max(0, Number(c[campo]) || 0), 0);
  const plan = suma(activas, 'monto_centavos'), capital = suma(activas, 'saldo_pendiente_centavos');
  const cats = { pendiente: 0, vencida: 0, pagada: 0, otras: 0 };
  cuotas.forEach(c => { cats[categoriaCuota(c)]++; });
  const abiertas = activas.filter(c => categoriaCuota(c) !== 'pagada').sort((a, b) => String(a.fecha_vencimiento).localeCompare(String(b.fecha_vencimiento)));
  const montos = [...new Set(cuotas.map(c => c.monto_centavos))];
  return {
    plan, capital, pagado: Math.max(0, plan - capital), mora: suma(activas, 'moraPendiente'),
    moraGenerada: suma(cuotas, 'moraGenerada'), moraCobrada: suma(cuotas, 'moraCobrada'), moraPerdonada: suma(cuotas, 'moraPerdonada'),
    cats, total: cuotas.length, proxima: abiertas[0] || null,
    atrasoMax: Math.max(0, ...activas.map(c => Number(c.diasAtraso) || 0)),
    valorCuota: montos.length === 1 ? montos[0] : null,
  };
}
function tituloCompra(cr) {
  const items = (cr.items || []).map(it => `${Number(it.cantidad) > 1 ? `${it.cantidad} × ` : ''}${it.descripcion || it.producto_nombre || 'Producto'}`);
  if (items.length) return items.join(' + ');
  if (cr.producto_descripcion) return cr.producto_descripcion;
  return cr.fecha_inicio ? `Compra del ${fmtFecha(cr.fecha_inicio)}` : 'Compra';
}
const infoFila = (k, v, cls = '') => `<div class="info-fila ${esc(cls)}"><span class="info-k">${esc(k)}</span> <span class="info-v">${esc(v)}</span></div>`;

function creditoCardHtml(cr, pagosCliente = []) {
  const negocio = state.negocios.find((n) => n.id === cr.negocio_id);
  if(['anulada','devuelta'].includes(cr.venta_estado))return `<details class="card credito-card" data-venta-anulada="${esc(cr.venta_id)}"><summary><strong>${cr.venta_estado==='anulada'?'Venta anulada':'Venta devuelta'}</strong> · ${esc(fmtFecha(cr.fecha_inicio))} · ${esc(negocio?.nombre||'')}</summary><p>Esta operación no tiene deuda activa. Se conserva el registro para consultar el historial.</p>${(cr.items||[]).map(it=>`<p>${esc(it.descripcion||it.producto_nombre||'Producto')} · Cantidad: ${esc(it.cantidad)}</p>`).join('')}</details>`;
  const cuotas = cr.cuotas || [];
  const r = resumenCompra(cr);
  const pendiente = r.capital + r.mora > 0 || cuotas.some(c => !c.estado_manual && ((c.saldo_pendiente_centavos || 0) > 0 || (c.moraPendiente || 0) > 0));
  const atrasada = r.cats.vencida > 0;
  // "Por vencer" usa la misma ventana más amplia de Cobrar (próximos 7 días).
  const diasProxima = r.proxima && Number.isFinite(r.proxima.diasHasta) ? r.proxima.diasHasta : null;
  const porVencer = !atrasada && diasProxima !== null && diasProxima >= 0 && diasProxima <= 7;
  const estado = !pendiente ? { txt: cr.estado === 'finalizado' || r.total ? 'Pagada' : 'Sin cuotas', cls: 'pagada' } : atrasada ? { txt: 'Atrasada', cls: 'mora' }
    : porVencer ? { txt: diasProxima === 0 ? 'Vence hoy' : 'Por vencer', cls: 'vence_hoy' } : { txt: 'Al día', cls: 'activa' };
  const atrasos = cuotas.filter(c => c.diasAtraso > 0 || c.dias_atraso_al_pagar > 0);
  const editarCuotas = puedeEditarCuotas(cr.negocio_id);
  const porcentaje = r.plan > 0 ? Math.min(100, Math.round(100 * r.pagado / r.plan)) : (pendiente ? 0 : 100);
  const pagos = (pagosCliente || []).filter(p => p.credito_id === cr.id);
  const pagosValidos = pagos.filter(p => !p.anulado);
  const pagadoTotal = pagosValidos.reduce((s, p) => s + (p.monto_centavos || 0), 0);
  const pagadoMora = pagosValidos.reduce((s, p) => s + (p.mora_aplicada_centavos || 0), 0);
  const proxima = r.proxima;
  const vencimientoTxt = !proxima ? null : (proxima.diasAtraso || 0) > 0
    ? { k: 'Vencida desde', v: `${fmtFecha(proxima.fecha_vencimiento)} (${proxima.diasAtraso} días)`, cls: 'dato-mal' }
    : proxima.diasHasta === 0 ? { k: 'Próximo vencimiento', v: 'Hoy', cls: 'dato-alerta' }
    : { k: 'Próximo vencimiento', v: `${fmtFecha(proxima.fecha_vencimiento)}${Number.isFinite(proxima.diasHasta) ? ` (en ${proxima.diasHasta} día${proxima.diasHasta === 1 ? '' : 's'})` : ''}`, cls: Number.isFinite(proxima.diasHasta) && proxima.diasHasta <= 7 ? 'dato-alerta' : '' };
  const filtros = [['todas', 'Todas', r.total], ['pendiente', 'Pendientes', r.cats.pendiente], ['vencida', 'Vencidas', r.cats.vencida], ['pagada', 'Pagadas', r.cats.pagada]];
  const filaCuota = (cu) => {
    const cat = categoriaCuota(cu);
    const importe = cat === 'pagada' ? cu.monto_centavos : cu.saldo_pendiente_centavos;
    return `
        <div class="cuota-row credito-cuota cuota-cat-${esc(cat)}" data-cat="${esc(cat)}">
          <div class="cn credito-cuota-info"><div class="credito-cuota-titulo">Cuota ${esc(cu.numero)}/${esc(cuotas.length)} · vence ${esc(fmtFecha(cu.fecha_vencimiento))}</div>
            <div class="field-hint">Valor: <span class="credito-cuota-dinero">${esc(formatARS(cu.monto_centavos))}</span>${cu.saldo_pendiente_centavos > 0 && !cu.estado_manual && Number.isFinite(cu.diasHasta) ? ` · ${cu.diasHasta < 0 ? `<span class="dato-mal">${esc(-cu.diasHasta)} días de atraso</span>` : cu.diasHasta === 0 ? '<span class="dato-alerta">Vence hoy</span>' : `Vence en ${esc(cu.diasHasta)} días`}` : cu.fecha_saldada ? ` · Pagada: ${esc(fmtFecha(cu.fecha_saldada))}` : ''}</div>
            ${cu.moraGenerada > 0 ? `<div class="credito-cuota-mora"><span>Mora generada: <span class="credito-cuota-dinero">${esc(formatARS(cu.moraGenerada))}</span></span><span class="${esc(cu.moraPendiente > 0 ? 'dato-mal' : '')}">Pendiente: <span class="credito-cuota-dinero">${esc(formatARS(cu.moraPendiente))}</span></span><span>Cobrada: <span class="credito-cuota-dinero">${esc(formatARS(cu.moraCobrada))}</span></span><span>Perdonada: <span class="credito-cuota-dinero">${esc(formatARS(cu.moraPerdonada))}</span></span></div>` : ''}
          </div>
          <div class="cr credito-cuota-resumen"><span class="credito-cuota-lbl">${esc(cat === 'pagada' ? 'Pagó' : cat === 'otras' ? 'Saldo' : 'Debe')}</span><span class="amt credito-cuota-importe">${esc(formatARS(importe))}</span><span class="badge badge-${esc(cu.estado)}">${esc(ESTADO_LABEL[cu.estado] || cu.estado || '')}</span></div>
          ${(editarCuotas && cu.saldo_pendiente_centavos > 0 && !cu.fecha_saldada && !cu.estado_manual) || (state.usuario?.rol==='administrador' && cu.moraPendiente > 0) ? `<div class="credito-cuota-acciones">
            ${editarCuotas && cu.saldo_pendiente_centavos > 0 && !cu.fecha_saldada && !cu.estado_manual ? `<button class="btn btn-secondary" data-action="corregir-financiacion" data-credito="${esc(cr.id)}" data-negocio="${esc(cr.negocio_id)}" data-cuota="${esc(cu.id)}">Editar cuota</button>` : ''}
          ${cu.moraPendiente > 0 && state.usuario?.rol === 'administrador' ? `<button class="btn btn-secondary" data-action="perdonar-mora" data-cuota="${esc(cu.id)}" data-negocio="${esc(cr.negocio_id)}">Perdonar mora</button>` : ''}
          </div>` : ''}
        </div>`;
  };
  return `
    <div class="card credito-card compra-card compra-${esc(estado.cls)}" data-compra="${esc(cr.id)}">
      <div class="compra-resumen">
        <div class="compra-top">
          <span class="compra-meta"><span class="cred-negocio-tag">${esc(negocio?.nombre || '')}</span> · ${esc(MODALIDAD_LABEL[cr.modalidad] || cr.modalidad || '')}${cr.fecha_inicio ? ` · ${esc(fmtFecha(cr.fecha_inicio))}` : ''}</span>
          <span class="badge badge-${esc(estado.cls)}">${esc(estado.txt)}</span>
        </div>
        <div class="compra-titulo">${esc(tituloCompra(cr))}</div>
        <div class="compra-deuda">
          <div><div class="compra-lbl">Saldo pendiente</div><div class="compra-monto">${esc(formatARS(r.capital + r.mora))}</div></div>
          <div class="compra-desglose">
            <div><span>Capital</span><strong>${esc(formatARS(r.capital))}</strong></div>
            <div class="${esc(r.mora > 0 ? 'dato-mal' : '')}"><span>Mora</span><strong>${esc(formatARS(r.mora))}</strong></div>
          </div>
        </div>
        <div class="compra-barra" aria-hidden="true"><span style="width:${esc(porcentaje)}%"></span></div>
        <div class="compra-barra-txt">Pagado ${esc(formatARS(r.pagado))} de ${esc(formatARS(r.plan))} en cuotas · ${esc(porcentaje)}%</div>
        <div class="compra-datos">
          <div><span>Cuotas pagadas</span><strong>${esc(r.cats.pagada)} de ${esc(r.total)}</strong></div>
          <div><span>Valor cuota</span><strong>${esc(r.valorCuota !== null && r.total ? formatARS(r.valorCuota) : 'Variable')}</strong></div>
          ${vencimientoTxt ? `<div class="${esc(vencimientoTxt.cls)}"><span>${esc(vencimientoTxt.k)}</span><strong>${esc(vencimientoTxt.v)}</strong></div>` : '<div><span>Próximo vencimiento</span><strong>Nada pendiente</strong></div>'}
          ${r.cats.vencida ? `<div class="dato-mal"><span>Cuotas vencidas</span><strong>${esc(r.cats.vencida)}</strong></div>` : `<div><span>Entrega inicial</span><strong>${esc(formatARS(cr.entrega_inicial_centavos || 0))}</strong></div>`}
        </div>
      </div>
      ${pendiente ? `<button class="btn btn-primary btn-block compra-pagar" data-action="registrar-pago" data-negocio="${esc(cr.negocio_id)}" data-credito="${esc(cr.id)}">${iconCobrar()}Registrar pago</button>` : ''}
      <details class="compra-detalle">
      <summary class="compra-ver"><span class="ver-abrir">Ver cuotas, pagos y detalle</span><span class="ver-cerrar">Ocultar detalle</span>${iconChevron()}</summary>
      <div class="compra-cuerpo">
        <div class="compra-acciones">
          ${editarCuotas ? `<button class="btn btn-secondary" data-action="corregir-financiacion" data-credito="${esc(cr.id)}" data-negocio="${esc(cr.negocio_id)}">${state.usuario?.rol==='administrador'?'Editar fechas y cuotas':'Editar cuotas'}</button>` : ''}
        </div>
        <div class="tabs compra-tabs" role="tablist">
          <button type="button" class="active" data-action="compra-tab" data-tab="cuotas">Plan de pago</button>
          <button type="button" data-action="compra-tab" data-tab="pagos">Pagos (${esc(pagos.length)})</button>
          <button type="button" data-action="compra-tab" data-tab="info">Info</button>
        </div>

        <div class="compra-panel" data-panel="cuotas">
          <div class="compra-filtros">
            ${filtros.map(([id, txt, n], i) => `<button type="button" class="filtro-${esc(id)}${i === 0 ? ' active' : ''}" data-action="compra-filtro" data-filtro="${esc(id)}">${esc(txt)} <b>${esc(n)}</b></button>`).join('')}
          </div>
          ${cuotas.length ? cuotas.map(filaCuota).join('') : '<p class="field-hint">Esta compra no tiene cuotas registradas.</p>'}
          <p class="field-hint compra-filtro-vacio" hidden>No hay cuotas en este grupo.</p>
        </div>

        <div class="compra-panel" data-panel="pagos" hidden>
          <div class="compra-pagos-total">
            <div><span>Total pagado</span><strong>${esc(formatARS(pagadoTotal))}</strong></div>
            <div><span>Fue a mora</span><strong>${esc(formatARS(pagadoMora))}</strong></div>
            <div><span>Pagos</span><strong>${esc(pagosValidos.length)}</strong></div>
          </div>
          ${pagos.length ? `<div class="compra-pagos-lista">${pagos.map(compraPagoHtml).join('')}</div><p class="field-hint">Para corregir la fecha de un pago, usá el Historial de pagos del cliente.</p>` : '<p class="field-hint">Todavía no hay pagos registrados para esta compra.</p>'}
        </div>

        <div class="compra-panel" data-panel="info" hidden>
          <div class="info-bloque">
            <div class="info-titulo">La compra</div>
            ${infoFila('Fecha de la compra', fmtFecha(cr.fecha_inicio))}
            ${infoFila('Forma de pago', MODALIDAD_LABEL[cr.modalidad] || cr.modalidad || '—')}
            ${infoFila('Total de la compra', formatARS(cr.monto_total_centavos))}
            ${infoFila('Entrega inicial', formatARS(cr.entrega_inicial_centavos))}
            ${infoFila('Financiado', formatARS(cr.saldo_financiado_centavos))}
            ${infoFila('Cantidad de cuotas', String(r.total))}
            ${infoFila('Valor cuota', r.valorCuota !== null && r.total ? formatARS(r.valorCuota) : 'Variable')}
            ${infoFila('Entrega / retiro del producto', cr.fecha_entrega_producto ? fmtFecha(cr.fecha_entrega_producto) : 'Sin fecha registrada')}
            ${cr.producto_descripcion ? infoFila('Producto/equipo corregido', cr.producto_descripcion) : ''}
            ${cr.condiciones ? infoFila('Condiciones', cr.condiciones) : ''}
          </div>
          <div class="info-bloque">
            <div class="info-titulo">Productos que retiró</div>
            ${(cr.items || []).length ? `<ul class="compra-items">${cr.items.map(it => `<li><strong>${esc(it.descripcion || it.producto_nombre || 'Producto')}</strong> · Cantidad: ${esc(it.cantidad)}${it.producto_variante ? ` · ${esc(it.producto_variante)}` : ''}${it.producto_imei ? ` · IMEI: ${esc(it.producto_imei)}` : ''}</li>`).join('')}</ul>` : '<p class="field-hint">Sin detalle de producto registrado.</p>'}
          </div>
          <div class="info-bloque">
            <div class="info-titulo">Pagado</div>
            ${infoFila('Pagado de cuotas (capital)', formatARS(r.pagado))}
            ${infoFila('Mora cobrada', formatARS(r.moraCobrada))}
            ${infoFila('Mora perdonada', formatARS(r.moraPerdonada))}
          </div>
          <div class="info-bloque">
            <div class="info-titulo">Lo que falta</div>
            ${infoFila('Capital pendiente', formatARS(r.capital))}
            ${infoFila('Mora pendiente', formatARS(r.mora), r.mora > 0 ? 'dato-mal' : '')}
            ${infoFila('Saldo total', formatARS(r.capital + r.mora), 'info-total')}
          </div>
          ${atrasos.length ? `<details><summary>Historial de atrasos (${esc(atrasos.length)})</summary>${atrasos.map(c => `<p>Cuota ${esc(c.numero)} · Vencimiento: ${esc(fmtFecha(c.fecha_vencimiento))} · ${c.saldo_pendiente_centavos <= 0 ? `Regularizada el ${esc(fmtFecha(c.fecha_saldada))} tras ${esc(c.dias_atraso_al_pagar)} días de atraso` : `${esc(c.diasAtraso)} días de atraso actual`}</p>`).join('')}</details>` : ''}
          ${(cr.correcciones||[]).length ? `<details><summary>Correcciones de financiación</summary>${cr.correcciones.map(correccionFinanciacionHtml).join('')}</details>` : ''}
          ${(cr.moraHistorial||[]).length ? `<details><summary>Decisiones de mora</summary>${cr.moraHistorial.map(e=>`<p>Cuota ${esc(e.numero)} · ${esc(e.fecha_hora)} · ${esc(e.autor||'Administrador')} · ${esc(e.motivo)}</p>`).join('')}</details>` : ''}
          ${incidenciasHtml(cr)}
          ${state.usuario?.rol==='administrador'&&cr.venta_id?`<button class="btn btn-secondary" style="margin-top:12px" data-action="eliminar-venta-error" data-venta="${esc(cr.venta_id)}" data-negocio="${esc(cr.negocio_id)}">Eliminar venta cargada por error</button>`:''}
        </div>
      </div>
      </details>
    </div>
  `;
}
// Fila de solo lectura: las correcciones siguen en el Historial de pagos del cliente,
// así cada pago tiene un único botón de corrección en la pantalla.
function compraPagoHtml(p) {
  const momento = fechaHoraPagoAR(p.fecha_hora);
  const desglose = !['entrega_inicial','pedido_web'].includes(p.tipo) && Number.isSafeInteger(p.capital_aplicado_centavos) && Number.isSafeInteger(p.mora_aplicada_centavos);
  return `<div class="compra-pago${p.anulado ? ' compra-pago-anulado' : ''}">
    <div class="compra-pago-top"><div><div class="compra-pago-tipo">${esc(etiquetaPago(p.tipo))} · ${esc(medioPago(p.medio_pago))}${p.anulado ? ' · <span class="dato-mal">ANULADO</span>' : ''}</div>
      <div class="field-hint">${esc(fmtFecha(momento.fecha))} ${esc(momento.hora.slice(0,5))}</div></div>
      <strong class="compra-pago-monto">+${esc(formatARS(p.monto_centavos))}</strong></div>
    ${desglose ? `<div class="compra-pago-desglose"><span>A capital <b>${esc(formatARS(p.capital_aplicado_centavos))}</b></span><span class="${esc(p.mora_aplicada_centavos > 0 ? 'dato-mal' : '')}">A mora <b>${esc(formatARS(p.mora_aplicada_centavos))}</b></span>${p.remanente_centavos > 0 ? `<span>A saldo a favor <b>${esc(formatARS(p.remanente_centavos))}</b></span>` : ''}</div>` : ''}
    ${(p.aplicaciones||[]).length ? `<div class="field-hint">${p.aplicaciones.map(a => `Cuota ${esc(a.numero)}`).join(' · ')}</div>` : ''}
  </div>`;
}
function cambiarPestanaCompra(boton) {
  const card = boton.closest('.compra-card');
  if (!card) return;
  card.querySelectorAll('.compra-tabs [data-action="compra-tab"]').forEach(b => b.classList.toggle('active', b === boton));
  card.querySelectorAll('.compra-panel').forEach(p => { p.hidden = p.dataset.panel !== boton.dataset.tab; });
}
function filtrarCuotasCompra(boton) {
  const panel = boton.closest('.compra-panel');
  if (!panel) return;
  const filtro = boton.dataset.filtro;
  panel.querySelectorAll('[data-action="compra-filtro"]').forEach(b => b.classList.toggle('active', b === boton));
  let visibles = 0;
  panel.querySelectorAll('.credito-cuota[data-cat]').forEach(row => { row.hidden = filtro !== 'todas' && row.dataset.cat !== filtro; if (!row.hidden) visibles++; });
  const vacio = panel.querySelector('.compra-filtro-vacio');
  if (vacio) vacio.hidden = visibles > 0;
}

function incidenciasHtml(cr) {
  const nombres={al_dia:'Al día',atrasada:'Atrasada',regularizada:'Regularizada',finalizada_correctamente:'Finalizada correctamente',cancelada_anticipadamente:'Cancelada anticipadamente',equipo_entregado:'Equipo entregado voluntariamente',equipo_retirado:'Equipo retirado por falta de pago',pago_anulado:'Pago anulado'};
  return `<details><summary>Historial de incidencias (${esc((cr.incidencias||[]).length)})</summary>
    ${cr.ultima_correccion_pagos?`<p class="field-hint" data-payment-correction-notice="true">Hay pagos corregidos el ${esc(fmtFecha(fechaHoraPagoAR(cr.ultima_correccion_pagos.fecha_hora).fecha))}. Las incidencias anteriores conservan la carga original; consultá las cuotas y pagos actualizados.</p>`:''}
    ${(cr.incidencias||[]).length ? `<ol>${cr.incidencias.map(e=>`<li><strong>${esc(nombres[e.tipo]||e.tipo)}</strong> · ${esc(fmtFecha(e.fecha))}${e.motivo?`<p>${esc(e.motivo)}</p>`:''}${state.usuario?.rol==='administrador' && ['equipo_entregado','equipo_retirado'].includes(e.tipo) ? `<button class="btn btn-secondary" data-action="corregir-fecha-incidencia" data-id="${esc(cr.cliente_id)}" data-credito="${esc(cr.id)}" data-negocio="${esc(cr.negocio_id)}" data-incidencia="${esc(e.id)}">Corregir fecha</button>` : ''}</li>`).join('')}</ol>` : '<p class="field-hint">Sin incidencias registradas. No se reconstruyen hechos que no fueron guardados.</p>'}
    ${cr.seguimientoEquipos && state.usuario?.rol==='administrador' ? `<button class="btn btn-secondary" data-action="incidencia-equipo" data-credito="${esc(cr.id)}" data-id="${esc(cr.cliente_id)}" data-negocio="${esc(cr.negocio_id)}">Registrar entrega o retiro de equipo</button>` : ''}
  </details>`;
}

function abrirIncidenciaEquipo(clienteId,creditoId,negocioId) {
  if(state.usuario?.rol!=='administrador')return toast('Requiere administrador',true);
  if(state.negocioActual!==negocioId)return toast('Seleccioná el negocio de esta operación',true);
  const token=getToken(),solicitudId=crypto.randomUUID();
  openSheet(`<div class="sheet-title">Entrega o retiro de equipo</div>
    <p class="sheet-sub">Registra el hecho en el historial. No modifica deuda, cuotas ni stock.</p>
    <div class="field"><label for="incTipo">Hecho</label><select id="incTipo"><option value="equipo_entregado">Entrega voluntaria del cliente</option><option value="equipo_retirado">Retiro por falta de pago</option></select></div>
    <div class="field"><label for="incFecha">Fecha</label><input id="incFecha" type="date" value="${esc(todayISO())}" /></div>
    <div class="field"><label for="incMotivo">Motivo</label><textarea id="incMotivo" maxlength="2000"></textarea></div>
    <div class="sheet-actions"><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button><button id="incGuardar" class="btn btn-primary">Guardar incidencia</button></div>`);
  const sheet=document.getElementById('activeSheet');
  const vigente=()=>sheet.isConnected && document.getElementById('activeSheet')===sheet && document.getElementById('sheetBackdrop').classList.contains('open') && state.negocioActual===negocioId && getToken()===token && state.usuario?.rol==='administrador';
  let enviado=null;
  sheet.querySelector('#incGuardar').addEventListener('click',async(event)=>{
    const button=event.currentTarget;
    if(button.disabled || !vigente())return;
    const motivo=sheet.querySelector('#incMotivo').value.trim(),fecha=sheet.querySelector('#incFecha').value;
    if(!motivo||!fecha)return toast('Completá fecha y motivo',true);
    // En una respuesta incierta se reintenta exactamente el mismo hecho y clave.
    enviado ||= {tipo:sheet.querySelector('#incTipo').value,fecha,motivo,solicitud_id:solicitudId};
    button.disabled=true;
    sheet.querySelectorAll('input,textarea,select').forEach(el=>el.disabled=true);
    try {
      await api(`/clientes/${encodeURIComponent(clienteId)}/creditos/${encodeURIComponent(creditoId)}/incidencias?negocio_id=${encodeURIComponent(negocioId)}`,{method:'POST',body:JSON.stringify(enviado)});
      if(vigente()){closeSheet();toast('Incidencia registrada');render();}
    } catch(error) { if(vigente()){button.disabled=false;toast(error.message+' · Podés reintentar o cancelar.',true);} }
  });
}

async function abrirCorreccionFechaIncidencia(clienteId,creditoId,negocioId,incidenciaId) {
  if(state.usuario?.rol!=='administrador')return toast('Requiere administrador',true);
  if(state.negocioActual!==negocioId)return toast('Seleccioná el negocio de esta operación',true);
  const token=getToken(),solicitudId=crypto.randomUUID();
  const ruta=`/clientes/${encodeURIComponent(clienteId)}/creditos/${encodeURIComponent(creditoId)}/incidencias/${encodeURIComponent(incidenciaId)}?negocio_id=${encodeURIComponent(negocioId)}`;
  openSheet('<div class="sheet-title">Corregir fecha de entrega o retiro de equipo</div><p>Cargando…</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>');
  const sheet=document.getElementById('activeSheet');
  const vigente=()=>sheet.isConnected && document.getElementById('activeSheet')===sheet && document.getElementById('sheetBackdrop').classList.contains('open') && state.negocioActual===negocioId && getToken()===token && state.usuario?.rol==='administrador';
  try {
    const vista=await api(ruta);
    if(!vigente())return;
    if(!['equipo_entregado','equipo_retirado'].includes(vista.evento?.tipo)) {
      setHTML(sheet,'<p>Solo se puede corregir la fecha de entregas y retiros de equipo registrados manualmente.</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>');
      return;
    }
    const evento=vista.evento;
    setHTML(sheet,`<div class="sheet-title">Corregir fecha de entrega o retiro de equipo</div>
      <p>${evento.tipo==='equipo_entregado'?'Entrega voluntaria del cliente':'Retiro por falta de pago'} · Fecha registrada: ${esc(fmtFecha(evento.fecha))}</p>
      ${evento.motivo?`<p>Motivo del hecho: ${esc(evento.motivo)}</p>`:''}
      <p>Se conserva el hecho original y el historial de correcciones. No modifica pagos, cuotas ni stock.</p>
      <div class="field"><label for="incCorFecha">Fecha correcta</label><input id="incCorFecha" type="date" value="${esc(evento.fecha)}"></div>
      <div class="field"><label for="incCorMotivo">Motivo de la corrección</label><textarea id="incCorMotivo" maxlength="2000"></textarea></div>
      <div class="sheet-actions"><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button><button id="incCorGuardar" class="btn btn-primary">Guardar corrección</button></div>`);
    let enviado=null;
    sheet.querySelector('#incCorGuardar').addEventListener('click',async event=>{
      const button=event.currentTarget;
      if(button.disabled||!vigente())return;
      const fecha=sheet.querySelector('#incCorFecha').value,motivo=sheet.querySelector('#incCorMotivo').value.trim();
      if(!fecha||!motivo)return toast('Completá fecha y motivo de la corrección',true);
      enviado||={version:vista.version,fecha,motivo,solicitud_id:solicitudId};
      button.disabled=true;sheet.querySelectorAll('input,textarea').forEach(el=>el.disabled=true);
      try {
        await api(ruta,{method:'PATCH',body:JSON.stringify(enviado)});
        if(vigente()){closeSheet();toast('Fecha corregida; historial conservado');render();}
      }catch(error){if(vigente()){
        if(error.status===409){setHTML(sheet,`<p>${esc(error.message)}</p><p>Cerrá y abrí nuevamente para revisar el hecho.</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>`);return;}
        button.disabled=false;
        if(error.status===400){enviado=null;sheet.querySelectorAll('input,textarea').forEach(el=>el.disabled=false);}
        toast(error.message+' · Podés reintentar o cancelar.',true);
      }}
    });
  }catch(error){if(vigente())setHTML(sheet,`<p>${esc(error.message)}</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>`);}
}

async function abrirEditarSeguimiento(clienteId) {
  const negocioId = state.negocioActual;
  if (!negocioId) return toast('Seleccioná el negocio del seguimiento', true);
  openSheet('<div class="sheet-title">Seguimiento comercial</div><p>Cargando…</p>');
  const sheet = document.getElementById('activeSheet');
  const vigente = () => sheet.isConnected && document.getElementById('activeSheet') === sheet
    && document.getElementById('sheetBackdrop').classList.contains('open') && state.negocioActual === negocioId;
  let cliente;
  try {
    cliente = await api(`/clientes/${clienteId}?negocio_id=${encodeURIComponent(negocioId)}`);
  } catch (err) {
    if (vigente()) setHTML(sheet, `<div class="sheet-title">Seguimiento comercial</div><p>${esc(err.message)}</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>`);
    return;
  }
  if (!vigente()) return;
  setHTML(sheet, `
    <div class="sheet-handle"></div>
    <div class="sheet-title">Seguimiento comercial</div>
    <div class="field">
      <label>Estado</label>
      <select id="segEstado">
        <option value="">Sin marcar</option>
        <option value="contactado">Contactado</option>
        <option value="no_interesado">No interesado</option>
        <option value="volver_a_contactar">Volver a contactar</option>
      </select>
    </div>
    <div class="field"><label>Nota (opcional)</label><input id="segNota" placeholder="Ej: pidió que lo llame la semana que viene" /></div>
    <div class="sheet-actions">
      <button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>
      <button class="btn btn-primary" id="btnGuardarSeguimiento">Guardar</button>
    </div>
  `);
  sheet.querySelector('#segEstado').value = cliente.seguimiento_estado || '';
  sheet.querySelector('#segNota').value = cliente.seguimiento_nota || '';
  sheet.querySelector('#btnGuardarSeguimiento').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    if (!vigente() || button.disabled) return;
    button.disabled = true;
    try {
      await api(`/clientes/${clienteId}/seguimiento?negocio_id=${encodeURIComponent(negocioId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          seguimiento_estado: sheet.querySelector('#segEstado').value || null,
          seguimiento_nota: sheet.querySelector('#segNota').value || null,
          seguimiento_fecha: todayISO(),
        }),
      });
      if (vigente()) { closeSheet(); toast('Guardado ✓'); render(); }
    } catch (err) {
      button.disabled = false;
      if (vigente()) toast(err.message, true);
    }
  });
}

// ---------------- Pago general (desde la deuda total) ----------------
// Compras con deuda de un negocio, de la más vieja a la más nueva (mismo orden que el servidor).
function comprasConDeuda(c, negocioId) {
  return (c?.creditos || [])
    .filter(cr => cr.negocio_id === negocioId && !['anulada','devuelta'].includes(cr.venta_estado))
    .map(cr => { const r = resumenCompra(cr); return { cr, pendiente: r.capital + r.mora }; })
    .filter(x => x.pendiente > 0)
    .sort((a, b) => String(a.cr.fecha_inicio).localeCompare(String(b.cr.fecha_inicio)) || String(a.cr.created_at || '').localeCompare(String(b.cr.created_at || '')) || String(a.cr.id).localeCompare(String(b.cr.id)));
}
function saldoFavorHtml(c) {
  const filas = Object.entries(c.saldosFavor || {}).filter(([, v]) => Number(v) > 0);
  if (!filas.length) return '';
  const aplicables = c.saldosFavorAplicables || {};
  return `<div class="field-hint" style="margin-top:10px">${filas.map(([n, v]) => { const ap = Number(aplicables[n]) || 0; return `Saldo a favor${Object.keys(c.saldosFavor).length > 1 ? ` en ${esc(negocioNombre(n))}` : ''}: <strong>${esc(formatARS(Number(v)))}</strong>${ap > 0 ? ` · ${esc(formatARS(ap))} se descuenta${ap < Number(v) ? 'n' : ''} solo en la próxima compra` : ''}`; }).join(' · ')}</div>`;
}
function pagoGeneralBotonHtml(c) {
  const negocios = [...new Set((c.creditos || []).filter(cr => comprasConDeuda(c, cr.negocio_id).some(x => x.cr.id === cr.id)).map(cr => cr.negocio_id))];
  const negocioId = state.negocioActual && negocios.includes(state.negocioActual) ? state.negocioActual : negocios.length === 1 ? negocios[0] : null;
  if (!negocios.length) return '';
  if (!negocioId) return '<p class="field-hint">Para registrar un pago sobre la deuda total, elegí arriba el negocio.</p>';
  return `<button class="btn btn-primary btn-block" style="margin-top:12px" data-action="pago-general" data-id="${esc(c.id)}" data-negocio="${esc(negocioId)}">${iconCobrar()}Registrar pago</button>
    <p class="field-hint" style="margin-top:6px">Se descuenta de la compra más vieja a la más nueva.</p>`;
}
function repartoPagoGeneral(compras, monto) {
  const reparto = [];let resto = monto;
  for (const x of compras) { if (resto <= 0) break; const parte = Math.min(resto, x.pendiente); reparto.push({ ...x, parte }); resto -= parte; }
  return { reparto, sobrante: Math.max(0, resto) };
}
function abrirPagoGeneral(clienteId, negocioId) {
  const c = state.fichaCliente;
  if (!c || c.id !== clienteId) return toast('Actualizá la ficha del cliente', true);
  const compras = comprasConDeuda(c, negocioId);
  if (!compras.length) return toast('Este cliente no tiene deuda pendiente en este negocio', true);
  const total = compras.reduce((s, x) => s + x.pendiente, 0);
  openSheet(`
    <div class="sheet-handle"></div>
    <div class="sheet-title">Registrar pago · deuda total</div>
    <div class="sheet-sub">${esc(negocioNombre(negocioId))} · Debe ${esc(formatARS(total))} en ${esc(compras.length)} compra${compras.length === 1 ? '' : 's'}. El dinero se descuenta de la compra más vieja a la más nueva y cada compra queda con su propio pago y comprobante.</div>
    <div class="field"><label>Monto entregado</label><input type="number" inputmode="decimal" id="pgMonto" placeholder="0" autofocus /></div>
    <div id="pgReparto" class="card" style="margin:0 0 12px"></div>
    <div class="field-row">
      <div class="field"><label>Medio de pago</label><select id="pgMedio"><option value="efectivo">Efectivo</option><option value="transferencia">Transferencia</option><option value="tarjeta">Tarjeta</option><option value="mercado_pago">Mercado Pago</option><option value="otro">Otro</option></select></div>
      <div class="field"><label>Fecha real del pago</label><input type="date" id="pgFecha" value="${esc(todayISO())}" /></div>
    </div>
    <div class="field"><label>Nota (opcional)</label><input type="text" id="pgNota" maxlength="500" placeholder="Ej: entregó en efectivo en el local" /></div>
    <div class="sheet-actions">
      <button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>
      <button class="btn btn-primary" id="pgConfirmar">Confirmar</button>
    </div>`);
  const sheet = document.getElementById('activeSheet');
  const pintar = () => {
    const monto = toCentavos(sheet.querySelector('#pgMonto').value);
    const box = sheet.querySelector('#pgReparto');
    if (!monto || monto <= 0) { setHTML(box, `${compras.map(x => `<div class="cuota-row"><div class="cn">${esc(tituloCompra(x.cr))}<div class="field-hint">Compra del ${esc(fmtFecha(x.cr.fecha_inicio))}</div></div><div class="amt">${esc(formatARS(x.pendiente))}</div></div>`).join('')}`); return; }
    const { reparto, sobrante } = repartoPagoGeneral(compras, monto);
    setHTML(box, `<div class="field-hint" style="margin-bottom:6px">Así se va a descontar:</div>${reparto.map(x => `<div class="cuota-row"><div class="cn">${esc(tituloCompra(x.cr))}<div class="field-hint">Compra del ${esc(fmtFecha(x.cr.fecha_inicio))} · debe ${esc(formatARS(x.pendiente))}${x.parte >= x.pendiente ? ' · queda saldada' : ` · queda debiendo ${esc(formatARS(x.pendiente - x.parte))}`}</div></div><div class="amt">−${esc(formatARS(x.parte))}</div></div>`).join('')}
      ${sobrante > 0 ? `<p class="field-hint">Sobran ${esc(formatARS(sobrante))}: quedan como saldo a favor y se descuentan solos en la próxima compra.</p>` : ''}
      <p class="field-hint">Si el pago tiene fecha anterior a hoy, la mora se recalcula a esa fecha.</p>`);
  };
  sheet.querySelector('#pgMonto').addEventListener('input', pintar);pintar();
  sheet.querySelector('#pgConfirmar').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    if (button.disabled) return;
    const monto = toCentavos(sheet.querySelector('#pgMonto').value);
    if (!monto || monto <= 0) return toast('Ingresá un monto válido', true);
    const fecha = sheet.querySelector('#pgFecha').value || todayISO();
    button.disabled = true;
    try {
      const r = await api('/pagos/cliente', { method: 'POST', body: JSON.stringify({
        cliente_id: clienteId, negocio_id: negocioId, monto_centavos: monto,
        medio_pago: sheet.querySelector('#pgMedio').value,
        fecha_hora: `${fecha}T${fechaHoraPagoAR(new Date().toISOString()).hora}-03:00`,
        nota: sheet.querySelector('#pgNota').value.trim() || null,
      }) });
      closeSheet();
      const n = (r.reparto || []).length;
      toast(`Pago registrado ✓ Aplicado en ${n} compra${n === 1 ? '' : 's'}${r.saldo_a_favor_centavos > 0 ? ` · Saldo a favor ${formatARS(r.saldo_a_favor_centavos)}` : ''}`);
      render();
    } catch (err) { button.disabled = false; toast(err.message, true); }
  });
}

// ---------------- Sheet: registrar pago ----------------
async function abrirRegistrarPago(creditoId, montoSugerido = null) {
  openSheet(`
    <div class="sheet-handle"></div>
    <div class="sheet-title">Registrar pago</div>
    <div class="sheet-sub">Indicá la fecha real en que el cliente entregó el dinero, también al cargar pagos antiguos. La mora se calcula según esa fecha y el dinero se distribuye según la configuración del negocio. Genera comprobante.</div>
    <div class="field"><label>Monto entregado</label><input type="number" inputmode="decimal" id="pagoMonto" placeholder="0" value="${esc(montoSugerido ?? '')}" autofocus /></div>
    <div class="field-row">
      <div class="field">
        <label>Medio de pago</label>
        <select id="pagoMedio"><option value="efectivo">Efectivo</option><option value="transferencia">Transferencia</option><option value="tarjeta">Tarjeta</option><option value="mercado_pago">Mercado Pago</option><option value="otro">Otro</option></select>
      </div>
      <div class="field"><label>Fecha real del pago</label><input type="date" id="pagoFecha" value="${esc(todayISO())}" /></div>
    </div>
    <div class="field"><label>Nota (opcional)</label><input type="text" id="pagoNota" placeholder="Ej: entrega parcial" /></div>
    <div class="sheet-actions">
      <button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>
      <button class="btn btn-primary" id="btnConfirmarPago">Confirmar</button>
    </div>
  `);
  document.getElementById('btnConfirmarPago').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    if (button.disabled) return;
    const monto = toCentavos(document.getElementById('pagoMonto').value);
    if (!monto || monto <= 0) return toast('Ingresá un monto válido', true);
    const fecha = document.getElementById('pagoFecha').value || todayISO();
    button.disabled = true;
    try {
      const r = await api('/pagos', {
        method: 'POST',
        body: JSON.stringify({
          credito_id: creditoId, monto_centavos: monto,
          medio_pago: document.getElementById('pagoMedio').value,
          fecha_hora: `${fecha}T${fechaHoraPagoAR(new Date().toISOString()).hora}-03:00`,
          nota: document.getElementById('pagoNota').value || null,
        }),
      });
      closeSheet();
      toast(`Pago registrado ✓ Comprobante ${r.comprobante.numero}`);
      render();
    } catch (err) { button.disabled = false; toast(err.message, true); }
  });
}

// ---------------- Vista: Cobrar ----------------
async function viewCobrar(view) {
  const b = await api(`/dashboard/cobranza?ventana_dias=${state.cobranzaVentana}${state.negocioActual ? `&negocio_id=${state.negocioActual}` : ''}`);
  if (!view.isConnected) return;
  const recordatorios = await api(`/dashboard/recordatorios${state.negocioActual ? `?negocio_id=${state.negocioActual}` : ''}`);
  if (!view.isConnected) return;

  setHTML(view, `
    ${recordatorios.length ? `
      <div class="reminder-banner">
        <div class="rb-title">${iconWhatsapp()} ${esc(recordatorios.length)} cliente(s) para recordar hoy</div>
        <div class="field-hint" style="margin:6px 0 10px">Según los días configurados en el negocio.</div>
        ${recordatorios.map((c) => `
          <div class="list-item" style="background:var(--bg-elevated)" data-action="ver-cliente" data-id="${esc(c.cliente_id)}">
            <span class="avatar">${esc(iniciales(c.cliente_nombre, c.cliente_apellido))}</span>
            <div class="list-item-body"><div class="list-item-title">${esc(c.cliente_nombre)} ${esc(c.cliente_apellido || '')}</div><div class="list-item-sub">${c.diasAntes === 0 ? 'Vence hoy' : `Vence en ${c.diasAntes} días`}</div></div>
            <a class="btn btn-primary" style="padding:8px 12px;font-size:12px" href="${esc(waLink(c.cliente_telefono, mensajeRecordatorio(c)))}" target="_blank" data-stop-propagation="true">Avisar</a>
          </div>
        `).join('')}
      </div>
    ` : ''}

    ${(b.contactos||[]).length?`<details class="client-section" open><summary>Contactos programados (${b.contactos.length})</summary>${b.contactos.map(r=>`<div class="list-item" data-action="ver-cliente" data-id="${esc(r.cliente_id)}"><div class="list-item-body"><strong>${esc(r.cliente_nombre)} ${esc(r.cliente_apellido||'')}</strong><p>Contacto: ${esc(fmtFecha(r.fecha_contacto))}${r.fecha_contacto<=todayISO()?' · Para revisar':''} · ${esc(modosCobranza[r.modo]||'Revisión')}</p><p>Cuota ${esc(r.numero)} · vence ${esc(fmtFecha(r.fecha_vencimiento))} · ${esc(negocioNombre(r.negocio_id))}</p></div></div>`).join('')}</details>`:''}
    <div class="section-title">Cobranza</div>
    <div class="tabs" id="cobranzaTabs">
      <button data-tab="hoy" class="${esc(state.cobranzaTab === 'hoy' ? 'active' : '')}">Hoy (${esc(b.hoy.length)})</button>
      <button data-tab="proximas" class="${esc(state.cobranzaTab === 'proximas' ? 'active' : '')}">Próximas (${esc(b.proximas.length)})</button>
      <button data-tab="vencidas" class="${esc(state.cobranzaTab === 'vencidas' ? 'active' : '')}">Vencidas (${esc(b.vencidas.length)})</button>
      <button data-tab="especial" class="${esc(state.cobranzaTab === 'especial' ? 'active' : '')}">Gestión especial (${esc((b.especial||[]).length)})</button>
      <button data-tab="todas" class="${esc(state.cobranzaTab === 'todas' ? 'active' : '')}">Todas (${esc(b.todas.length)})</button>
    </div>
    ${state.cobranzaTab === 'proximas' ? `
      <div class="tabs">
        ${[3, 5, 7].map((d) => `<button data-ventana="${esc(d)}" class="${esc(state.cobranzaVentana === d ? 'active' : '')}">Próximos ${esc(d)} días</button>`).join('')}
      </div>
    ` : ''}
    <div id="cobranzaList">${state.cobranzaTab==='especial'?gestionEspecialListHtml(b.especial||[]):cobranzaListHtml(b[state.cobranzaTab])}</div>
  `);

  document.getElementById('cobranzaTabs').addEventListener('click', (e) => {
    const b2 = e.target.closest('button'); if (!b2) return;
    state.cobranzaTab = b2.dataset.tab;
    render();
  });
  view.querySelectorAll('[data-ventana]').forEach((btn) => {
    btn.addEventListener('click', () => { state.cobranzaVentana = Number(btn.dataset.ventana); render(); });
  });
}

function cobranzaListHtml(items) {
  if (!items || !items.length) return `<div class="empty-state">${iconCobrar(40)}<p>Nada por acá. 🎉</p></div>`;
  return items.map((c) => `
    <div class="list-item" data-action="ver-cliente" data-id="${esc(c.cliente_id)}">
      <span class="avatar">${esc(iniciales(c.cliente_nombre, c.cliente_apellido))}</span>
      <div class="list-item-body">
        <div class="list-item-title">${esc(c.cliente_nombre)} ${esc(c.cliente_apellido || '')}</div>
        <div class="list-item-sub">
          ${!state.negocioActual ? `<span class="cred-negocio-tag">${esc(negocioNombre(c.negocio_id))}</span>` : ''}
          <span class="badge badge-${esc(c.estado)}">${esc(ESTADO_LABEL[c.estado] || c.estado)}</span>
          ${c.gestion_especial===1?'<span class="badge">Gestión especial</span>':''} Cuota ${esc(c.numero)}/${esc(c.total_cuotas)} ${c.diasAtraso > 0 ? `· ${c.diasAtraso}d de atraso` : `· vence ${fmtFecha(c.fecha_vencimiento)}`}
        </div>
      </div>
      <div class="list-item-trail">
        <div class="list-item-amount">${esc(formatARS(c.saldo_pendiente_centavos + (c.moraPendiente || 0)))}</div>
        <button class="btn btn-primary" style="margin-top:6px;padding:8px 12px;font-size:12.5px" data-action="registrar-pago" data-negocio="${esc(c.negocio_id)}" data-credito="${esc(c.credito_id)}" data-monto="${esc((c.saldo_pendiente_centavos + (c.moraPendiente || 0)) / 100)}" data-stop-propagation="true">Cobrar</button>
      </div>
    </div>
  `).join('');
}

// ---------------- Vista: Calendario ----------------
async function viewCalendario(view) {
  if (!state.calMes) state.calMes = todayISO().slice(0, 7);
  if (!state.negocioActual) {
    setHTML(view, `<div class="section-title">Calendario</div><div class="empty-state"><p>Elegí un negocio arriba para ver su calendario de vencimientos.</p></div>`);
    return;
  }
  const dias = await api(`/dashboard/calendario?negocio_id=${state.negocioActual}&mes=${state.calMes}`);
  if (!view.isConnected) return;
  const porFecha = Object.fromEntries(dias.map((d) => [d.fecha, d]));
  const [y, m] = state.calMes.split('-').map(Number);
  const primerDia = new Date(Date.UTC(y, m - 1, 1));
  const diasEnMes = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const offset = primerDia.getUTCDay(); // 0=domingo
  const nombreMes = primerDia.toLocaleDateString('es-AR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  let celdas = '';
  for (let i = 0; i < offset; i++) celdas += `<div class="cal-day empty"></div>`;
  for (let d = 1; d <= diasEnMes; d++) {
    const fecha = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const info = porFecha[fecha];
    const esHoy = fecha === todayISO();
    celdas += `
      <div class="cal-day ${esc(info ? 'has-events' : '')} ${esc(esHoy ? 'today' : '')}" ${info ? `data-action="ver-dia-calendario" data-fecha="${fecha}"` : ''}>
        <span>${esc(d)}</span>
        ${info ? `<span class="dot-count">${esc(info.cantidad)}</span>` : ''}
      </div>`;
  }

  setHTML(view, `
    <div class="section-title">Calendario · ${esc(negocioNombre(state.negocioActual))}</div>
    <div class="cal-header">
      <div class="cal-month">${esc(nombreMes)}</div>
      <div class="cal-nav">
        <button data-action="cal-mes" data-delta="-1">${iconChevronLeft()}</button>
        <button data-action="cal-mes" data-delta="1">${iconChevron()}</button>
      </div>
    </div>
    <div class="cal-grid">
      ${['D', 'L', 'M', 'M', 'J', 'V', 'S'].map((d) => `<div class="cal-dow">${esc(d)}</div>`).join('')}
      ${celdas}
    </div>
    <div class="field-hint" style="margin-top:14px">Tocá un día con vencimientos para ver el detalle.</div>
  `);
}

async function abrirDiaCalendario(fecha) {
  const cuotas = await api(`/dashboard/calendario/dia?negocio_id=${state.negocioActual}&fecha=${fecha}`);
  const total = cuotas.reduce((a, c) => a + c.saldo_pendiente_centavos, 0);
  openSheet(`
    <div class="sheet-handle"></div>
    <div class="sheet-title">${esc(fmtFecha(fecha))}</div>
    <div class="sheet-sub">${esc(cuotas.length)} vencimiento(s)${puede('dashboard_financiero.ver') ? ` · ${esc(formatARS(total))} por cobrar` : ''}</div>
    ${cuotas.map((c) => `
      <div class="list-item" data-action="ver-cliente" data-id="${esc(c.cliente_id)}">
        <span class="avatar">${esc(iniciales(c.cliente_nombre, c.cliente_apellido))}</span>
        <div class="list-item-body"><div class="list-item-title">${esc(c.cliente_nombre)} ${esc(c.cliente_apellido || '')}</div><div class="list-item-sub">Cuota ${esc(c.numero)}/${esc(c.total_cuotas)} · <span class="badge badge-${esc(c.estado)}">${esc(ESTADO_LABEL[c.estado] || c.estado)}</span></div></div>
        <div class="list-item-trail">
          <div class="list-item-amount">${esc(formatARS(c.saldo_pendiente_centavos))}</div>
          <button class="btn btn-primary" style="margin-top:6px;padding:8px 12px;font-size:12px" data-action="registrar-pago" data-negocio="${esc(c.negocio_id)}" data-credito="${esc(c.credito_id)}" data-monto="${esc(c.saldo_pendiente_centavos / 100)}">Cobrar</button>
        </div>
      </div>
    `).join('')}
  `);
}

// ---------------- Vista: Nueva venta ----------------
async function viewVentaNueva(view, clientePreId) {
  if (!state.negocios.length) { setHTML(view, `<div class="empty-state"><p>Primero creá un negocio (arriba, "Cambiar" → "Crear negocio nuevo").</p></div>`); return; }
  const negociosVenta = state.negocios.filter(n => puede('ventas.crear', n.id));
  const negocioSel = state.negocioActual || negociosVenta[0]?.id;
  if (!negocioSel || !negociosVenta.some(n => n.id === negocioSel)) { setHTML(view, '<div class="empty-state"><p>No tenés permiso para vender en este negocio.</p></div>'); return; }
  let clientePre = null;
  if (clientePreId) { try { clientePre = await api(`/clientes/${encodeURIComponent(clientePreId)}?negocio_id=${encodeURIComponent(negocioSel)}`); } catch { /* La búsqueda permite elegir otro cliente autorizado. */ } }
  if (!view.isConnected) return;
  const catalogo=await api(`/ventas/catalogo?negocio_id=${encodeURIComponent(negocioSel)}`);
  const productos=catalogo.productos||[],ventaManual=catalogo.venta_manual!==false;
  const storageKey='zilky-venta-pendiente:'+String(state.usuario?.id||'')+':'+negocioSel;
  const vendedores = state.usuario?.rol==='administrador' ? (await api('/usuarios')).filter(u=>u.activo===1&&(u.rol==='administrador'||(u.negocios||[]).some(n=>n.negocio_id===negocioSel&&n.activo===1))) : [];
  if (!view.isConnected) return;

  setHTML(view, `
    <div class="sales-heading"><div><h1>Nueva venta</h1><p>Elegí los productos y confirmá en un solo paso.</p></div><a class="btn btn-secondary" href="#/ventas/historial">Ver ventas</a></div>
    <div id="vPendiente"></div>
    <div class="card sale-form" id="vForm">
      <div class="field">
        <label>Negocio</label>
        <select id="vNegocio">${negociosVenta.map((n) => `<option value="${esc(n.id)}" ${esc(n.id === negocioSel ? 'selected' : '')}>${esc(n.nombre)}</option>`).join('')}</select>
      </div>
      <div class="field">
        <label>Cliente</label>
        <input id="vClienteBuscar" placeholder="Buscar cliente (o crear uno nuevo)" value="${esc(clientePre ? clientePre.nombre + ' ' + (clientePre.apellido || '') : '')}" />
        <input type="hidden" id="vClienteId" value="${esc(clientePre?.id || '')}" />
        <div id="vClienteResultados"></div>
      </div>
      <div class="field">
        ${state.usuario?.rol==='administrador'?`<label for="vVendedor">Vendedor</label><select id="vVendedor">${vendedores.map(u=>`<option value="${esc(u.id)}" ${u.id===state.usuario.id?'selected':''}>${esc(u.nombre||u.email)}</option>`).join('')}</select>`:''}
      </div>
      <div class="field">
        <label for="vFechaCompra">Fecha de compra</label>
        <input type="date" id="vFechaCompra" value="${esc(todayISO())}" required aria-describedby="vFechaCompraAyuda" />
        <div class="field-hint" id="vFechaCompraAyuda">Día en que se hizo la venta. Es independiente de la fecha de la primera cuota.${state.usuario?.rol==='administrador'?' La comisión generada toma esta fecha.':''}</div>
      </div>
      <h2 class="sale-subtitle">Productos</h2>
      <div class="sale-add-row">
        <div class="field"><label for="vCatalogoBuscar">Buscar en el catálogo</label><input id="vCatalogoBuscar" placeholder="Nombre, variante o categoría"><select id="vProducto" aria-label="Producto"><option value="">Elegir producto</option>${productos.map(p=>`<option value="${esc(p.id)}">${esc(p.nombre)}${p.combo?' · Combo':''}</option>`).join('')}</select></div>
        <div class="field sale-quantity"><label for="vCantidad">Cantidad</label><input id="vCantidad" type="number" min="1" step="1" value="1"></div>
        <button type="button" class="btn btn-primary" id="vAgregar">Agregar</button>
      </div>
      <div id="vCarrito" class="sale-cart" aria-live="polite"></div>
      ${ventaManual?`<details class="sale-manual"><summary>Agregar producto sin catálogo</summary><div class="field"><label for="vManualNombre">Descripción</label><input id="vManualNombre" maxlength="500" placeholder="Qué vendiste (ej: remera, jean)"></div><div class="field-hint">El precio va en el Monto total. Lo que escribas queda guardado en la compra del cliente.</div><button type="button" id="vManualAgregar" class="btn btn-secondary">Agregar</button></details>`:''}
      <div class="field"><label for="vCanal">Tipo de venta</label><select id="vCanal"><option value="minorista">Minorista</option><option value="mayorista">Mayorista</option></select></div>
      <div class="field-row">
        <div class="field"><label>Monto total</label><input type="number" id="vMontoTotal" placeholder="0" /></div>
        <div class="field" id="vEntregaField"><label>Entrega inicial</label><input type="number" id="vEntrega" placeholder="0" value="0" /></div>
      </div>
      <div class="field"><label>Medio de pago</label><select id="vMedioEntrega"><option value="efectivo">Efectivo</option><option value="transferencia">Transferencia</option><option value="tarjeta">Tarjeta</option><option value="mercado_pago">Mercado Pago</option><option value="otro">Otro</option></select></div>
      <div class="field">
        <label>Modalidad de pago</label>
        <div class="segmented" id="vModalidad">
          <button type="button" class="active" data-val="contado">Contado</button>
          <button type="button" data-val="libre">Fiado / cuenta</button>
          <button type="button" data-val="cuotas">Cuotas</button>
          <button type="button" data-val="unico">Pago único pendiente</button>
        </div>
      </div>
      <div id="vCamposModalidad"></div>
      <button class="btn btn-primary btn-block btn-lg" id="btnCrearVenta" style="margin-top:8px">Confirmar venta</button>
    </div>
  `);

  const form=view.querySelector('#vForm');form.venta={productos,items:[],storageKey,ventaManual};
  renderCamposModalidad('contado');
  const paint=()=>pintarCarritoVenta(form);paint();
  view.querySelector('#vAgregar').onclick=()=>{
    const p=productos.find(x=>x.id===view.querySelector('#vProducto').value),qty=Number(view.querySelector('#vCantidad').value);
    if(!p||!Number.isInteger(qty)||qty<1)return toast('Elegí un producto y una cantidad válida',true);
    const precio=document.querySelector('#vModalidad button.active').dataset.val==='contado'?p.precio_contado_centavos:p.precio_financiado_centavos||p.precio_contado_centavos;
    if(!precio)return toast('El producto necesita un precio de venta. Podés cargarlo como venta manual si tenés permiso.',true);
    const old=form.venta.items.find(x=>x.producto_id===p.id&&x.precio_unitario_centavos===precio);
    if(old)old.cantidad+=qty;else form.venta.items.push({producto_id:p.id,descripcion:p.nombre,cantidad:qty,precio_unitario_centavos:precio,foto_url:p.foto_url,combo:p.combo});paint();
  };
  view.querySelector('#vCatalogoBuscar').oninput=e=>{const q=e.target.value.toLocaleLowerCase();const select=view.querySelector('#vProducto');setHTML(select,'<option value="">Elegir producto</option>'+productos.filter(p=>[p.nombre,p.categoria,p.variante].join(' ').toLocaleLowerCase().includes(q)).map(p=>`<option value="${esc(p.id)}">${esc(p.nombre)}${p.combo?' · Combo':''}</option>`).join(''));};
  if(ventaManual){const agregarManual=()=>{const input=view.querySelector('#vManualNombre'),nombre=input.value.trim();if(!nombre)return toast('Escribí qué vendiste',true);form.venta.items.push({descripcion:nombre,cantidad:1,manual:true});input.value='';paint();};view.querySelector('#vManualAgregar').onclick=agregarManual;view.querySelector('#vManualNombre').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();agregarManual();}};}
  view.querySelector('#vCarrito').oninput=e=>{const i=Number(e.target.dataset.qty);if(!Number.isInteger(i)||!form.venta.items[i])return;const qty=Number(e.target.value);if(!Number.isInteger(qty)||qty<1)return;form.venta.items[i].cantidad=qty;const amount=e.target.closest('.sale-line').querySelector(':scope > strong');if(amount)amount.textContent=formatARS(qty*form.venta.items[i].precio_unitario_centavos);actualizarTotalVenta(form);};
  view.querySelector('#vCarrito').onclick=e=>{const b=e.target.closest('[data-remove]');if(!b)return;form.venta.items.splice(Number(b.dataset.remove),1);if(!form.venta.items.length)form.querySelector('#vMontoTotal').value='';paint();};
  const pending=leerVentaPendiente(storageKey);
  if(pending){setHTML(view.querySelector('#vPendiente'),'<div class="card sale-pending"><strong>Hay una venta pendiente de confirmar</strong><p>Comprobá su resultado antes de registrar otra. Esto evita duplicados si se cortó la conexión.</p><button type="button" class="btn btn-primary" id="vRecuperar">Comprobar venta pendiente</button></div>');view.querySelector('#btnCrearVenta').disabled=true;view.querySelector('#vRecuperar').onclick=()=>enviarVentaPendiente(form,pending,view.querySelector('#vRecuperar'));}

  document.getElementById('vModalidad').addEventListener('click', (e) => {
    const btn = e.target.closest('button'); if (!btn) return;
    document.querySelectorAll('#vModalidad button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    renderCamposModalidad(btn.dataset.val);
    for(const x of form.venta.items){const p=productos.find(p=>p.id===x.producto_id);if(p)x.precio_unitario_centavos=btn.dataset.val==='contado'?p.precio_contado_centavos:p.precio_financiado_centavos||p.precio_contado_centavos;}
    pintarCarritoVenta(form);
  });
  document.getElementById('vNegocio').addEventListener('change', e => setNegocio(e.target.value));

  let tBuscar, busquedaActual = 0;
  const clienteBuscar = view.querySelector('#vClienteBuscar');
  const clienteResultados = view.querySelector('#vClienteResultados');
  clienteBuscar.addEventListener('input', (e) => {
    clearTimeout(tBuscar);
    const q = e.target.value.trim(), busqueda = ++busquedaActual;
    view.querySelector('#vClienteId').value = '';
    setHTML(clienteResultados, '');
    if (q.length < 2) return;
    tBuscar = setTimeout(async () => {
      if (!view.isConnected) return;
      try {
        const res = await api(`/clientes?q=${encodeURIComponent(q)}&negocio_id=${encodeURIComponent(negocioSel)}`);
        if (!view.isConnected || busqueda !== busquedaActual) return;
        setHTML(clienteResultados, res.slice(0, 5).map((c) => `
          <div class="list-item" style="margin-top:6px" data-action="elegir-cliente-venta" data-id="${esc(c.id)}" data-nombre="${esc(c.nombre)} ${esc(c.apellido || '')}">
            <span class="avatar">${esc(iniciales(c.nombre, c.apellido))}</span>
            <div class="list-item-body"><div class="list-item-title">${esc(c.nombre)} ${esc(c.apellido || '')}</div><div class="list-item-sub">${esc(c.telefono || '')}</div></div>
          </div>
        `).join('') || `<div class="field-hint">Sin resultados. <span data-action="crear-cliente-inline" style="color:var(--accent);cursor:pointer">Crear cliente nuevo →</span></div>`);
      } catch (err) {
        if (view.isConnected && busqueda === busquedaActual) setHTML(clienteResultados, `<div class="field-hint">${esc(err.message)}</div>`);
      }
    }, 220);
  });

  document.getElementById('btnCrearVenta').addEventListener('click', () => submitVenta());
}

function renderCamposModalidad(modalidad) {
  const box = document.getElementById('vCamposModalidad');
  document.getElementById('vEntregaField').hidden=modalidad==='contado';
  if(modalidad==='contado'){setHTML(box,'<p class="field-hint">Cobro completo. Podés dejar el cliente sin identificar.</p>');return;}
  if (modalidad === 'cuotas') {
    setHTML(box, `
      <div class="field-row">
        <div class="field"><label>Cantidad de cuotas</label><input type="number" id="vCantCuotas" placeholder="6" /></div>
        <div class="field"><label>Valor de cada cuota</label><input type="number" id="vValorCuota" placeholder="0" /></div>
      </div>
      <div class="field"><label for="vFechaPrimera">Fecha de la primera cuota</label><input type="date" id="vFechaPrimera" value="${esc(todayISO())}" /><div class="field-hint">Vencimiento acordado con el cliente; puede ser el mes siguiente a la compra.</div></div>
    `);
  } else {
    setHTML(box, `<div class="field"><label>Fecha límite de pago</label><input type="date" id="vFechaLimite" /></div><div class="field-hint">Si no elegís una fecha, se usan 30 días desde la fecha de compra por defecto.</div>`);
  }
}

function pintarCarritoVenta(form){
 const items=form.venta.items;setHTML(form.querySelector('#vCarrito'),items.map((x,i)=>x.manual?`<div class="sale-line"><div class="sale-line-name"><strong>${esc(x.descripcion)}</strong><small>Sin catálogo · el precio va en el Monto total</small></div><button type="button" class="btn btn-ghost" data-remove="${i}" aria-label="Quitar ${esc(x.descripcion)}">×</button></div>`:`<div class="sale-line">${x.foto_url?`<img src="${esc(x.foto_url)}" alt="" class="sale-photo">`:''}<div class="sale-line-name"><strong>${esc(x.descripcion)}</strong><small>${esc(formatARS(x.precio_unitario_centavos))} por unidad${x.combo?' · Combo':''}</small></div><input type="number" data-qty="${i}" value="${x.cantidad}" min="1" step="1" aria-label="Cantidad de ${esc(x.descripcion)}"><strong>${esc(formatARS(x.cantidad*x.precio_unitario_centavos))}</strong><button type="button" class="btn btn-ghost" data-remove="${i}" aria-label="Quitar ${esc(x.descripcion)}">×</button></div>`).join('')||'<p class="sale-empty">Agregá los productos de esta venta.</p>');actualizarTotalVenta(form);
}
function actualizarTotalVenta(form){
 const input=form.querySelector('#vMontoTotal'),items=form.venta.items;
 const conManual=items.some(x=>x.manual),catalogo=items.filter(x=>!x.manual).reduce((s,x)=>s+x.cantidad*x.precio_unitario_centavos,0);
 input.readOnly=(!!items.length&&!conManual)||!form.venta.ventaManual;if(items.length&&!conManual)input.value=catalogo/100;
}
// Los productos sin catálogo no llevan precio propio: se quedan con la parte del Monto total
// que no cubren los productos del catálogo (así el total coincide y la descripción se guarda).
function itemsParaEnviar(items,montoTotal){
 const catalogo=items.filter(x=>!x.manual),manuales=items.filter(x=>x.manual);
 const sumaCatalogo=catalogo.reduce((s,x)=>s+x.cantidad*x.precio_unitario_centavos,0);
 const limpio=({producto_id,descripcion,cantidad,precio_unitario_centavos})=>({producto_id,descripcion,cantidad,precio_unitario_centavos});
 if(!manuales.length)return items.map(limpio);
 const resto=montoTotal-sumaCatalogo;if(resto<0)return null;
 return [...catalogo.map(limpio),...manuales.map((x,i)=>({descripcion:x.descripcion,cantidad:1,precio_unitario_centavos:i===0?resto:0}))];
}
function leerVentaPendiente(key){try{return JSON.parse(sessionStorage.getItem(key)||'null');}catch{return null;}}
async function enviarVentaPendiente(form,body,button){
 button.disabled=true;
 try{
  const r=await api('/ventas',{method:'POST',body:JSON.stringify(body)});sessionStorage.removeItem(form.venta.storageKey);
  if(r.advertencias?.length)toast(r.advertencias.join(' '));else toast('Venta registrada ✓');
  location.hash=body.cliente_id?`#/clientes/${body.cliente_id}`:'#/ventas/historial';
 }catch(err){
  button.disabled=false;
  if(err.status>=400&&err.status<500&&err.status!==409){sessionStorage.removeItem(form.venta.storageKey);document.getElementById('btnCrearVenta').disabled=false;document.getElementById('vPendiente').replaceChildren();}
  if(!err.status||err.status>=500){button.textContent='Comprobar venta pendiente';toast('No se pudo confirmar el resultado. Reintentá con este botón para evitar duplicados.',true);}
  else toast(err.message,true);
 }
}
async function submitVenta(){
 const button=document.getElementById('btnCrearVenta');if(!button||button.disabled)return;
 const form=document.getElementById('vForm'),pending=leerVentaPendiente(form.venta.storageKey);
 if(pending)return enviarVentaPendiente(form,pending,button);
 const negocio_id=document.getElementById('vNegocio').value,cliente_id=document.getElementById('vClienteId').value||null;
 const seleccion=document.querySelector('#vModalidad button.active').dataset.val;
 const fecha=document.getElementById('vFechaCompra').value;
 if(!fecha)return toast('Elegí la fecha de compra',true);
 if(!cliente_id&&seleccion!=='contado')return toast('Elegí un cliente de la lista',true);
 const manualPendiente=document.getElementById('vManualNombre')?.value.trim();
 if(manualPendiente&&form.venta.ventaManual){form.venta.items.push({descripcion:manualPendiente,cantidad:1,manual:true});document.getElementById('vManualNombre').value='';pintarCarritoVenta(form);}
 const monto_total_centavos=toCentavos(document.getElementById('vMontoTotal').value);
 if(monto_total_centavos<=0)return toast('Ingresá el monto total',true);
 const itemsVenta=itemsParaEnviar(form.venta.items,monto_total_centavos);
 if(!itemsVenta)return toast('El monto total no puede ser menor que los productos del catálogo',true);
 const entrega_inicial_centavos=seleccion==='contado'?monto_total_centavos:toCentavos(document.getElementById('vEntrega').value);
 if(entrega_inicial_centavos>monto_total_centavos)return toast('La entrega supera el total',true);
 const body={negocio_id,cliente_id,fecha,modalidad:seleccion==='contado'?'unico':seleccion,canal:document.getElementById('vCanal').value,monto_total_centavos,entrega_inicial_centavos,medio_pago_entrega:document.getElementById('vMedioEntrega').value,comision_usuario_id:document.getElementById('vVendedor')?.value||undefined,items:itemsVenta,plan:{},solicitud_id:crypto.randomUUID()};
 if(seleccion==='cuotas')body.plan={cantidad_cuotas:Number(document.getElementById('vCantCuotas').value),valor_cuota_centavos:toCentavos(document.getElementById('vValorCuota').value),fecha_primera_cuota:document.getElementById('vFechaPrimera').value,intervalo_dias:30};
 else if(seleccion!=='contado'&&document.getElementById('vFechaLimite').value)body.plan.fecha_limite=document.getElementById('vFechaLimite').value;
 sessionStorage.setItem(form.venta.storageKey,JSON.stringify(body));return enviarVentaPendiente(form,body,button);
}

// ---------------- Vista: Productos ----------------
function productoContexto() {
  const negocio=state.negocioActual, usuario=state.usuario, token=getToken();
  return {api,openSheet,closeSheet,toast,refresh:render,negocio,negocios:state.negocios,
    valid:()=>state.usuario===usuario && getToken()===token && state.negocioActual===negocio};
}
async function viewProductos(view) {
  if (!state.negocioActual) { setHTML(view, `<div class="empty-state"><p>Elegí un negocio arriba para ver su catálogo.</p></div>`); return; }
  const ctx=productoContexto();
  const productos = await api(`/productos?negocio_id=${state.negocioActual}`);
  if (!view.isConnected || !ctx.valid()) return;
  const admin=state.usuario?.rol==='administrador';
  setHTML(view, `<div class="section-title">Productos · ${esc(negocioNombre(state.negocioActual))}</div>
    ${admin?'<div class="product-actions"><button class="btn btn-primary" id="product-new">Nuevo producto</button><a class="btn btn-secondary" href="#/comisiones">Comisiones</a></div>':''}
    ${productos.length===0?'<div class="empty-state"><p>Sin productos cargados.</p></div>':productos.map(p=>`
      <article class="product-card"><div class="list-item">
        ${p.foto_url?`<img class="product-thumbnail" src="${esc(p.foto_url)}" alt="${esc(p.nombre)}" loading="lazy" referrerpolicy="no-referrer">`:`<span class="avatar">${esc(p.nombre[0])}</span>`}
        <div class="list-item-body"><div class="list-item-title">${esc(p.nombre)}</div><div class="list-item-sub">${esc(p.variante||p.categoria||'')} · Stock: ${esc(p.stock===null?'sin control':p.stock)}${p.stock!==null&&p.stock<=p.stock_minimo?' · Stock bajo':''}</div></div>
        <div class="list-item-trail"><div class="list-item-amount">${esc(formatARS(p.precio_financiado_centavos))}</div></div></div>
        ${admin?`<div class="product-actions"><button class="btn btn-secondary" data-product-edit="${esc(p.id)}">Editar</button><button class="btn btn-secondary" data-product-stock="${esc(p.id)}">Reponer / Ajustar</button><button class="btn btn-secondary" data-product-history="${esc(p.id)}">Historial</button></div>`:''}</article>`).join('')}`);
  const action=(selector,method)=>view.querySelectorAll(selector).forEach(el=>el.addEventListener('click',async()=>{try{const mod=await import('./productosEditor.js');if(ctx.valid())await mod[method](ctx,el.dataset.productEdit||el.dataset.productStock||el.dataset.productHistory||null);}catch(err){toast(err.message,true);}}));
  action('#product-new','productoEditor');action('[data-product-edit]','productoEditor');action('[data-product-stock]','productoStock');action('[data-product-history]','productoHistorial');
}

// ---------------- Vista: Comprobantes ----------------
async function viewComprobantes(view, clienteId = null) {
  if (!state.negocioActual) { setHTML(view, `<div class="empty-state"><p>Elegí un negocio arriba para ver sus comprobantes.</p></div>`); return; }
  if ((clienteId && !puede('clientes.ver')) || (!clienteId && state.usuario?.rol !== 'administrador')) {
    setHTML(view, '<div class="empty-state"><p>No tenés permiso para ver los comprobantes de este cliente en este negocio.</p></div>'); return;
  }
  const comprobantes = await api(`/comprobantes?negocio_id=${encodeURIComponent(state.negocioActual)}${clienteId ? `&cliente_id=${encodeURIComponent(clienteId)}` : ''}`);
  if (!view.isConnected) return;
  setHTML(view, `
    ${clienteId ? `<a class="btn btn-ghost" href="#/clientes/${esc(clienteId)}">${iconChevronLeft()}Volver a la ficha</a><p class="field-hint">Solo comprobantes de este cliente en el negocio seleccionado.</p>` : ''}
    <div class="section-title">Comprobantes · ${esc(negocioNombre(state.negocioActual))}</div>
    ${comprobantes.length === 0 ? '<div class="empty-state"><p>Todavía no hay comprobantes.</p></div>' : comprobantes.map((c) => `
      <div class="list-item" style="cursor:default">
        <span class="avatar">${esc(c.estado === 'anulado' ? '✕' : '✓')}</span>
        <div class="list-item-body">
          <div class="list-item-title">${esc(c.numero)}${c.estado === 'anulado' ? ' <span class="badge badge-mora">Anulado</span>' : ''}</div>
          <div class="list-item-sub">${esc(etiquetaPago(c.tipo_pago))} · ${esc(fmtFecha(c.fecha_hora))} · ${esc(c.medio_pago || '')}</div>
        </div>
        <div class="list-item-trail">
          <div class="list-item-amount" style="${esc(c.estado === 'anulado' ? 'text-decoration:line-through;color:var(--text-faint)' : '')}">${esc(formatARS(c.monto_centavos))}</div>
          ${c.estado !== 'anulado' && !['entrega_inicial','pedido_web'].includes(c.tipo_pago) && puede('comprobantes.anular',state.negocioActual) ? `<button class="btn btn-ghost" style="padding:4px 8px;font-size:11px;margin-top:4px" data-action="anular-comprobante" data-id="${esc(c.id)}">Anular</button>` : ''}
        </div>
      </div>
    `).join('')}
  `);
}

function abrirAnularComprobante(comprobanteId) {
  openSheet(`
    <div class="sheet-handle"></div>
    <div class="sheet-title">Anular comprobante</div>
    <div class="sheet-sub">No se borra: queda marcado como anulado y el saldo vuelve a quedar pendiente.</div>
    <div class="field"><label>Motivo</label><input id="anMotivo" placeholder="Ej: se cargó por error" /></div>
    <div class="sheet-actions">
      <button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>
      <button class="btn btn-danger" id="btnConfirmarAnular">Anular</button>
    </div>
  `);
  document.getElementById('btnConfirmarAnular').addEventListener('click', async () => {
    const motivo = document.getElementById('anMotivo').value.trim();
    if (!motivo) return toast('Contá el motivo', true);
    try {
      await api(`/comprobantes/${comprobanteId}/anular`, { method: 'POST', body: JSON.stringify({ motivo }) });
      closeSheet(); toast('Comprobante anulado'); render();
    } catch (err) { toast(err.message, true); }
  });
}

// ---------------- Vista: Configuración del negocio ----------------
async function viewConfiguracion(view) {
  if (!state.negocioActual) { setHTML(view, `<div class="empty-state"><p>Elegí un negocio arriba para configurarlo.</p></div>`); return; }
  const n = await api(`/negocios/${state.negocioActual}`);
  if (!view.isConnected) return;
  const reglas = JSON.parse(n.recordatorio_dias || '[]');
  const opcionesRecordatorio = [7, 5, 3, 2, 1, 0];

  setHTML(view, `
    <div class="section-title">Configuración · ${esc(n.nombre)}</div>
    <div class="card">
      <div class="field-row">
        <div class="field"><label>Días de gracia</label><input type="number" id="cfGracia" value="${esc(n.dias_gracia)}" /></div>
        <div class="field"><label>Mora (%)</label><input type="number" id="cfMoraValor" value="${esc(n.mora_valor)}" /></div>
      </div>
      <div class="field">
        <label>Mora calculada por</label>
        <select id="cfMoraPeriodo">
          <option value="dia" ${esc(n.mora_periodo === 'dia' ? 'selected' : '')}>Día</option>
          <option value="semana" ${esc(n.mora_periodo === 'semana' ? 'selected' : '')}>Semana</option>
          <option value="mes" ${esc(n.mora_periodo === 'mes' ? 'selected' : '')}>Mes</option>
        </select>
      </div>
    </div>
    <div class="section-title">Recordatorios de WhatsApp</div>
    <div class="card"><label><input id="cfEquipos" type="checkbox" ${n.seguimiento_equipos===1?'checked':''} /> Registrar entregas y retiros de equipos</label><p class="field-hint">Activá esta opción solo en los negocios que necesiten seguimiento de equipos. Las modalidades de pago se eligen en cada venta.</p></div>
    <div class="field-hint" style="margin-bottom:10px">Elegí con cuántos días de anticipación aparece el cliente en la lista de "para recordar hoy".</div>
    <div>
      ${opcionesRecordatorio.map((d) => `
        <button type="button" class="chip-toggle ${esc(reglas.includes(d) ? 'active' : '')}" data-dia="${esc(d)}">${d === 0 ? 'El mismo día' : `${d} día(s) antes`}</button>
      `).join('')}
    </div>
    <button class="btn btn-primary btn-block btn-lg" id="btnGuardarConfig" style="margin-top:20px">Guardar</button>
  `);

  const reglasActuales = new Set(reglas);
  view.querySelectorAll('.chip-toggle').forEach((chip) => {
    chip.addEventListener('click', () => {
      const d = Number(chip.dataset.dia);
      if (reglasActuales.has(d)) { reglasActuales.delete(d); chip.classList.remove('active'); }
      else { reglasActuales.add(d); chip.classList.add('active'); }
    });
  });

  document.getElementById('btnGuardarConfig').addEventListener('click', async () => {
    try {
      await api(`/negocios/${state.negocioActual}`, {
        method: 'PATCH',
        body: JSON.stringify({
          dias_gracia: Number(document.getElementById('cfGracia').value),
          mora_valor: Number(document.getElementById('cfMoraValor').value),
          mora_periodo: document.getElementById('cfMoraPeriodo').value,
          recordatorio_dias: Array.from(reglasActuales).sort((a, b) => b - a),
          seguimiento_equipos: document.getElementById('cfEquipos').checked ? 1 : 0,
        }),
      });
      toast('Configuración guardada ✓');
    } catch (err) { toast(err.message, true); }
  });
}

// ---------------- Vista: Más ----------------
async function viewMas(view) {
  setHTML(view, `
    <div class="section-title">Más</div>
    <a class="list-item" href="#/productos"><span class="avatar">${iconProductos()}</span><div class="list-item-body"><div class="list-item-title">Productos y stock</div></div><span class="chev">${iconChevron()}</span></a>
    ${plataforma()?.duena?`<a class="list-item" href="#/plataforma"><span class="avatar">★</span><div class="list-item-body"><div class="list-item-title">Panel de la plataforma</div><div class="list-item-sub">Suscriptores, descarga para Excel y funciones</div></div><span class="chev">${iconChevron()}</span></a>`:''}
    ${plataforma()&&state.usuario?.rol==='administrador'?`<a class="list-item" href="#/suscripcion"><span class="avatar">$</span><div class="list-item-body"><div class="list-item-title">Suscripción</div><div class="list-item-sub">Estado y pago mensual</div></div><span class="chev">${iconChevron()}</span></a>`:''}
    ${funcionOn('tienda')?`<a class="list-item" href="#/tienda"><span class="avatar">${iconProductos()}</span><div class="list-item-body"><div class="list-item-title">Tienda web y pedidos</div><div class="list-item-sub">Catálogo para compartir con tus clientes</div></div><span class="chev">${iconChevron()}</span></a>`:''}
    ${funcionOn('tiendanube')&&state.usuario?.rol==='administrador'?'<a class="list-item" href="#/tiendanube"><div class="list-item-body"><div class="list-item-title">Conexión con Tiendanube</div><div class="list-item-sub">Autorizar cuenta y vincular talles y colores</div></div></a>':''}
    ${funcionOn('tiendanube')&&(state.usuario?.rol==='administrador'||(puede('tienda.pedidos')&&puede('ventas.crear')))?'<a class="list-item" href="#/tiendanube/pedidos"><div class="list-item-body"><div class="list-item-title">Pedidos Tiendanube</div><div class="list-item-sub">Confirmar entrega y dinero realmente recibido</div></div></a>':''}
    <a class="list-item" href="#/comprobantes"><span class="avatar">🧾</span><div class="list-item-body"><div class="list-item-title">Comprobantes</div></div><span class="chev">${iconChevron()}</span></a>
    <a class="list-item" href="#/configuracion"><span class="avatar">⚙️</span><div class="list-item-body"><div class="list-item-title">Configuración del negocio</div></div><span class="chev">${iconChevron()}</span></a>
    <a class="list-item" href="#/empleados"><span class="avatar">👥</span><div class="list-item-body"><div class="list-item-title">Empleados y permisos</div></div><span class="chev">${iconChevron()}</span></a>
    ${state.usuario?.rol==='administrador'?'<a class="list-item" href="#/caja"><span class="avatar">$</span><div class="list-item-body"><div class="list-item-title">Caja</div></div></a>':''}
    ${state.usuario?.rol==='administrador'?'<a class="list-item" href="#/contratos">Contratos · Editor de documentos</a>':''}
    <a class="list-item" href="#/ventas/historial">Ventas</a>
    <a class="list-item" href="#/comisiones">Comisiones</a>
    ${state.usuario?.rol==='administrador'?'<a class="list-item" href="#/exportaciones">Exportaciones · Descargar para Excel</a>':''}
    <div class="section-title">Cuenta</div>
    <div class="list-item" data-action="logout"><span class="avatar">⎋</span><div class="list-item-body"><div class="list-item-title">Cerrar sesión</div></div></div>
  `);
}

// ---------------- Empleados y permisos ----------------
const PERMISOS_EMPLEADO = ['clientes.ver','clientes.editar','cuotas.editar','ventas.crear','pagos.registrar','productos.ver','tienda.editar','tienda.pedidos','cobranzas.ver','costos.ver','comprobantes.anular','empleados.gestionar'];
const ETIQUETAS_PERMISOS_EMPLEADO = {'cuotas.editar':'Editar cuotas','tienda.editar':'Administrar productos de la tienda web','tienda.pedidos':'Gestionar pedidos y contactos de la tienda web'};
function parseJsonSeguro(v, fallback = {}) { if (v && typeof v === 'object') return v; try { return JSON.parse(v || ''); } catch { return fallback; } }
function resumenAsignaciones(asignaciones, negocioMap) {
  return asignaciones.filter(a => a.activo !== 0).map(a => `<details><summary>${esc(negocioMap[a.negocio_id]?.nombre || a.negocio_id)}</summary><p>${esc(Object.entries(parseJsonSeguro(a.permisos)).filter(([,v])=>v===true).map(([p])=>ETIQUETAS_PERMISOS_EMPLEADO[p]||p).join(' · ') || 'Sin permisos habilitados')}</p></details>`).join('') || 'Sin negocios asignados';
}
async function viewEmpleados(view) {
  const admin = state.usuario?.rol === 'administrador';
  const [usuarios, invitaciones, negocios] = await Promise.all([api('/usuarios'), admin ? api('/invitaciones') : [], api('/negocios')]);
  if (!view.isConnected) return;
  const negocioMap = Object.fromEntries(negocios.map(n => [n.id, n]));
  const empleados = usuarios.filter(u => u.rol !== 'administrador');
  let html = `<div class="section-title">Empleados y permisos</div><div class="card"><div class="section-title">Empleados</div><p>Los permisos se aplican por negocio. Abrí un negocio para consultar sus permisos.</p>`;
  if (!empleados.length) html += `<p>No hay empleados que puedas administrar.</p>`;
  for (const u of empleados) {
    html += `<div class="list-item"><div class="list-item-body"><div class="list-item-title">${esc(u.nombre || 'Sin nombre')} · ${u.activo ? 'Activo' : 'Inactivo'}</div><div class="list-item-sub">${esc(u.email)}</div>${resumenAsignaciones(u.negocios || [], negocioMap)}</div><div class="employee-actions"><button class="btn btn-secondary" data-action="toggle-empleado" data-id="${esc(u.id)}" data-activo="${u.activo ? '0' : '1'}">${u.activo ? 'Desactivar' : 'Activar'}</button><button class="btn btn-secondary" data-action="editar-empleado" data-id="${esc(u.id)}">Editar permisos</button></div></div>`;
  }
  html += `</div>`;
  if (admin) {
    html += `<div class="card" style="margin-top:14px"><div class="section-title">Invitar empleado</div><p>Seleccioná negocios y configurá los permisos de cada uno. El enlace vence en 7 días.</p><div class="field"><label for="invEmail">Email</label><input id="invEmail" type="email" maxlength="254" placeholder="empleado@email.com"></div><div class="field"><label for="invNombreEmpleado">Nombre</label><input id="invNombreEmpleado" maxlength="200" placeholder="Nombre (opcional)"></div>`;
    for (const n of negocios) html += bloquePermisos(n, 'inv', {}, false);
    html += `<button class="btn btn-primary btn-block" data-action="enviar-invitacion" ${negocios.length ? '' : 'disabled'}>Invitar y enviar email</button>${negocios.length ? '' : '<p>Primero creá un negocio para poder asignarlo.</p>'}</div><div class="card" style="margin-top:14px"><div class="section-title">Historial de invitaciones</div>`;
    if (!invitaciones.length) html += `<p>No hay invitaciones.</p>`;
    for (const inv of invitaciones) {
      const estado = inv.estado === 'pendiente' && new Date(inv.expira_en).getTime() <= Date.now() ? 'vencida' : inv.estado;
      const usada = estado === 'usada';
      const cuentaExiste = empleados.some(u => u.email.toLowerCase() === inv.email.toLowerCase());
      html += `<div class="list-item" data-invitacion-estado="${esc(estado)}"><div class="list-item-body"><div class="list-item-title">${esc(inv.email)}</div><div class="list-item-sub">${esc(({pendiente:'Pendiente',usada:'Usada',vencida:'Vencida',revocada:'Revocada'})[estado] || estado)} · Vencimiento: ${esc(fmtFecha(inv.expira_en))}</div>${resumenAsignaciones(parseJsonSeguro(inv.negocios, []), negocioMap)}</div><div class="employee-actions">${!usada && !cuentaExiste ? `<button class="btn btn-secondary" data-action="regenerar-invitacion" data-id="${esc(inv.id)}">Regenerar y reenviar</button>` : ''}${estado === 'pendiente' ? `<button class="btn btn-secondary" data-action="revocar-invitacion" data-id="${esc(inv.id)}">Revocar</button>` : ''}</div></div>`;
    }
    html += `</div>`;
  }
  setHTML(view, html);
}
function bloquePermisos(n, prefijo, permisos, activo) {
  return `<fieldset class="employee-business"><legend><label><input type="checkbox" class="${esc(prefijo)}-negocio-check" data-id="${esc(n.id)}" ${activo ? 'checked' : ''}> ${esc(n.nombre)}</label></legend><div class="employee-permissions">${PERMISOS_EMPLEADO.map(p => `<label><input type="checkbox" class="${esc(prefijo)}-permiso-check" data-negocio="${esc(n.id)}" data-permiso="${esc(p)}" ${permisos[p] === true ? 'checked' : ''} ${activo ? '' : 'disabled'}> ${p==='cuotas.editar'?`<span>${esc(ETIQUETAS_PERMISOS_EMPLEADO[p])}<br><small class="field-hint">Corregir vencimientos e importes de cuotas pendientes. Requiere ver clientes.</small></span>`:esc(ETIQUETAS_PERMISOS_EMPLEADO[p]||p)}</label>`).join('')}</div></fieldset>`;
}
document.addEventListener('change', e => {
  if (e.target.matches('.inv-negocio-check,.edit-negocio-check')) {
    e.target.closest('fieldset').querySelectorAll('[data-permiso]').forEach(cb => { cb.disabled = !e.target.checked; });
  }
});
function recogerAsignaciones(prefijo) {
  return [...document.querySelectorAll(`.${prefijo}-negocio-check:checked`)].map(cb => {
    const permisos = {};
    cb.closest('fieldset').querySelectorAll('[data-permiso]').forEach(p => { permisos[p.dataset.permiso] = p.checked; });
    return { negocio_id: cb.dataset.id, permisos };
  });
}
async function accionEmpleado(selector, action) {
  const btn = typeof selector === 'string' ? document.querySelector(selector) : [...document.querySelectorAll('[data-action]')].find(el=>el.dataset.action===selector.action && el.dataset.id===selector.id);
  if (btn?.disabled) return;
  if (btn) btn.disabled = true;
  try { await action(); } catch(e) { toast(e.message, true); }
  finally { if (btn) btn.disabled = false; }
}
async function toggleEmpleado(id, activo) {
  if (!activo && !confirm('¿Desactivar al empleado? Perderá acceso inmediatamente.')) return;
  return accionEmpleado({action:'toggle-empleado',id}, async () => {
    await api(`/usuarios/${encodeURIComponent(id)}`, { method:'PATCH', body:JSON.stringify({ activo: activo ? 1 : 0 }) });
    toast('Empleado actualizado ✓'); await render();
  });
}
async function editarEmpleado(id) {
  try {
    const [u, todos] = await Promise.all([api(`/usuarios/${encodeURIComponent(id)}`), api('/negocios')]);
    const negocios = todos.filter(n => puede('empleados.gestionar', n.id));
    let html = `<div class="sheet-handle"></div><div class="sheet-title">Editar empleado</div><p>${esc(u.email)}</p><div class="field"><label for="editNombreEmpleado">Nombre</label><input id="editNombreEmpleado" maxlength="200" value="${esc(u.nombre || '')}"></div><p>Desmarcar un negocio revoca el acceso a ese negocio.</p>`;
    for (const n of negocios) { const a=(u.negocios||[]).find(x=>x.negocio_id===n.id); html += bloquePermisos(n,'edit',parseJsonSeguro(a?.permisos,{}),a?.activo===1); }
    html += `<div class="sheet-actions"><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button><button class="btn btn-primary" data-action="guardar-empleado" data-id="${esc(id)}">Guardar</button></div>`;
    openSheet(html);
  } catch(e){ toast(e.message,true); }
}
async function guardarEmpleado(id) {
  return accionEmpleado('[data-action="guardar-empleado"]', async () => {
    await api(`/usuarios/${encodeURIComponent(id)}`, {method:'PATCH', body:JSON.stringify({nombre:document.getElementById('editNombreEmpleado').value.trim(),negocios:recogerAsignaciones('edit')})});
    closeSheet(); toast('Empleado y permisos guardados ✓'); await render();
  });
}
function mostrarResultadoInvitacion(r) {
  const link = `${location.origin}${location.pathname}?token=${encodeURIComponent(r.token)}`;
  openSheet(`<div class="sheet-handle"></div><div class="sheet-title">Invitación creada</div><p>${esc(r.emailEnviado ? 'El proveedor aceptó el email para su envío.' : r.emailError || 'No se pudo enviar el email.')}</p><p>Compartí este enlace únicamente con la persona invitada. Se utiliza una sola vez y vence en 7 días.</p><div class="field"><label for="invLinkResultado">Enlace de invitación</label><input id="invLinkResultado" readonly value="${esc(link)}"></div><div class="sheet-actions"><button class="btn btn-secondary" data-action="copiar-invitacion">Copiar enlace</button><button class="btn btn-primary" data-action="cerrar-sheet">Listo</button></div>`);
}
async function enviarInvitacion() {
  const input = document.getElementById('invEmail');
  const email=input.value.trim(), nombre=document.getElementById('invNombreEmpleado').value.trim(), negocios=recogerAsignaciones('inv');
  if(!email || !input.checkValidity()) return toast('Ingresá un email válido',true);
  if(!negocios.length) return toast('Seleccioná al menos un negocio',true);
  return accionEmpleado('[data-action="enviar-invitacion"]', async () => {
    const r=await api('/invitaciones',{method:'POST',body:JSON.stringify({email,nombre,negocios})}); await render(); mostrarResultadoInvitacion(r);
  });
}
async function revocarInvitacion(id) {
  if(!confirm('¿Revocar esta invitación? Su enlace dejará de funcionar.'))return;
  return accionEmpleado({action:'revocar-invitacion',id}, async()=>{await api(`/invitaciones/${encodeURIComponent(id)}/revocar`,{method:'POST'});toast('Invitación revocada');await render();});
}
async function regenerarInvitacion(id) {
  if(!confirm('¿Regenerar y reenviar? Todos los enlaces anteriores de este email dejarán de funcionar.'))return;
  return accionEmpleado({action:'regenerar-invitacion',id}, async()=>{const r=await api(`/invitaciones/${encodeURIComponent(id)}/regenerar`,{method:'POST'});await render();mostrarResultadoInvitacion(r);});
}
async function renderAceptarInvitacion() {
  const token = new URLSearchParams(location.search).get('token');
  document.getElementById('authScreen').style.display='none'; document.getElementById('root').style.display='none'; document.getElementById('invitacionScreen').style.display='flex';
  const btn=document.getElementById('btnAceptarInvitacion'), err=document.getElementById('invError'), info=document.getElementById('invitacionInfo');
  const fields=['invNombre','invPassword','invPassword2'].map(id=>document.getElementById(id));
  btn.disabled=true; btn.onclick=null; info.textContent='Verificando invitación…';
  try {
    const inv=await api('/auth/invitacion/consultar',{method:'POST',body:JSON.stringify({token}),headers:{'Content-Type':'application/json'}});
    info.textContent=`Invitación para ${inv.email}. Negocios: ${inv.negocios.map(n=>n.nombre).join(', ')}. Vence el ${fmtFecha(inv.expira_en)}.`;
    fields[0].value=inv.nombre || ''; fields.forEach(el=>el.disabled=false); btn.disabled=false;
  } catch(e) { info.textContent=e.message; fields.forEach(el=>el.disabled=true); return; }
  btn.onclick=async()=>{
    if(btn.disabled)return;
    const nombre=fields[0].value.trim(),password=fields[1].value,password2=fields[2].value;err.style.display='none';
    if(password.length<6){err.textContent='La contraseña debe tener al menos 6 caracteres';err.style.display='block';return;}
    if(password!==password2){err.textContent='Las contraseñas no coinciden';err.style.display='block';return;}
    btn.disabled=true;
    try {
      const data=await api('/auth/invitacion/aceptar',{method:'POST',body:JSON.stringify({token,password,nombre}),headers:{'Content-Type':'application/json'}});
      setToken(data.token); fields[1].value='';fields[2].value='';history.replaceState({},'',location.pathname+'#/inicio');document.getElementById('invitacionScreen').style.display='none';await arrancarApp();
    } catch(e) { err.textContent=e.message;err.style.display='block';btn.disabled=false; }
  };
}

// ---------------- WhatsApp helpers ----------------
function normalizePhone(tel) {
  const digits = (tel || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.startsWith('54') ? digits : `54${digits}`;
}
function waLink(tel, texto) { if (!tel) return '#'; return `https://wa.me/${normalizePhone(tel)}?text=${encodeURIComponent(texto)}`; }
function vencimientosClienteHtml(c) {
  const vencido = c.vencimientoVencido || (c.diasHastaVencimiento < 0 ? c.proximoVencimiento : null);
  const atraso = c.diasAtrasoVencimiento ?? -c.diasHastaVencimiento;
  const lineas = [];
  if (vencido) lineas.push(`Cuota vencida: ${esc(fmtFecha(vencido))} · ${esc(atraso)} días de atraso`);
  if (c.cuotasVencenHoy > 0 || (c.proximoVencimiento && c.diasHastaVencimiento === 0)) lineas.push('Cuota con vencimiento hoy');
  if (c.proximoVencimiento && c.diasHastaVencimiento > 0) lineas.push(`Próximo vencimiento: ${esc(fmtFecha(c.proximoVencimiento))} (en ${esc(c.diasHastaVencimiento)} días)`);
  return lineas.length ? lineas.join('<br>') : c.deudaTotalCentavos > 0 ? 'Revisá el detalle de las cuotas pendientes' : 'Sin obligaciones pendientes';
}
const importeMensaje = centavos => '$'+new Intl.NumberFormat('es-AR', {maximumFractionDigits:0}).format(centavos/100);
function mensajeSaludo(c) {
  const saludo = `${c.nombre}, cómo estás?`;
  // Nunca usar deudaTotalCentavos: incluye cuotas futuras no exigibles.
  if (Number.isSafeInteger(c.saldoExigibleCentavos) && c.saldoExigibleCentavos > 0) {
    const concepto = c.cuotasVencidas > 0
      ? c.cuotasVencenHoy > 0 ? 'tus cuotas vencidas y con vencimiento hoy' : c.cuotasVencidas === 1 ? 'tu cuota vencida' : 'tus cuotas vencidas'
      : c.cuotasVencenHoy === 1 ? 'tu cuota con vencimiento hoy' : 'tus cuotas con vencimiento hoy';
    return `${saludo}\nTenés un saldo pendiente de ${importeMensaje(c.saldoExigibleCentavos)}, correspondiente a ${concepto}.\nMantenenos al tanto.`;
  }
  if (c.proximoVencimiento && c.diasHastaVencimiento > 0) return `${saludo}\nTe recordamos que tu próxima cuota vence el ${fmtFecha(c.proximoVencimiento)}.\nMantenenos al tanto.`;
  return saludo;
}
function mensajeRecordatorio(c) {
  if (c.diasAntes <= 0) return mensajeSaludo({nombre:c.cliente_nombre, saldoExigibleCentavos:c.saldo_pendiente_centavos + (c.moraPendiente || 0), cuotasVencidas:c.diasAntes < 0 ? 1 : 0, cuotasVencenHoy:c.diasAntes === 0 ? 1 : 0});
  return `${c.cliente_nombre}, cómo estás?\nTe recordamos que tu cuota vence el ${fmtFecha(c.fecha_vencimiento)} (en ${c.diasAntes} día${c.diasAntes === 1 ? '' : 's'}). El importe de esa cuota es ${importeMensaje(c.saldo_pendiente_centavos)}.\nMantenenos al tanto.`;
}

// ---------------- Iconos ----------------
function iconSearch() { return `<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="1.8"/><path d="m20 20-3.5-3.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`; }
function iconChevron() { return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="m9 6 6 6-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`; }
function iconChevronLeft() { return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="m15 6-6 6 6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`; }
function iconCobrar(s = 20) { return `<svg width="${esc(s)}" height="${esc(s)}" viewBox="0 0 24 24" fill="none"><rect x="3" y="6" width="18" height="13" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M3 10h18M7 14.5h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`; }
function iconVenta() { return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M4 8h16l-1.4 10.1a2 2 0 0 1-2 1.9H7.4a2 2 0 0 1-2-1.9L4 8Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8 8V6a4 4 0 1 1 8 0v2" stroke="currentColor" stroke-width="1.8"/></svg>`; }
function iconClientes(s = 20) { return `<svg width="${esc(s)}" height="${esc(s)}" viewBox="0 0 24 24" fill="none"><circle cx="9" cy="8" r="3.2" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 20c.8-3.4 3-5.2 5.5-5.2S13.7 16.6 14.5 20" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`; }
function iconProductos() { return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M3 7l9-4 9 4-9 4-9-4Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M3 7v10l9 4 9-4V7" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`; }
function iconWhatsapp() { return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M12 3a9 9 0 0 0-7.6 13.8L3 21l4.4-1.4A9 9 0 1 0 12 3Z" stroke="currentColor" stroke-width="1.8"/></svg>`; }
function iconLlamar() { return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M5 4h3l2 5-2.5 1.5a11 11 0 0 0 5 5L14 13l5 2v3a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`; }
function iconNota() { return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M6 3h9l3 3v15H6V3Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 10h6M9 14h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`; }
function iconCalendario() { return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none"><rect x="3" y="5" width="18" height="16" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M3 9.5h18M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`; }

// ---------------- Delegación de eventos global ----------------
document.addEventListener('click', async (e) => {
  if(e.target.closest('[data-stop-propagation]') && !e.target.closest('button[data-action]'))return;
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const { action, id, credito, monto, nombre, fecha, delta } = el.dataset;

  if(action==='copiar-invitacion'){const input=document.getElementById('invLinkResultado');try{await navigator.clipboard.writeText(input.value);toast('Enlace copiado');}catch{input.focus();input.select();toast('Seleccioná y copiá el enlace');}return;}
  if(action==='volver-login'){history.replaceState({},'',location.pathname);document.getElementById('invitacionScreen').style.display='none';showAuthScreen();return;}
  if(action==='toggle-empleado')return toggleEmpleado(id,el.dataset.activo==='1');
  if(action==='editar-empleado')return editarEmpleado(id);
  if(action==='enviar-invitacion')return enviarInvitacion();
  if(action==='regenerar-invitacion')return regenerarInvitacion(id);
  if(action==='revocar-invitacion')return revocarInvitacion(id);
  if(action==='guardar-empleado')return guardarEmpleado(id);
  if(action==='nueva-venta'){closeSheet();location.hash='#/ventas/nueva';return;}
  if(action==='ir-cobrar'){closeSheet();location.hash='#/cobrar';return;}
  if(action==='crear-producto'){closeSheet();abrirCrearProducto();return;}
  if (action === 'ver-cliente') { closeSheet(); location.hash = `#/clientes/${id}`; }
  else if (action === 'elegir-negocio') { setNegocio(id || null); closeSheet(); }
  else if (action === 'ir-negocio') { setNegocio(id); location.hash = '#/inicio'; }
  else if (action === 'abrir-crear-negocio') abrirCrearNegocio();
  else if (action === 'cerrar-sheet') closeSheet();
  else if (action === 'registrar-pago') abrirRegistrarPago(credito, monto ? Number(monto) : null);
  else if (action === 'pago-general') abrirPagoGeneral(id, el.dataset.negocio);
  else if (action === 'ver-cliente-negocio') { setNegocio(id || null); const parts = parseHash(); if (parts[1]) render(); }
  else if (action === 'editar-seguimiento') abrirEditarSeguimiento(id);
  else if (action === 'corregir-financiacion') abrirCorreccionFinanciacion(credito,el.dataset.negocio,el.dataset.cuota);
  else if (action === 'corregir-fecha-pago') abrirCorreccionFechaPago(id,el.dataset.negocio);
  else if (action === 'perdonar-mora') abrirPerdonarMora(el.dataset.cuota,el.dataset.negocio);
  else if (action === 'compra-tab') cambiarPestanaCompra(el);
  else if (action === 'compra-filtro') filtrarCuotasCompra(el);
  else if (action === 'editar-cliente') abrirEditarCliente(id);
  else if (action === 'eliminar-cliente') abrirEliminarCliente(id);
  else if (action === 'eliminar-venta-error') abrirEliminarVentaError(el.dataset.venta,el.dataset.negocio);
  else if (action === 'gestion-cliente') abrirGestionCliente(id,el.dataset.negocio,el.dataset.tipo);
  else if (action === 'whatsapp-preparacion') abrirPreparacionWhatsApp(id,el.dataset.negocio);
  else if (action === 'contactos-cobranza') abrirContactosCobranza(id,el.dataset.negocio);
  else if (action === 'mensaje-especial') abrirMensajeEspecial(id,el.dataset.negocio);
  else if (action === 'incidencia-equipo') abrirIncidenciaEquipo(id,credito,el.dataset.negocio);
  else if (action === 'corregir-fecha-incidencia') abrirCorreccionFechaIncidencia(id,credito,el.dataset.negocio,el.dataset.incidencia);
  else if (action === 'anular-comprobante') abrirAnularComprobante(id);
  else if (action === 'cal-mes') {
    const [y, m] = state.calMes.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + Number(delta), 1));
    state.calMes = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    render();
  }
  else if (action === 'ver-dia-calendario') abrirDiaCalendario(fecha);
  else if (action === 'elegir-cliente-venta') {
    document.getElementById('vClienteId').value = id;
    document.getElementById('vClienteBuscar').value = nombre;
    setHTML(document.getElementById('vClienteResultados'), '');
  }
  else if (action === 'crear-cliente-inline') abrirCrearCliente();
  else if (action === 'suscripcion-pagar') { el.disabled=true; try { const inp=document.getElementById('suscEmailPago'); const r=await api('/suscripcion/pagar',{method:'POST',body:JSON.stringify(inp?{email_pago:inp.value.trim()}:{})}); if(r?.init_point) location.href=r.init_point; } catch(err){ toast(err.message,true); el.disabled=false; } }
  else if (action === 'suscripcion-pagar-mes') { el.disabled=true; try { const r=await api('/suscripcion/pagar-mes',{method:'POST',body:'{}'}); if(r?.init_point) location.href=r.init_point; } catch(err){ toast(err.message,true); el.disabled=false; } }
  else if (action === 'suscripcion-actualizar') { location.hash = '#/inicio'; await arrancarApp(); }
  else if (action === 'plataforma-exportar') { try { const r=await api('/plataforma-admin/cuentas/exportar'); const blob=new Blob([r.csv],{type:'text/csv;charset=utf-8'}); const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=r.filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000); } catch(err){ toast(err.message,true); } }
  else if (action === 'plataforma-precio-guardar') { try { const usd=Number(document.getElementById('platUsd').value), cotizacion=Number(document.getElementById('platCot').value); const r=await api('/plataforma-admin/precio',{method:'PUT',body:JSON.stringify({usd,cotizacion})}); toast(`Precio guardado: ${formatARS(r.ajuste.centavos)} por mes`); render(); } catch(err){ toast(err.message,true); } }
  else if (action === 'plataforma-precio-aplicar') { el.disabled=true; try { const r=await api('/plataforma-admin/precio/aplicar',{method:'POST'}); toast(`Listo: ${r.actualizadas} actualizada(s)${r.errores.length?`, ${r.errores.length} con error`:''}`, r.errores.length>0); } catch(err){ toast(err.message,true); } el.disabled=false; }
  else if (action === 'plataforma-funcion') { try { await api(`/plataforma-admin/funciones/${encodeURIComponent(el.dataset.clave)}`,{method:'PUT',body:JSON.stringify({habilitada:el.dataset.on!=='1'})}); toast('Listo'); render(); } catch(err){ toast(err.message,true); } }
  else if (action === 'logout') { clearToken();state.usuario=null;state.negocios=[];state.negocioActual=null;closeSheet();showAuthScreen(); }
});

document.getElementById('btnNegocioSwitch').addEventListener('click', abrirSelectorNegocio);
document.getElementById('fabButton').addEventListener('click', abrirMenuRapido);

function abrirMenuRapido() {
  openSheet(`
    <div class="sheet-handle"></div>
    <div class="sheet-title">Crear</div>
    <div class="quick-sheet-grid">
      <div class="quick-sheet-item" data-action="crear-cliente-inline">${iconClientes()}Cliente nuevo</div>
      <div class="quick-sheet-item" data-action="nueva-venta">${iconVenta()}Nueva venta</div>
      <div class="quick-sheet-item" data-action="ir-cobrar">${iconCobrar()}Ver cobranzas</div>
      <div class="quick-sheet-item" data-action="crear-producto">${iconProductos()}Producto nuevo</div>
    </div>
  `);
}

async function abrirEditarCliente(clienteId) {
  if (!puede('clientes.editar') || !puede('clientes.ver')) return toast('No tenés permiso para editar este cliente',true);
  const negocioId=state.negocioActual, token=getToken();
  const filtro=negocioId ? `?negocio_id=${encodeURIComponent(negocioId)}` : '';
  openSheet('<div class="sheet-title">Editar datos del cliente</div><p>Cargando…</p>');
  const sheet=document.getElementById('activeSheet');
  const vigente=()=>sheet.isConnected && document.getElementById('activeSheet')===sheet && document.getElementById('sheetBackdrop').classList.contains('open') && state.negocioActual===negocioId && getToken()===token && puede('clientes.editar') && puede('clientes.ver');
  try {
    const ficha=await api(`/clientes/${encodeURIComponent(clienteId)}/datos${filtro}`);
    if (!vigente()) return;
    const campos=[['nombre','Nombre'],['apellido','Apellido'],['telefono','Teléfono'],['whatsapp','WhatsApp'],['dni','DNI'],['instagram','Instagram'],['direccion','Dirección'],['ciudad','Ciudad'],['provincia','Provincia'],['fecha_nacimiento','Fecha de nacimiento'],['trabajo','Trabajo'],['frecuencia_pago','Frecuencia de pago'],['foto_url','URL de foto'],['notas','Observaciones']];
    setHTML(sheet, `<div class="sheet-title">Editar datos del cliente</div><p>Se conservará quién hizo la corrección y los datos anteriores. No modifica ventas, cuotas ni pagos.</p>
      ${campos.map(([k,label])=>`<div class="field"><label for="ec_${k}">${esc(label)}</label>${k==='notas'?`<textarea id="ec_${k}" maxlength="10000">${esc(ficha.datos[k])}</textarea>`:`<input id="ec_${k}" type="${k==='fecha_nacimiento'?'date':'text'}" maxlength="1000" value="${esc(ficha.datos[k])}">`}</div>`).join('')}
      <div class="field"><label for="ec_motivo">Motivo de la corrección</label><textarea id="ec_motivo" maxlength="2000"></textarea></div>
      <div class="sheet-actions"><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button><button id="ec_guardar" class="btn btn-primary">Guardar corrección</button></div>`);
    let enviado=null;
    sheet.querySelector('#ec_guardar').addEventListener('click',async event=>{
      const button=event.currentTarget;
      if (button.disabled || !vigente()) return;
      const datos=Object.fromEntries(campos.map(([k])=>[k,sheet.querySelector('#ec_'+k).value.trim()]));
      const motivo=sheet.querySelector('#ec_motivo').value.trim();
      if (!datos.nombre || !motivo) return toast('Completá nombre y motivo de la corrección',true);
      enviado ||= {datos,motivo,version:ficha.version};
      button.disabled=true; sheet.querySelectorAll('input,textarea').forEach(el=>el.disabled=true);
      try {
        await api(`/clientes/${encodeURIComponent(clienteId)}/datos${filtro}`,{method:'PATCH',body:JSON.stringify(enviado)});
        if (vigente()) {closeSheet();toast('Datos corregidos; historial conservado');render();}
      } catch(error) {if(vigente()){
        button.disabled=false;
        // Un rechazo de validación permite corregir campos; una respuesta incierta
        // conserva el mismo payload para que el reintento no duplique cambios.
        if(error.status===400){enviado=null;sheet.querySelectorAll('input,textarea').forEach(el=>el.disabled=false);}
        toast(error.message,true);
      }}
    });
  } catch(error) {if(vigente())setHTML(sheet,`<p>${esc(error.message)}</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cerrar</button>`);}
}

async function abrirEliminarCliente(clienteId) {
  if(state.usuario?.rol!=='administrador')return toast('Requiere administrador',true);
  const token=getToken(),negocioId=state.negocioActual,solicitudId=crypto.randomUUID();
  const filtro=negocioId?`?negocio_id=${encodeURIComponent(negocioId)}`:'';
  openSheet('<div class="sheet-title">Revisar eliminación del cliente</div><p>Cargando relaciones…</p>');
  const sheet=document.getElementById('activeSheet');
  const vigente=()=>sheet.isConnected&&document.getElementById('activeSheet')===sheet&&document.getElementById('sheetBackdrop').classList.contains('open')&&getToken()===token&&state.negocioActual===negocioId&&state.usuario?.rol==='administrador';
  try {
    const r=await api(`/clientes/${encodeURIComponent(clienteId)}/eliminacion${filtro}`);
    if(!vigente())return;
    const etiquetas={operaciones:'Operaciones',financiaciones:'Financiaciones',cuotas:'Cuotas',pagos:'Pagos (incluidos anulados)',comprobantes:'Comprobantes',contratos:'Contratos',recordatorios:'Recordatorios',gestiones:'Antecedentes de cobranza',configuraciones_cobranza:'Configuraciones de cobranza',saldos_favor:'Saldos a favor',correcciones:'Correcciones de datos (se conservan)'};
    setHTML(sheet,`<div class="sheet-title">Eliminar ${esc(r.nombre)}</div>
      <p>La ficha está vinculada a ${esc(r.negocios)} negocio(s). Esta acción afecta la ficha completa.</p>
      <ul>${Object.entries(etiquetas).map(([k,v])=>`<li>${esc(v)}: ${esc(r.actividad[k]||0)}</li>`).join('')}<li>Seguimiento comercial: ${r.seguimiento?'Sí':'No'}</li></ul>
      ${r.permitido?`<p>Solo se permite eliminar fichas sin actividad. Sus datos y vínculos quedarán guardados en la auditoría junto con tu usuario y el motivo.</p>
        <div class="field"><label for="el_motivo">Motivo de la eliminación</label><textarea id="el_motivo" maxlength="2000"></textarea></div>
        <div class="field"><label for="el_confirmacion">Escribí ELIMINAR para confirmar</label><input id="el_confirmacion" autocomplete="off"></div>`:'<p><strong>No se puede eliminar: tiene operaciones o historial asociado.</strong> La ficha, sus pagos, comprobantes y antecedentes se conservan. Podés corregir sus datos básicos. Para corregir una compra, usá <strong>Editar fechas y cuotas</strong> en la financiación del negocio correspondiente.</p>'}
      <div class="sheet-actions"><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>${r.permitido?'<button id="el_guardar" class="btn btn-primary" disabled>Eliminar ficha sin actividad</button>':''}</div>`);
    if(!r.permitido)return;
    const button=sheet.querySelector('#el_guardar'),motivo=sheet.querySelector('#el_motivo'),confirmacion=sheet.querySelector('#el_confirmacion');
    let enviado=null;
    const habilitar=()=>{if(!enviado)button.disabled=!motivo.value.trim()||confirmacion.value!=='ELIMINAR';};
    motivo.addEventListener('input',habilitar);confirmacion.addEventListener('input',habilitar);
    button.addEventListener('click',async()=>{
      if(button.disabled||!vigente())return;
      if(!enviado&&(!motivo.value.trim()||confirmacion.value!=='ELIMINAR'))return;
      enviado||={version:r.version,motivo:motivo.value.trim(),confirmacion:confirmacion.value,solicitud_id:solicitudId};
      button.disabled=true;motivo.disabled=true;confirmacion.disabled=true;
      try {
        await api(`/clientes/${encodeURIComponent(clienteId)}`,{method:'DELETE',body:JSON.stringify(enviado)});
        if(vigente()){closeSheet();toast('Ficha sin actividad eliminada; auditoría conservada');location.hash='#/clientes';}
      }catch(error){if(vigente()){
        if(error.status===400){enviado=null;motivo.disabled=false;confirmacion.disabled=false;habilitar();}
        else button.disabled=[403,404,409].includes(error.status);
        toast(error.message+(error.status===409?' Volvé a abrir la confirmación.':''),true);
      }}
    });
  }catch(error){if(vigente())setHTML(sheet,`<p>${esc(error.message)}</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cerrar</button>`);}
}

function abrirCrearCliente() {
  if(!state.negocioActual) return toast('Seleccioná el negocio donde vas a crear el cliente',true);
  if(!puede('clientes.editar')) return toast('No tenés permiso para crear clientes en este negocio',true);
  const negocioId = state.negocioActual;
  const sesion = getToken();
  openSheet(`
    <div class="sheet-handle"></div>
    <div class="sheet-title">Cliente nuevo</div>
    <div class="sheet-sub">Se vinculará a ${esc(negocioNombre(negocioId))}.</div>
    <div class="field-row">
      <div class="field"><label>Nombre *</label><input id="ncNombre" /></div>
      <div class="field"><label>Apellido *</label><input id="ncApellido" /></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Teléfono / WhatsApp</label><input id="ncTelefono" /></div>
      <div class="field"><label>DNI</label><input id="ncDni" /></div>
    </div>
    <div class="field"><label>Instagram</label><input id="ncInstagram" placeholder="@usuario" /></div>
    <div class="sheet-actions">
      <button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>
      <button class="btn btn-primary" id="btnGuardarCliente">Guardar</button>
    </div>
  `);
  const sheet = document.getElementById('activeSheet');
  const button = sheet.querySelector('#btnGuardarCliente');
  const vigente = () => sheet.isConnected && document.getElementById('activeSheet') === sheet
    && document.getElementById('sheetBackdrop').classList.contains('open')
    && state.negocioActual === negocioId && getToken() === sesion;
  button.addEventListener('click', async () => {
      if (button.disabled) return;
      if (!vigente()) return toast('El contexto cambió. Abrí nuevamente Cliente nuevo.', true);
      if (!puede('clientes.editar', negocioId)) return toast('No tenés permiso para crear clientes en este negocio', true);
      const nombre = sheet.querySelector('#ncNombre').value.trim();
      const apellido = sheet.querySelector('#ncApellido').value.trim();
      if (!nombre || !apellido) return toast('Nombre y apellido son obligatorios', true);
      button.disabled = true;
      try {
        const c = await api('/clientes', {
          method: 'POST',
          body: JSON.stringify({
            nombre, apellido, negocio_id: negocioId,
            telefono: sheet.querySelector('#ncTelefono').value,
            dni: sheet.querySelector('#ncDni').value,
            instagram: sheet.querySelector('#ncInstagram').value,
          }),
        });
        if (!vigente()) return;
        closeSheet(); toast('Cliente creado ✓');
        location.hash = `#/clientes/${c.id}`;
      } catch (err) {
        if (vigente()) { button.disabled = false; toast(err.message, true); }
      }
  });
}

function abrirCrearProducto() {
  const ctx=productoContexto();
  setTimeout(async()=>{try{const {productoEditor}=await import('./productosEditor.js');if(ctx.valid())await productoEditor(ctx);}catch(err){toast(err.message,true);}},210);
}

// ---------------- Auth ----------------
let authMode = 'login';
function wireAuthScreen() {
  document.getElementById('authTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('button'); if (!btn) return;
    authMode = btn.dataset.mode;
    document.querySelectorAll('#authTabs button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('authNombreField').style.display = ['registro','alta'].includes(authMode) ? 'block' : 'none';
    document.getElementById('authAltaFields').style.display = authMode === 'alta' ? 'block' : 'none';
    document.getElementById('authSubmit').textContent = authMode === 'alta' ? 'Crear cuenta y pagar con tarjeta o Mercado Pago' : authMode === 'registro' ? 'Crear cuenta' : 'Entrar';
    document.getElementById('authError').style.display = 'none';
  });
  document.getElementById('authSubmit').addEventListener('click', async () => {
    const email = document.getElementById('authEmail').value.trim();
    const password = document.getElementById('authPassword').value;
    const nombre = document.getElementById('authNombre').value.trim();
    const errBox = document.getElementById('authError');
    errBox.style.display = 'none';
    if (!email || !password) { errBox.textContent = 'Completá email y contraseña.'; errBox.style.display = 'block'; return; }
    try {
      if (authMode === 'alta') {
        const negocio = document.getElementById('authNegocio').value.trim(), telefono = document.getElementById('authTelefono').value.trim();
        if (!nombre || !negocio || !telefono) { errBox.textContent = 'Completá tu nombre, el negocio y el teléfono.'; errBox.style.display = 'block'; return; }
        const data = await api('/plataforma/registro', { method: 'POST', body: JSON.stringify({ nombre, negocio, telefono, email, password }) });
        setToken(data.token);
        location.hash = '#/suscripcion';
        await arrancarApp(); return;
      }
      const body = authMode === 'registro' ? { email, password, nombre } : { email, password };
      const data = await api(`/auth/${authMode === 'registro' ? 'registro' : 'login'}`, { method: 'POST', body: JSON.stringify(body) });
      setToken(data.token);
      await arrancarApp();
    } catch (err) { errBox.textContent = err.message; errBox.style.display = 'block'; }
  });
}

// Al volver de pagar un mes en Mercado Pago se confirma el pago enseguida.
async function confirmarVueltaMercadoPago() {
  const q = new URLSearchParams(location.search);
  if (q.get('mp') !== 'mes') return;
  const paymentId = q.get('payment_id') || q.get('collection_id');
  const estado = q.get('status') || q.get('collection_status');
  history.replaceState(null, '', location.pathname + '#/suscripcion');
  if (!paymentId || paymentId === 'null') { if (estado && estado !== 'approved') toast('El pago no se completó. Podés intentarlo de nuevo.', true); return; }
  try {
    const r = await api('/suscripcion/confirmar-mes', { method: 'POST', body: JSON.stringify({ payment_id: paymentId }) });
    if (r.pagado_hasta && r.estado === 'activa') { toast(`¡Listo! Pagaste hasta el ${fmtFecha(String(r.pagado_hasta).slice(0, 10))}.`); location.hash = '#/inicio'; }
    else if (r.pago === 'pending' || r.pago === 'in_process') toast('Tu pago está pendiente. Cuando Mercado Pago lo apruebe se activa solo.');
    else if (r.pago) toast('Mercado Pago no aprobó el pago. Probá con otro medio.', true);
  } catch (err) { toast(err.message, true); }
}
let avisoMesMostrado = false;
function avisoVencimientoMes(cuenta) {
  if (avisoMesMostrado || !cuenta?.pagado_hasta || cuenta.debito_automatico || cuenta.estado === 'exenta') return;
  const dias = diasHasta(cuenta.pagado_hasta);
  if (dias > 5) return;
  avisoMesMostrado = true;
  toast(dias > 0 ? `Tu mes de Cobranzas vence en ${dias} día(s). Pagalo desde Más → Suscripción.` : 'Tu mes de Cobranzas venció hoy. Pagalo desde Más → Suscripción para no perder el acceso.', dias <= 1);
}
async function arrancarApp() {
  await confirmarVueltaMercadoPago();
  const token = getToken();
  try {
    const usuario = await api('/auth/yo');
    if (token !== getToken()) return;
    if (usuario.plataforma && !usuario.plataforma.cuenta?.habilitada) {
      state.usuario = usuario; state.negocios = []; hideAuthScreen();
      if (location.hash !== '#/suscripcion') location.hash = '#/suscripcion'; else render();
      return;
    }
    const negocios = await api('/negocios');
    if (token !== getToken()) return;
    state.usuario = usuario; state.negocios = negocios;
    avisoVencimientoMes(usuario.plataforma?.cuenta);
  } catch { return; }
  if(state.negocioActual && !state.negocios.some(n=>n.id===state.negocioActual))state.negocioActual=null;
  document.querySelectorAll('.nav-item').forEach(a=>{ const p={inicio:'dashboard_financiero.ver',clientes:'clientes.ver',cobrar:'cobranzas.ver',calendario:'cobranzas.ver'}[a.dataset.route];a.hidden=!!p&&!puede(p,null); });
  if(!location.hash || location.hash==='#/inicio') { if(!puede('dashboard_financiero.ver',null)) location.hash=puede('clientes.ver',null)?'#/clientes':puede('cobranzas.ver',null)?'#/cobrar':'#/mas'; }
  hideAuthScreen();
  render();
}

(async function init() {
  cargarConfigPlataforma();
  wireAuthScreen();
  // Desde la página de venta: "Empezar" abre el alta e "Ingresar" el inicio de sesión.
  const desdeVenta = ['#/crear-cuenta', '#/ingresar'].includes(location.hash) ? location.hash : null;
  if (desdeVenta && getToken()) history.replaceState({}, '', location.pathname + '#/inicio');
  if (desdeVenta && !getToken()) {
    history.replaceState({}, '', location.pathname);
    showAuthScreen();
    if (desdeVenta === '#/crear-cuenta' && esSaaS()) document.querySelector('#authTabs [data-mode="alta"]')?.click();
    return;
  }
  if (new URLSearchParams(location.search).get('token')) { await renderAceptarInvitacion(); return; }
  if (!getToken()) { showAuthScreen(); return; }
  await arrancarApp();
})();

async function abrirCorreccionFechaPago(pagoId,negocioId) {
  if(state.usuario?.rol!=='administrador')return toast('Requiere administrador',true);
  const token=getToken(),scope=state.negocioActual,solicitud=crypto.randomUUID();
  openSheet('<div class="sheet-title">Corregir fecha del pago</div><p>Cargando…</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>');
  const sheet=document.getElementById('activeSheet');
  const vigente=()=>sheet.isConnected&&document.getElementById('activeSheet')===sheet&&document.getElementById('sheetBackdrop').classList.contains('open')&&getToken()===token&&state.negocioActual===scope&&state.usuario?.rol==='administrador';
  const ruta=`/pagos/${encodeURIComponent(pagoId)}/correccion-fecha?negocio_id=${encodeURIComponent(negocioId)}`;
  const conflicto=error=>setHTML(sheet,`<div class="sheet-title">Revisá nuevamente el pago</div><p>${esc(error.message)}</p><p>La cuenta cambió. Cerrá y abrí la corrección para revisar los datos actuales antes de guardar.</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cerrar</button>`);
  try {
    const v=await api(ruta);
    if(!vigente())return;
    if(!v.pago||v.pago.anulado)return setHTML(sheet,'<p>Este pago no está disponible para corregir su fecha.</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cerrar</button>');
    const p=v.pago,momento=fechaHoraPagoAR(p.fecha_hora),esEntrega=p.tipo==='entrega_inicial';
    const puedeRecalcular=!esEntrega&&v.recalculo_disponible===true;
    const avisos=items=>(items||[]).map(a=>`<p class="field-hint">${esc(a)}</p>`).join('');
    setHTML(sheet,`<div class="sheet-title">Corregir fecha del pago</div>
      <p><strong>${esc(esEntrega?'Entrega inicial':'Pago de cuota')} · ${esc(formatARS(p.monto_centavos))}</strong><br>${esc(negocioNombre(negocioId))} · ${esc(medioPago(p.medio_pago))}<br>Fecha registrada: ${esc(fmtFecha(momento.fecha))} ${esc(momento.hora.slice(0,5))}</p>
      <p>Indicá cuándo el cliente entregó el dinero. La corrección queda en el historial con su motivo y responsable. No registra un nuevo cobro.</p>
      <div class="field-row"><div class="field"><label for="pagoCorFecha">Fecha real del pago</label><input id="pagoCorFecha" type="date" min="${esc(v.credito?.fecha_inicio||'')}" max="${esc(todayISO())}" value="${esc(momento.fecha)}" required></div>
        <div class="field"><label for="pagoCorHora">Hora del pago (Argentina)</label><input id="pagoCorHora" type="time" step="1" value="${esc(momento.hora)}" required></div></div>
      ${puedeRecalcular?'<label style="display:flex;gap:10px;align-items:start;margin:12px 0"><input id="pagoCorRecalcular" type="checkbox" checked> Recalcular capital y mora con las fechas reales de los pagos de esta financiación.</label>':`<p class="field-hint">${esc(esEntrega?'La entrega inicial no se distribuye entre las cuotas. Se corrige únicamente la fecha del dinero recibido.':v.motivo_no_recalculo||'Se conserva la aplicación actual del dinero a capital y mora.')}</p>`}
      ${puedeRecalcular?'<p class="field-hint">Antes de confirmar vas a ver cómo quedan los saldos. Si desmarcás esta opción, se conserva la aplicación actual del dinero.</p>':''}
      ${avisos(v.advertencias)}
      <div class="field"><label for="pagoCorMotivo">Motivo de la corrección</label><textarea id="pagoCorMotivo" maxlength="2000" required></textarea></div>
      <p id="pagoCorEstado" role="status"></p><div id="pagoCorPreview" aria-live="polite"></div>
      <div class="sheet-actions"><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button><button id="pagoCorRevisar" class="btn btn-secondary">Revisar corrección</button></div>
      <button id="pagoCorConfirmar" class="btn btn-primary btn-block" style="margin-top:12px" hidden disabled>Confirmar corrección</button>`);
    const el=id=>sheet.querySelector('#'+id),inputs=()=>sheet.querySelectorAll('input,textarea');
    let busy=false,preview=null,datosRevisados=null,enviado=null;
    const bloquear=valor=>{inputs().forEach(input=>input.disabled=valor);el('pagoCorRevisar').disabled=valor;};
    const invalidar=()=>{
      if(enviado)return;
      preview=null;datosRevisados=null;setHTML(el('pagoCorPreview'),'');
      el('pagoCorConfirmar').hidden=true;el('pagoCorConfirmar').disabled=true;
      el('pagoCorEstado').textContent='Revisá la corrección antes de confirmar.';
    };
    inputs().forEach(input=>{input.addEventListener('input',invalidar);input.addEventListener('change',invalidar);});
    const leer=()=>{
      const fecha=el('pagoCorFecha').value,hora=el('pagoCorHora').value,motivo=el('pagoCorMotivo').value.trim();
      if(!fecha||!/^\d{2}:\d{2}(?::\d{2})?$/.test(hora))throw new Error('Completá la fecha y hora reales del pago.');
      if(fecha>todayISO())throw new Error('La fecha del pago no puede estar en el futuro.');
      if(!motivo)throw new Error('Indicá el motivo de la corrección.');
      return {fecha_hora:`${fecha}T${hora.length===5?hora+':00':hora}-03:00`,recalcular:el('pagoCorRecalcular')?.checked===true,motivo};
    };
    const mostrarPreview=data=>{
      const filas=[['Capital pendiente','capital_pendiente_centavos'],['Mora pendiente','mora_pendiente_centavos'],['Saldo a favor','saldo_favor_centavos']];
      const cuotas=(data.cuotas||[]).filter(q=>q.capital_antes_centavos!==q.capital_despues_centavos||q.mora_antes_centavos!==q.mora_despues_centavos);
      setHTML(el('pagoCorPreview'),`<div class="card" style="padding:12px;margin:14px 0"><h3 style="font-size:16px;margin:0 0 12px">Revisá cómo queda esta financiación</h3>
        <table style="width:100%;font-size:13px;table-layout:fixed"><thead><tr><th scope="col" style="text-align:left">Saldo</th><th scope="col">Antes</th><th scope="col">Después</th></tr></thead><tbody>${filas.map(([nombre,key])=>`<tr><th scope="row" style="text-align:left;font-weight:400;padding:8px 2px">${esc(nombre)}</th><td style="text-align:center;padding:8px 2px">${esc(formatARS(data.antes?.[key]))}</td><td style="text-align:center;padding:8px 2px"><strong>${esc(formatARS(data.despues?.[key]))}</strong></td></tr>`).join('')}</tbody></table>
        <p class="field-hint">${data.recalcular?'Se recalcula la distribución del dinero según las fechas reales.':'Se conserva la aplicación actual del dinero a capital y mora.'} Pagos revisados: ${esc(data.pagos_afectados??0)}.</p>
        ${cuotas.length?`<div><strong>Cuotas afectadas</strong>${cuotas.map(q=>`<p class="field-hint">Cuota ${esc(q.numero)}<br>Capital pendiente: ${esc(formatARS(q.capital_antes_centavos))} → ${esc(formatARS(q.capital_despues_centavos))}<br>Mora pendiente: ${esc(formatARS(q.mora_antes_centavos))} → ${esc(formatARS(q.mora_despues_centavos))}</p>`).join('')}</div>`:'<p class="field-hint">Los saldos de las cuotas se conservan.</p>'}
        ${avisos(data.advertencias)}</div>`);
    };
    el('pagoCorRevisar').addEventListener('click',async()=>{
      if(busy||enviado||!vigente())return;
      let datos;try{datos=leer();}catch(error){el('pagoCorEstado').textContent=error.message;return;}
      invalidar();busy=true;bloquear(true);el('pagoCorEstado').textContent='Calculando la corrección…';
      try {
        const data=await api(`/pagos/${encodeURIComponent(pagoId)}/correccion-fecha/previsualizar?negocio_id=${encodeURIComponent(negocioId)}`,{method:'POST',body:JSON.stringify({version:v.version,fecha_hora:datos.fecha_hora,recalcular:datos.recalcular})});
        if(!vigente())return;
        // Una respuesta tardía no confirma datos modificados durante el cálculo.
        if(JSON.stringify(leer())!==JSON.stringify(datos)){invalidar();return;}
        preview=data;datosRevisados=datos;mostrarPreview(data);
        el('pagoCorEstado').textContent='Revisión lista. Confirmá para guardar la corrección.';
        el('pagoCorConfirmar').hidden=false;el('pagoCorConfirmar').disabled=false;
      }catch(error){if(vigente()){if(error.status===409)conflicto(error);else el('pagoCorEstado').textContent=error.message;}}
      finally{busy=false;if(vigente()&&el('pagoCorRevisar'))bloquear(false);}
    });
    el('pagoCorConfirmar').addEventListener('click',async()=>{
      if(busy||!vigente()||!preview||!datosRevisados)return;
      if(!enviado){
        let actuales;try{actuales=leer();}catch(error){invalidar();el('pagoCorEstado').textContent=error.message;return;}
        if(JSON.stringify(actuales)!==JSON.stringify(datosRevisados))return invalidar();
        enviado={version:preview.version||v.version,version_preview:preview.version_preview,fecha_hora:datosRevisados.fecha_hora,recalcular:datosRevisados.recalcular,motivo:datosRevisados.motivo,solicitud_id:solicitud,confirmar:true,negocio_id:negocioId};
      }
      busy=true;bloquear(true);el('pagoCorConfirmar').disabled=true;el('pagoCorEstado').textContent='Guardando corrección…';
      try {
        await api(ruta,{method:'PATCH',body:JSON.stringify(enviado)});
        if(vigente()){closeSheet();toast('Fecha del pago corregida; revisá los saldos actualizados');render();}
      }catch(error){if(vigente()){
        if(error.status===409)conflicto(error);
        else if(error.status&&error.status<500){
          enviado=null;bloquear(false);invalidar();el('pagoCorEstado').textContent=error.message+' Revisá los datos y volvé a previsualizar.';
        }else{
          el('pagoCorEstado').textContent=error.message+' No pudimos confirmar la respuesta. Reintentá con los mismos datos sin duplicar la corrección.';
          el('pagoCorConfirmar').textContent='Reintentar corrección';el('pagoCorConfirmar').disabled=false;
        }
      }}finally{busy=false;}
    });
  }catch(error){if(vigente())setHTML(sheet,`<p>${esc(error.message)}</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>`);}
}

async function abrirPerdonarMora(cuotaId, negocioId) {
  if(state.usuario?.rol!=='administrador') return toast('Requiere administrador',true);
  const token=getToken(),scope=state.negocioActual,solicitud=crypto.randomUUID();
  openSheet('<div class="sheet-title">Perdonar mora</div><p>Cargando…</p>');
  const sheet=document.getElementById('activeSheet');
  const vigente=()=>sheet.isConnected&&document.getElementById('activeSheet')===sheet&&getToken()===token&&state.negocioActual===scope&&document.getElementById('sheetBackdrop').classList.contains('open')&&state.usuario?.rol==='administrador';
  try {
    const data=await api(`/pagos/cuotas/${encodeURIComponent(cuotaId)}/mora?negocio_id=${encodeURIComponent(negocioId)}`);
    if(!vigente())return;
    setHTML(sheet,`<div class="sheet-title">Perdonar mora</div><p>Mora pendiente: <strong>${esc(formatARS(data.mora.pendiente))}</strong></p><p>Se perdona únicamente este importe. El atraso y la mora generada quedan en el historial. Nuevos atrasos pueden generar más mora.</p><div class="field"><label>Motivo</label><textarea id="motivoMora" maxlength="2000"></textarea></div><button id="confirmarMora" class="btn btn-primary">Confirmar perdón</button>`);
    let busy=false,payload=null;
    sheet.querySelector('#confirmarMora').addEventListener('click',async()=>{
      if(busy||!vigente())return;
      const motivo=sheet.querySelector('#motivoMora').value.trim();if(!motivo)return toast('Indicá el motivo',true);
      payload ||= {version:data.version,motivo,solicitud_id:solicitud,negocio_id:negocioId};
      busy=true;sheet.querySelector('#confirmarMora').disabled=true;sheet.querySelector('#motivoMora').disabled=true;
      try { await api(`/pagos/cuotas/${encodeURIComponent(cuotaId)}/perdonar-mora`,{method:'POST',body:JSON.stringify(payload)});if(vigente()){closeSheet();toast('Mora perdonada; historial conservado');render();} }
      catch(e){if(vigente()){toast(e.message,true);if(e.status===409)setHTML(sheet,'<p>La cuota cambió. Cerrá y abrí nuevamente para revisar el importe.</p>');else{sheet.querySelector('#confirmarMora').disabled=false;if(e.status===400){payload=null;sheet.querySelector('#motivoMora').disabled=false;}}}}
      finally{busy=false;}
    });
  }catch(e){if(vigente())setHTML(sheet,`<p>${esc(e.message)}</p>`);}
}

async function abrirCorreccionFinanciacion(creditoId,negocioId,cuotaId=null) {
  if(!puedeEditarCuotas(negocioId))return toast('No tenés permiso para editar las cuotas de este negocio',true);
  const token=getToken(),scope=state.negocioActual,rol=state.usuario?.rol,solicitud=crypto.randomUUID();
  const administrador=rol==='administrador',titulo=administrador?'Editar fechas y cuotas':'Editar cuotas';
  openSheet(`<div class="sheet-title">${titulo}</div><p>Cargando…</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>`);
  const sheet=document.getElementById('activeSheet');
  const vigente=()=>sheet.isConnected&&document.getElementById('activeSheet')===sheet&&document.getElementById('sheetBackdrop').classList.contains('open')&&getToken()===token&&state.negocioActual===scope&&state.usuario?.rol===rol&&puedeEditarCuotas(negocioId);
  try {
    const v=await api(`/ventas/creditos/${encodeURIComponent(creditoId)}/correccion?negocio_id=${encodeURIComponent(negocioId)}`);
    if(!vigente())return;
    const cr=v.credito;
    setHTML(sheet,`<div class="sheet-title">${titulo}</div><p>${administrador?'Los cambios quedan auditados con motivo y responsable. Los pagos de cuotas se conservan. Las cuotas saldadas no se modifican.':'Podés corregir vencimientos e importes de las cuotas pendientes de este negocio. Indicá el motivo para conservar el historial de la corrección. Las cuotas saldadas se muestran sin cambios.'}</p>
      ${administrador?`<div class="field"><label>Importe de la operación ($)</label><input id="corTotal" type="number" min="0" step="0.01" value="${esc(cr.monto_total_centavos/100)}"></div>
      <div class="field"><label>Entrega inicial ($)</label><input id="corEntrega" type="number" min="0" step="0.01" value="${esc(cr.entrega_inicial_centavos/100)}"></div>
      <p>Si corregís el importe de la entrega inicial, el comprobante anterior quedará anulado y se emitirá el corregido. Es una corrección de carga, no un nuevo cobro ni una devolución.</p>
      <div class="field"><label>Fecha de compra</label><input id="corFecha" type="date" value="${esc(cr.fecha_inicio)}"></div>
      <div class="field"><label for="corFechaEntrega">Fecha de entrega / retiro del producto por el cliente</label><input id="corFechaEntrega" type="date" value="${esc(cr.fecha_entrega_producto||'')}"><p class="field-hint">Opcional: fecha en que el cliente recibió o retiró el celular, la ropa u otro producto. Es distinta del anticipo o entrega inicial de dinero. Dejá vacío si no se registró.</p></div>
      <div class="field"><label>Descripción correcta del producto/equipo</label><input id="corProducto" maxlength="4000" value="${esc(cr.producto_descripcion||'')}"></div>
      <div class="field"><label>Condiciones de financiación</label><textarea id="corCondiciones" maxlength="4000">${esc(cr.condiciones||'')}</textarea></div>
      <p>Cuotas: podés agregar, corregir importes y vencimientos de las pendientes, o quitar cuotas sin pagos, mora ni historial de contactos. Revisá el plan completo antes de guardar.</p>`:''}
      <div id="corCuotas"></div>${administrador?'<button id="corAgregar" class="btn btn-secondary">Agregar cuota</button>':''}
      <p class="field-hint">Corregir un vencimiento conserva la mora ya generada. ${administrador?'Si también hubo un error en la mora, revisá Perdonar mora en la cuota.':'Si también hubo un error en la mora, pedile a un administrador que la revise.'}</p>
      <div class="field"><label>Motivo de la corrección</label><textarea id="corMotivo" maxlength="2000"></textarea></div>
      ${v.pagos.length?'<label><input type="checkbox" id="corConfirmar"> Revisé los pagos existentes y confirmo esta corrección de carga.</label>':''}
      <div class="sheet-actions"><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button><button id="corGuardar" class="btn btn-primary">Guardar corrección</button></div>`);
    const lista=sheet.querySelector('#corCuotas');
    function enumerar() {
      [...lista.children].forEach((row,i)=>{row.querySelector('.corNumero').textContent=`Cuota ${i+1}`;});
    }
    function add(q={}) {
      const row=document.createElement('div');row.className='field';row.dataset.id=q.id||'';
      const saldada=Boolean(q.id&&(q.fecha_saldada||q.saldo_pendiente_centavos===0));
      const bloqueada=saldada||(!administrador&&Boolean(q.estado_manual));
      const aplicada=(v.aplicaciones||[]).some(a=>a.cuota_id===q.id);
      const mora=['moraGenerada','moraCobrada','moraPerdonada','mora_generada_centavos','mora_pagada_centavos','mora_perdonada_centavos'].some(k=>Number(q[k])>0);
      const contactos=q.tiene_recordatorios||(q.recordatorios||[]).length||(v.recordatorios||[]).some(r=>r.cuota_id===q.id);
      const noQuitar=saldada||aplicada||mora||contactos||q.puede_quitar===false;
      const saldo=Number.isFinite(q.saldo_pendiente_centavos)?q.saldo_pendiente_centavos:q.monto_centavos||0;
      const abonado=Math.max(0,(q.monto_centavos||0)-saldo);
      setHTML(row,`<strong class="corNumero"></strong> · ${saldada?'Saldada':!administrador&&q.estado_manual?esc(ESTADO_LABEL[q.estado_manual]||q.estado_manual):q.id?'Pendiente':'Nueva'}
        <p class="field-hint">Capital pagado: ${esc(formatARS(abonado))} · Capital pendiente: ${esc(formatARS(saldo))}${bloqueada?' · Se conserva sin cambios.':administrador&&noQuitar?' · No se puede quitar porque tiene pagos, mora o historial asociado.':''}</p>
        <label>Importe de la cuota ($)<input class="corMonto" type="number" min="0.01" step="0.01" value="${esc((q.monto_centavos||0)/100)}" ${bloqueada?'disabled data-correction-locked="1"':''}></label>
        <label>Fecha de vencimiento<input class="corVence" type="date" value="${esc(q.fecha_vencimiento||'')}" ${bloqueada?'disabled data-correction-locked="1"':''}></label>
        ${administrador?`<button class="btn btn-secondary corQuitar" ${noQuitar?'disabled data-correction-locked="1"':''}>Quitar cuota</button>`:''}`);
      row.querySelector('.corQuitar')?.addEventListener('click',()=>{if(vigente()&&!row.querySelector('.corQuitar').disabled){row.remove();enumerar();}});lista.appendChild(row);enumerar();
    }
    v.cuotas.forEach(add);sheet.querySelector('#corAgregar')?.addEventListener('click',()=>{if(vigente())add();});
    const filaElegida=cuotaId&&[...lista.children].find(row=>row.dataset.id===cuotaId);
    if(filaElegida){filaElegida.scrollIntoView?.({block:'center'});filaElegida.querySelector('.corVence').focus();}
    let busy=false,payload=null;
    sheet.querySelector('#corGuardar').addEventListener('click',async()=>{
      if(busy||!vigente())return;
      const read=id=>sheet.querySelector('#'+id).value;
      const cuotas=[...lista.children].map(row=>({id:row.dataset.id||undefined,monto_centavos:Math.round(Number(row.querySelector('.corMonto').value)*100),fecha_vencimiento:row.querySelector('.corVence').value}));
      const datos=administrador?{monto_total_centavos:Math.round(Number(read('corTotal'))*100),entrega_inicial_centavos:Math.round(Number(read('corEntrega'))*100),fecha_inicio:read('corFecha'),fecha_entrega_producto:read('corFechaEntrega')||null,producto_descripcion:read('corProducto'),condiciones:read('corCondiciones'),cuotas}:{cuotas};
      const motivo=read('corMotivo').trim();if(!motivo)return toast('Indicá el motivo',true);
      payload ||= {version:v.version,solicitud_id:solicitud,motivo,datos,negocio_id:negocioId,confirmar_correccion_pagos:sheet.querySelector('#corConfirmar')?.checked===true};
      busy=true;sheet.querySelectorAll('input,textarea,button').forEach(el=>{if(el.dataset.action!=='cerrar-sheet')el.disabled=true;});
      try{await api(`/ventas/creditos/${encodeURIComponent(creditoId)}/correccion`,{method:'PATCH',body:JSON.stringify(payload)});if(vigente()){closeSheet();toast('Corrección registrada con historial');render();}}
      catch(e){if(vigente()){toast(e.message,true);if(e.status===409)setHTML(sheet,`<p>${esc(e.message)}</p><p>Cerrá y abrí nuevamente para revisar la operación.</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>`);else {sheet.querySelector('#corGuardar').disabled=false;if(e.status===400){payload=null;sheet.querySelectorAll('input,textarea,button').forEach(el=>el.disabled=el.dataset.correctionLocked==='1');}}}}
      finally{busy=false;}
    });
  }catch(e){if(vigente())setHTML(sheet,`<p>${esc(e.message)}</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cancelar</button>`);}
}

// Contactos operativos: la fecha de seguimiento nunca modifica el vencimiento de la cuota.
const modosCobranza = {automatico:'Automática',revisar:'Revisión',pausada:'Pausada'};
async function abrirContactosCobranza(clienteId,negocioId) {
  const permitido=()=>puede('clientes.ver',negocioId)&&puede('clientes.editar',negocioId)&&puede('cobranzas.ver',negocioId);
  if(!permitido())return toast('No tenés permiso para gestionar contactos',true);
  const token=getToken(),negocioActual=state.negocioActual;
  openSheet('<div class="sheet-title">Contactos de cobranza</div><p>Cargando…</p>');
  const sheet=document.getElementById('activeSheet');
  const vigente=()=>sheet.isConnected&&document.getElementById('activeSheet')===sheet&&document.getElementById('sheetBackdrop').classList.contains('open')&&getToken()===token&&state.negocioActual===negocioActual&&permitido();
  try {
    const c=await api(`/clientes/${encodeURIComponent(clienteId)}?negocio_id=${encodeURIComponent(negocioId)}`);
    if(!vigente())return;
    const contactos=(c.contactosCobranza||[]).filter(r=>r.negocio_id===negocioId);
    const pendientes=contactos.filter(r=>r.estado==='pendiente');
    const cuotas=(c.creditos||[]).filter(cr=>cr.negocio_id===negocioId).flatMap(cr=>cr.cuotas||[]).filter(q=>!q.estado_manual&&(q.saldo_pendiente_centavos>0||q.moraPendiente>0)&&!pendientes.some(r=>r.cuota_id===q.id));
    const g=(c.gestionCobranza||[]).find(g=>g.negocio_id===negocioId);
    setHTML(sheet,`<div class="sheet-title">Contactos de cobranza · ${esc(negocioNombre(negocioId))}</div>
      <p>Programar un contacto no cambia la fecha de vencimiento ni perdona mora. No se envían mensajes automáticamente.</p>
      ${state.usuario?.rol==='administrador'?`<div class="field"><label for="contactoModo">Modo de cobranza</label><select id="contactoModo">${Object.entries(modosCobranza).map(([v,n])=>`<option value="${v}" ${v===(g?.modo||'revisar')?'selected':''}>${n}</option>`).join('')}</select></div><div class="field"><label for="contactoModoNota">Motivo del cambio de modo</label><textarea id="contactoModoNota" maxlength="2000"></textarea></div><button class="btn btn-secondary" id="guardarContactoModo">Guardar modo</button><p class="field-hint">Automática deja preparada la preferencia para la integración de WhatsApp. Revisión requiere intervención humana. Pausada suspende los avisos sugeridos; la deuda y los contactos permanecen visibles.</p>`:''}
      <div class="field"><label for="contactoDestino">Cuota o contacto</label><select id="contactoDestino">${pendientes.map(r=>`<option value="r:${esc(r.id)}">Revisar contacto ${esc(fmtFecha(r.fecha_contacto))} · cuota ${esc(r.numero)}</option>`).join('')}${cuotas.map(q=>`<option value="q:${esc(q.id)}">Programar cuota ${esc(q.numero)} · vence ${esc(fmtFecha(q.fecha_vencimiento))}</option>`).join('')}</select></div>
      <div class="field"><label for="contactoAccion">Acción sobre un contacto existente</label><select id="contactoAccion"><option value="reprogramar">Reprogramar</option><option value="realizado">Registrar contacto realizado</option><option value="cancelar">Cancelar contacto</option></select></div>
      <div class="field"><label for="contactoFecha">Próximo contacto</label><input id="contactoFecha" type="date" min="${todayISO()}" value="${todayISO()}" /></div>
      <div class="field"><label for="contactoNota">Resultado, compromiso acordado u observaciones</label><textarea id="contactoNota" maxlength="2000"></textarea></div>
      <button class="btn btn-primary" id="guardarContacto" ${!pendientes.length&&!cuotas.length?'disabled':''}>Guardar contacto</button>
      <p>“Realizado” registra tu declaración de contacto; abrir WhatsApp no lo marca como enviado.</p>`);
    const actualizarFormulario=()=>{
      const r=pendientes.find(r=>'r:'+r.id===sheet.querySelector('#contactoDestino').value);
      sheet.querySelector('#contactoAccion').closest('.field').hidden=!r;
      sheet.querySelector('#contactoFecha').closest('.field').hidden=!!r&&sheet.querySelector('#contactoAccion').value!=='reprogramar';
    };
    sheet.querySelector('#contactoDestino').addEventListener('change',()=>{
      const r=pendientes.find(r=>'r:'+r.id===sheet.querySelector('#contactoDestino').value);
      sheet.querySelector('#contactoFecha').value=r?.fecha_contacto||todayISO();actualizarFormulario();
    });
    sheet.querySelector('#contactoAccion').addEventListener('change',actualizarFormulario);
    if(pendientes.length)sheet.querySelector('#contactoFecha').value=pendientes[0].fecha_contacto;
    actualizarFormulario();
    let busy=false,payload=null,requestTarget=null;
    const guardar=sheet.querySelector('#guardarContacto');
    guardar.addEventListener('click',async()=>{
      if(busy||!vigente())return;
      const destino=sheet.querySelector('#contactoDestino').value;
      const r=pendientes.find(r=>'r:'+r.id===destino);
      requestTarget||={suffix:r?'/'+encodeURIComponent(r.id):'',method:r?'PATCH':'POST'};
      payload||=r?{accion:sheet.querySelector('#contactoAccion').value,fecha:sheet.querySelector('#contactoFecha').value,nota:sheet.querySelector('#contactoNota').value,version:JSON.stringify([r.fecha_contacto,r.reprogramado_fecha,r.nota])}:{cuota_id:destino.slice(2),fecha:sheet.querySelector('#contactoFecha').value,nota:sheet.querySelector('#contactoNota').value,solicitud_id:crypto.randomUUID()};
      busy=true;guardar.disabled=true;
      try {await api(`/clientes/${encodeURIComponent(clienteId)}/contactos${requestTarget.suffix}?negocio_id=${encodeURIComponent(negocioId)}`,{method:requestTarget.method,body:JSON.stringify(payload)});if(vigente()){closeSheet();toast('Contacto guardado');render();}}
      catch(e){if(vigente()){toast(e.message,true);guardar.disabled=false;}if(e.status&&e.status<500){payload=null;requestTarget=null;}}finally{busy=false;}
    });
    sheet.querySelector('#guardarContactoModo')?.addEventListener('click',async e=>{
      if(busy||!vigente())return;busy=true;e.target.disabled=true;
      try{await api(`/clientes/${encodeURIComponent(clienteId)}/cobranza-modo?negocio_id=${encodeURIComponent(negocioId)}`,{method:'POST',body:JSON.stringify({modo:sheet.querySelector('#contactoModo').value,anterior:g?.modo||'revisar',nota:sheet.querySelector('#contactoModoNota').value})});if(vigente()){closeSheet();toast('Modo guardado');render();}}
      catch(err){if(vigente()){toast(err.message,true);e.target.disabled=false;}}finally{busy=false;}
    });
  }catch(e){if(vigente())setHTML(sheet,`<p>${esc(e.message)}</p>`);}
}
function historialContactosHtml(c,negocioId) {
  const rows=(c.contactosCobranza||[]).filter(r=>r.negocio_id===negocioId);
  if(!rows.length)return '';
  return `<details><summary>Contactos y compromisos (${rows.length})</summary>${rows.map(r=>`<div class="card"><strong>Cuota ${esc(r.numero)} · ${esc({pendiente:'Pendiente',realizado:'Realizado',cancelado:'Cancelado',cancelado_pago:'Cancelado por pago'}[r.estado]||r.estado)}</strong><p>Contacto: ${esc(fmtFecha(r.fecha_contacto))} · Vencimiento: ${esc(fmtFecha(r.vencimiento_actual||r.fecha_vencimiento_real))}</p><p>${esc(r.nota)}</p>${(r.historial||[]).map(h=>`<p>${esc(fmtFecha(h.fecha_hora))} · ${esc(h.autor||'Sistema')} · ${esc({programar:'Programado',reprogramar:'Reprogramado',realizado:'Contacto realizado',cancelar:'Cancelado',cancelado_pago:'Cuota saldada'}[h.accion]||h.accion)}: ${esc(h.motivo)}${h.accion==='reprogramar'?` · ${esc(fmtFecha(parseJsonSeguro(h.datos_anteriores).fecha_contacto))} → ${esc(fmtFecha(parseJsonSeguro(h.datos_nuevos).fecha_contacto))}`:''}</p>`).join('')}</div>`).join('')}</details>`;
}

async function abrirPreparacionWhatsApp(clienteId,negocioId) {
  if(state.usuario?.rol!=='administrador')return toast('Requiere administrador',true);
  if(state.negocioActual!==negocioId)return toast('Seleccioná el negocio de esta cuenta',true);
  const token=getToken();
  openSheet('<div class="sheet-title">Previsualización de WhatsApp</div><p>Cargando…</p>');
  const sheet=document.getElementById('activeSheet');
  const vigente=()=>document.getElementById('activeSheet')===sheet&&document.getElementById('sheetBackdrop').classList.contains('open')&&state.negocioActual===negocioId&&getToken()===token;
  try {
    const data=await api(`/clientes/${encodeURIComponent(clienteId)}/whatsapp-preparacion?negocio_id=${encodeURIComponent(negocioId)}`);
    if(!vigente())return;
    const razones={contacto_cerrado:'Contacto cerrado',contacto_reprogramado_o_futuro:'La fecha de contacto todavía no llegó',cobranza_pausada:'Cobranza pausada',gestion_especial_manual:'Gestión especial: seguimiento manual',requiere_revision:'Requiere revisión humana',cuota_saldada:'Cuota saldada',telefono_internacional_pendiente:'Falta teléfono con prefijo internacional explícito (+)',integracion_no_activada:'Integración sin activar'};
    setHTML(sheet,`<div class="sheet-title">Previsualización de WhatsApp</div><p>No envía mensajes ni cambia los contactos. La integración con Meta todavía no está activada.</p>
      ${data.contactos.length?data.contactos.map(c=>`<div class="card"><strong>Cuota ${esc(c.numero)} · vence ${esc(fmtFecha(c.fecha_vencimiento))}</strong><p>Contacto: ${esc(fmtFecha(c.fecha_contacto))}</p><p>${c.motivos.map(m=>esc(razones[m]||m)).join(' · ')}</p>${c.mensaje?`<p style="white-space:pre-wrap">${esc(c.mensaje)}</p>`:'<p>Sin importe pendiente para reclamar.</p>'}</div>`).join(''):'<p>No hay contactos programados para previsualizar.</p>'}
      <button class="btn btn-secondary" data-action="cerrar-sheet">Cerrar</button>`);
  }catch(e){if(vigente())setHTML(sheet,`<p>${esc(e.message)}</p><button class="btn btn-secondary" data-action="cerrar-sheet">Cerrar</button>`);}
}

function correccionFinanciacionHtml(evento) {
  const valor = (v,tipo) => {
    if(v===null||v===undefined)return '—';
    if(tipo==='dinero')return new Intl.NumberFormat('es-AR',{style:'currency',currency:'ARS',minimumFractionDigits:2,maximumFractionDigits:2}).format(v/100);
    if(tipo==='fecha')return fmtFecha(v);
    return String(v);
  };
  return `<div class="card"><p>${esc(evento.fecha_hora)} · ${esc(evento.autor||'Administrador')} · ${esc(evento.motivo)}</p>
    ${(evento.cambios||[]).length?evento.cambios.map(c=>`<div class="field"><strong>${esc(c.etiqueta)}</strong><div style="white-space:pre-wrap;overflow-wrap:anywhere">Antes: ${esc(valor(c.anterior,c.tipo))}</div><div style="white-space:pre-wrap;overflow-wrap:anywhere">Después: ${esc(valor(c.nuevo,c.tipo))}</div></div>`).join(''):'<p>Sin diferencias de campos disponibles en este registro.</p>'}</div>`;
}
// ---------------- Caja opcional ----------------
const cajaMoney = n => new Intl.NumberFormat('es-AR',{style:'currency',currency:'ARS',minimumFractionDigits:2}).format((n||0)/100);
async function viewCaja(view) {
  const [cajas,negocios,usuarios]=await Promise.all([api('/cajas'),api('/negocios'),api('/usuarios')]);
  if(!view.isConnected)return;
  setHTML(view,`<div class="section-title">Caja</div><p>Control del dinero por período. Activar o desactivar Caja no modifica ventas, fiados, pagos ni el dashboard.</p><button id="cajaNueva" class="btn btn-primary">Crear caja</button><div id="cajasLista"></div>`);
  const lista=view.querySelector('#cajasLista');
  const formConfig=(c={activa:false,arqueo:false,modalidad:'negocio',negocios:[]})=>{
    setHTML(lista,`<form id="cajaConfig" class="card"><h3>${c.id?'Configurar':'Nueva'} caja</h3><label>Nombre<input name="nombre" required maxlength="100" value="${esc(c.nombre||'')}" placeholder="Caja del local"></label><label><input name="activa" type="checkbox" ${c.activa?'checked':''}> Usar Caja</label><label><input name="arqueo" type="checkbox" ${c.arqueo?'checked':''}> Usar arqueo de efectivo al cerrar</label><label>Organización<select name="modalidad"><option value="negocio" ${c.modalidad==='negocio'?'selected':''}>Compartida por negocio(s)</option><option value="empleado" ${c.modalidad==='empleado'?'selected':''}>Por empleado / turno</option></select></label><p>Negocios incluidos: elegí varios solamente si comparten el dinero físico.</p>${negocios.map(n=>`<label><input type="checkbox" name="negocio" value="${esc(n.id)}" ${c.negocios.some(x=>x.id===n.id)?'checked':''}> ${esc(n.nombre)}</label>`).join('')}<p>Los cobros anteriores a la activación no se incorporan. Los períodos e historiales anteriores se conservan.</p><button class="btn btn-primary">Guardar configuración</button><button type="button" id="cajaCancelar" class="btn">Volver</button><p role="status" id="cajaError"></p></form>`);
    lista.querySelector('#cajaCancelar').onclick=()=>viewCaja(view);
    const form=lista.querySelector('form');form.onsubmit=async e=>{e.preventDefault();const f=new FormData(form);await cajaSubmit(form,()=>api('/cajas'+(c.id?'/'+c.id:''),{method:c.id?'PATCH':'POST',body:JSON.stringify({nombre:f.get('nombre'),activa:f.has('activa'),arqueo:f.has('arqueo'),modalidad:f.get('modalidad'),negocios:f.getAll('negocio'),version:c.version})}),()=>viewCaja(view));};
  };
  view.querySelector('#cajaNueva').onclick=()=>formConfig();
  setHTML(lista,cajas.length?cajas.map(c=>`<div class="card"><h3>${esc(c.nombre)} · ${c.activa?'Activada':'Desactivada'}</h3><p>${esc(c.negocios.map(n=>n.nombre).join(' · '))}</p><p>Arqueo ${c.arqueo?'activado':'desactivado'} · ${c.modalidad==='negocio'?'Caja compartida':'Por empleado / turno'}</p><button class="btn" data-caja="${esc(c.id)}">Abrir caja e historial</button><button class="btn" data-config="${esc(c.id)}">Configurar</button></div>`).join(''):'<p>Todavía no hay cajas configuradas. Los cobros y el dashboard siguen funcionando normalmente.</p>');
  lista.querySelectorAll('[data-config]').forEach(b=>b.onclick=()=>formConfig(cajas.find(c=>c.id===b.dataset.config)));
  lista.querySelectorAll('[data-caja]').forEach(b=>b.onclick=()=>detalle(cajas.find(c=>c.id===b.dataset.caja)));
  async function detalle(c){
    const d=await api('/cajas/'+c.id);if(!view.isConnected)return;
    const pendientes=d.movimientos.filter(m=>!m.sesion_id&&!m.resuelto);
    setHTML(lista,`<button id="cajaVolver" class="btn">Volver a cajas</button><h3>${esc(c.nombre)}</h3><p>Transferencias y tarjetas se informan separadas del efectivo. Las anulaciones quedan pendientes de conciliación hasta confirmar si se devolvió dinero.</p>${d.activa?`<details><summary>Abrir período</summary><form id="cajaAbrir"><label>Efectivo inicial ($)<input name="inicial" type="number" min="0" step="0.01" required value="0"></label><label>Responsable<select name="responsable_id">${usuarios.filter(u=>u.activo===1).map(u=>`<option value="${esc(u.id)}" ${u.id===state.usuario.id?'selected':''}>${esc(u.nombre||u.email)}</option>`).join('')}</select></label><button class="btn btn-primary">Abrir</button><p id="cajaError" role="status"></p></form></details>`:'<p>Caja desactivada. El historial sigue disponible.</p>'}${pendientes.length?`<details><summary>Sin período asignado (${pendientes.length})</summary><p>Estos movimientos no se incluyen automáticamente en un arqueo. Revisalos antes del próximo cierre.</p>${pendientes.map(m=>movHtml(m)+`<button class="btn" data-conciliar="${esc(m.id)}">Conciliar movimiento</button>`).join('')}</details>`:''}${d.sesiones.map(s=>`<div class="card"><h3>${s.cierre?'Cerrada':'Abierta'} · ${esc(s.responsable)}</h3><p>${esc(new Date(s.apertura).toLocaleString('es-AR',{timeZone:'America/Argentina/Cordoba'}))}${s.cierre?' → '+esc(new Date(s.cierre).toLocaleString('es-AR',{timeZone:'America/Argentina/Cordoba'})):''}</p><p>Inicial: ${esc(cajaMoney(s.inicial))} · Efectivo esperado: ${esc(cajaMoney(s.efectivo_esperado))}</p>${Object.entries(s.medios).filter(([m])=>m!=='efectivo').map(([m,v])=>`<p>${esc(m)}: ${esc(cajaMoney(v))}</p>`).join('')}${s.cierre?`<p>${s.arqueo?`Contado: ${esc(cajaMoney(s.contado))} · Diferencia: ${esc(cajaMoney(s.diferencia))}`:'Cerrada sin arqueo'}</p><p>${esc(s.notas)}</p>`:`<button class="btn" data-mov="${esc(s.id)}">Ingreso / egreso</button><button class="btn" data-cierre="${esc(s.id)}">Cerrar período</button>`}<details><summary>Movimientos</summary>${d.movimientos.filter(m=>m.sesion_id===s.id).map(movHtml).join('')||'<p>Sin movimientos</p>'}</details></div>`).join('')}<details><summary>Conciliados sin afectar períodos</summary>${d.movimientos.filter(m=>m.resuelto&&!m.sesion_id).map(m=>movHtml(m)+`<p>${esc(parseJsonSeguro(m.resolucion).motivo||'')}</p>`).join('')||'<p>Sin movimientos</p>'}</details><div id="cajaAccion"></div>`);
    lista.querySelector('#cajaVolver').onclick=()=>viewCaja(view);
    const apertura=lista.querySelector('#cajaAbrir');if(apertura){const rid=crypto.randomUUID();apertura.onsubmit=async e=>{e.preventDefault();const f=new FormData(apertura);await cajaSubmit(apertura,()=>api('/cajas/'+c.id+'/abrir',{method:'POST',body:JSON.stringify({inicial:toCentavos(f.get('inicial')),responsable_id:f.get('responsable_id'),solicitud_id:rid})}),()=>detalle(c));};}
    lista.querySelectorAll('[data-mov]').forEach(b=>b.onclick=()=>accion(b.dataset.mov,false));
    lista.querySelectorAll('[data-cierre]').forEach(b=>b.onclick=()=>accion(b.dataset.cierre,true));
    lista.querySelectorAll('[data-conciliar]').forEach(b=>b.onclick=()=>{
      const target=lista.querySelector('#cajaAccion');
      setHTML(target,`<form class="card"><h3>Conciliar movimiento</h3><p>Incluí el movimiento solamente si el dinero realmente entró o salió de este período. Si ya está contemplado en el efectivo inicial, registrá que no afecta este período.</p><label>Destino<select name="sesion_id"><option value="">No afecta un período (dejar constancia)</option>${d.sesiones.filter(s=>!s.cierre).map(s=>`<option value="${esc(s.id)}">Período de ${esc(s.responsable)}</option>`).join('')}</select></label><label>Motivo<input name="motivo" required maxlength="1000"></label><button class="btn btn-primary">Confirmar conciliación</button><p id="cajaError" role="status"></p></form>`);
      const form=target.querySelector('form');form.onsubmit=async e=>{e.preventDefault();const f=new FormData(form);await cajaSubmit(form,()=>api('/cajas/movimientos/'+b.dataset.conciliar+'/conciliar',{method:'POST',body:JSON.stringify({aplicar:!!f.get('sesion_id'),sesion_id:f.get('sesion_id'),motivo:f.get('motivo')})}),()=>detalle(c));};target.scrollIntoView({behavior:'smooth'});
    });
    function accion(sid,cierre){const s=d.sesiones.find(s=>s.id===sid),target=lista.querySelector('#cajaAccion'),rid=crypto.randomUUID();
      setHTML(target,`<form class="card"><h3>${cierre?'Cerrar período':'Registrar movimiento'}</h3>${cierre?`<p>El cierre conserva el resultado y no se puede editar.</p>${s.arqueo?'<label>Efectivo contado ($)<input name="contado" type="number" min="0" step="0.01" required></label>':'<p>Arqueo desactivado: no hace falta contar efectivo.</p>'}<label>Observaciones<textarea name="notas" maxlength="1000"></textarea></label>`:`<label>Negocio<select name="negocio_id">${c.negocios.map(n=>`<option value="${esc(n.id)}">${esc(n.nombre)}</option>`).join('')}</select></label><label>Tipo<select name="tipo"><option value="ingreso">Ingreso</option><option value="egreso">Egreso</option></select></label><label>Medio<select name="medio"><option value="efectivo">Efectivo</option><option value="transferencia">Transferencia</option><option value="tarjeta">Tarjeta</option><option value="otro">Otro</option></select></label><label>Importe ($)<input name="monto" type="number" min="0.01" step="0.01" required></label><label>Concepto<input name="concepto" required maxlength="1000"></label><p>Para cobrar una cuota usá Registrar pago en la ficha del cliente. Este movimiento no modifica su deuda.</p>`}<button class="btn btn-primary">${cierre?'Confirmar cierre':'Guardar movimiento'}</button><button class="btn" type="button" id="cajaNo">Cancelar</button><p id="cajaError" role="status"></p></form>`);
      target.querySelector('#cajaNo').onclick=()=>setHTML(target,'');const form=target.querySelector('form');form.onsubmit=async e=>{e.preventDefault();const f=new FormData(form),body=cierre?{contado:s.arqueo?toCentavos(f.get('contado')):null,notas:f.get('notas')}:{...Object.fromEntries(f),monto:toCentavos(f.get('monto')),solicitud_id:rid};await cajaSubmit(form,()=>api('/cajas/sesiones/'+sid+(cierre?'/cerrar':'/movimientos'),{method:'POST',body:JSON.stringify(body)}),()=>detalle(c));};
      target.scrollIntoView({behavior:'smooth',block:'start'});
    }
  }
}
function movHtml(m){return `<p>${esc(new Date(m.fecha).toLocaleString('es-AR',{timeZone:'America/Argentina/Cordoba'}))} · ${esc(m.negocio)} · ${esc(m.concepto)} · ${esc(m.medio)} · <strong>${esc(cajaMoney(m.monto))}</strong></p>`;}
async function cajaSubmit(form,save,done){const buttons=[...form.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);try{await save();await done();}catch(e){form.querySelector('#cajaError').textContent=e.message;}finally{buttons.forEach(b=>b.disabled=false);}}



// ---------------- Edición de venta (Cobranzas) ----------------
// Sin EDICION=saas en el servidor nada de esto cambia la app.
function esSaaS() { return state.config?.edicion === 'saas'; }
function plataforma() { return state.usuario?.plataforma || null; }
function funcionOn(clave) { return !plataforma() || !!plataforma().funciones?.[clave]; }
// El servidor publica la edición en /plataforma-config.js (sin pedidos extra al arrancar).
function cargarConfigPlataforma() {
  state.config = { edicion: window.ZILKY_EDICION === 'saas' ? 'saas' : 'propia' };
  if (!esSaaS()) return;
  document.title = 'Cobranzas';
  document.querySelectorAll('.auth-brand strong').forEach(e => { e.textContent = 'Cobranzas'; });
  document.querySelectorAll('.auth-brand .brand-mark').forEach(e => { e.textContent = 'C'; });
  const mark = document.getElementById('brandMark'); if (mark) mark.textContent = 'C';
  const tabs = document.getElementById('authTabs');
  if (tabs && !tabs.querySelector('[data-mode="alta"]')) {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.mode = 'alta'; b.textContent = 'Crear cuenta'; tabs.append(b);
  }
}
const TEXTO_SUSCRIPCION = {
  pendiente_pago: ['Falta completar el pago', 'Para empezar a usar Cobranzas pagá la suscripción con tarjeta de crédito, débito o Mercado Pago. Si ya pagaste, puede tardar unos minutos en confirmarse.'],
  pago_rechazado: ['No pudimos cobrar este mes', 'Mercado Pago va a volver a intentar el cobro. Revisá tu tarjeta o pagá con otro medio para no perder el acceso.'],
  bloqueada: ['Tu cuenta está pausada', 'No pudimos cobrar la suscripción. Tus datos siguen guardados: pagá para volver a usar la app.'],
  cancelada: ['Tu suscripción está cancelada', 'Tus datos siguen guardados. Podés reactivarla cuando quieras.'],
  activa: ['Tu suscripción está al día', 'El cobro se hace solo todos los meses con el medio de pago que elegiste.'],
  exenta: ['Cuenta sin cargo', 'Esta cuenta no paga suscripción.'],
};
function diasHasta(iso) { return iso ? Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000) : null; }
async function viewSuscripcion(view) {
  if (!esSaaS()) { setHTML(view, notFound()); return; }
  const c = await api('/suscripcion');
  const admin = state.usuario?.rol === 'administrador';
  const mesAMes = !!c.pagado_hasta && !c.debito_automatico && c.estado !== 'exenta';
  const vencida = mesAMes && !c.habilitada;
  let [titulo, texto] = TEXTO_SUSCRIPCION[c.estado] || ['Suscripción', ''];
  if (vencida) [titulo, texto] = ['Se venció tu mes', 'Tus datos siguen guardados. Pagá un mes para volver a usar la app.'];
  else if (mesAMes && c.habilitada) [titulo, texto] = ['Tu mes está pago', `Tenés acceso hasta el ${fmtFecha(String(c.pagado_hasta).slice(0, 10))}. Unos días antes te avisamos para que pagues el mes siguiente.`];
  const puedePagar = admin && c.estado !== 'exenta' && !c.debito_automatico;
  setHTML(view, `<div class="card" style="max-width:520px;margin:24px auto">
    <h2 style="margin:0 0 8px">${esc(titulo)}</h2>
    <p class="field-hint" style="font-size:15px">${esc(texto)}</p>
    ${c.precio_centavos && c.estado !== 'exenta' ? `<p style="font-size:15px">Plan Cobranzas: <strong>${esc(formatARS(c.precio_centavos))} por mes</strong>, sin límites.</p>` : ''}
    ${c.estado === 'pago_rechazado' && c.habilitada && !mesAMes ? `<p class="field-hint">Tenés ${esc(c.dias_gracia)} días desde el primer rechazo para regularizar el pago.</p>` : ''}
    <div style="display:flex;flex-direction:column;gap:12px;margin-top:16px">
      ${puedePagar ? `<div class="pago-opcion"><h3 style="margin:0 0 4px">${mesAMes ? 'Pagar otro mes' : 'Pagar un mes'}</h3>
        <p class="field-hint" style="margin:0 0 8px">Con <strong>cualquier tarjeta</strong> (también Lemon, Ualá y otras prepagas) o con <strong>dinero disponible en Mercado Pago</strong>. Te da 30 días de acceso${mesAMes && c.habilitada ? ', que se suman a los que te quedan' : ''}. Cada mes te avisamos para que pagues el siguiente.</p>
        <button class="btn btn-primary btn-block btn-lg" data-action="suscripcion-pagar-mes">Pagar un mes</button></div>
      <div class="pago-opcion"><h3 style="margin:0 0 4px">Débito automático con tarjeta</h3>
        <p class="field-hint" style="margin:0 0 8px">Se cobra solo todos los meses y no tenés que acordarte. Funciona con tarjetas de banco, crédito o débito. Mercado Pago no acepta algunas prepagas para el débito automático: si la tuya no pasa, usá "Pagar un mes".</p>
        ${c.mp_public_key ? '<div id="suscTarjeta"><p class="field-hint">Cargando el formulario seguro de pago…</p></div>' : '<p class="field-hint">El débito automático todavía no está disponible.</p>'}</div>` : ''}
      ${!c.habilitada && !admin ? '<p class="field-hint">Pedile al dueño de la cuenta que regularice el pago.</p>' : ''}
      ${!c.habilitada ? '<button class="btn btn-secondary btn-block" data-action="suscripcion-actualizar">Ya pagué, actualizar</button>' : ''}
      ${c.habilitada ? '<button class="btn btn-secondary btn-block" data-action="suscripcion-actualizar">Ir a la app</button>' : ''}
      <button class="btn btn-secondary btn-block" data-action="logout">Cerrar sesión</button>
    </div></div>`);
  if (puedePagar && c.mp_public_key) montarPagoTarjeta(c).catch(() => { const box = document.getElementById('suscTarjeta'); if (box) box.textContent = 'No se pudo cargar el formulario de pago. Recargá la página o usá "Pagar un mes".'; });
}
// Formulario seguro de Mercado Pago: los datos de la tarjeta nunca pasan por
// nuestro servidor, solo el token que devuelve Mercado Pago.
function cargarSdkMercadoPago() {
  if (window.MercadoPago) return Promise.resolve();
  return new Promise((ok, mal) => { const s = document.createElement('script'); s.src = 'https://sdk.mercadopago.com/js/v2'; s.onload = ok; s.onerror = mal; document.head.appendChild(s); });
}
async function montarPagoTarjeta(c) {
  await cargarSdkMercadoPago();
  if (!window.MercadoPago) throw new Error('sin SDK');
  if (!document.getElementById('suscTarjeta')) return;
  document.getElementById('suscTarjeta').textContent = '';
  const mp = new window.MercadoPago(c.mp_public_key, { locale: 'es-AR' });
  await mp.bricks().create('cardPayment', 'suscTarjeta', {
    initialization: { amount: c.precio_centavos / 100, payer: { email: c.email || '' } },
    customization: { paymentMethods: { maxInstallments: 1 }, visual: { texts: { formSubmit: 'Pagar suscripción' } } },
    callbacks: {
      onReady: () => {},
      onError: (e) => { console.error('Formulario de pago', e); if (e?.type === 'critical') { const box = document.getElementById('suscTarjeta'); if (box) box.textContent = 'No se pudo cargar el formulario de pago (' + (e.message || e.cause || 'error') + '). Recargá la página.'; } },
      onSubmit: async (datos) => {
        try {
          const r = await api('/suscripcion/tarjeta', { method: 'POST', body: JSON.stringify({ token: datos.token, email: datos.payer?.email || '' }) });
          if (r.estado === 'activa') { toast('¡Listo! Tu suscripción quedó activa.'); location.hash = '#/inicio'; await arrancarApp(); }
          else { toast('Recibimos el pago. Se está confirmando, puede tardar unos minutos.'); await viewSuscripcion(document.getElementById('view')); }
        } catch (err) { toast(err.message, true); throw err; }
      },
    },
  });
}
async function viewPlataforma(view) {
  if (!plataforma()?.duena) { setHTML(view, notFound()); return; }
  const [cuentas, funciones, precio] = await Promise.all([api('/plataforma-admin/cuentas'), api('/plataforma-admin/funciones'), api('/plataforma-admin/precio')]);
  const aj = precio.ajuste;
  const activas = cuentas.filter(c => c.habilitada).length;
  const NOMBRE_FUNCION = { tienda: 'Tienda web y pedidos', tiendanube: 'Conexión y pedidos de Tiendanube' };
  setHTML(view, `<div class="section-title">Precio de la suscripción</div>
    <div class="card">
      <p style="margin:0 0 10px">Precio actual: <strong>${esc(precio.precio_centavos ? formatARS(precio.precio_centavos) + ' por mes' : 'sin definir')}</strong>${aj ? ` <span class="field-hint">(US$ ${esc(aj.usd)} × $ ${esc(aj.cotizacion)})</span>` : ''}</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <div class="field" style="flex:1 1 120px"><label for="platUsd">Precio en dólares</label><input id="platUsd" type="number" min="1" step="0.5" inputmode="decimal" value="${esc(aj?.usd ?? 7)}" /></div>
        <div class="field" style="flex:1 1 120px"><label for="platCot">Cotización del dólar</label><input id="platCot" type="number" min="100" step="1" inputmode="decimal" value="${esc(aj?.cotizacion ?? '')}" placeholder="Ej: 1710" /></div>
      </div>
      <p class="field-hint">Mercado Pago cobra en pesos: se cobra dólares × cotización, redondeado a la centena. Al cambiarlo, aplicalo a las suscripciones para que el próximo cobro use el precio nuevo.</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn btn-primary" data-action="plataforma-precio-guardar">Guardar precio</button>
        <button class="btn btn-secondary" data-action="plataforma-precio-aplicar">Aplicar a todas las suscripciones</button>
      </div>
    </div>
    <div class="section-title">Suscriptores</div>
    <div class="card"><p style="margin:0 0 12px">${esc(cuentas.length)} cuenta(s) registradas · ${esc(activas)} con acceso activo</p>
      <button class="btn btn-primary btn-block" data-action="plataforma-exportar">Descargar para Excel</button></div>
    ${cuentas.length ? cuentas.map(c => `<div class="card">
      <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start"><div><strong>${esc(c.nombre)}</strong> · ${esc(c.negocio)}</div><span class="badge">${esc(c.estado)}</span></div>
      <div class="field-hint">${esc(c.email)}${c.telefono ? ` · ${esc(c.telefono)}` : ''}</div>
      <div class="field-hint">Alta: ${esc(fmtFecha(c.alta))}${c.ultimo_pago ? ` · Último pago: ${esc(fmtFecha(c.ultimo_pago))}` : ''}</div></div>`).join('') : '<div class="empty-state"><p>Todavía no se registró nadie.</p></div>'}
    <div class="section-title">Funciones para los clientes</div>
    <div class="card">${funciones.map(f => `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:8px 0">
      <div><strong>${esc(NOMBRE_FUNCION[f.clave] || f.clave)}</strong><div class="field-hint">${f.habilitada ? 'Activada para todos los clientes' : 'Solo la ves vos'}</div></div>
      <button class="btn ${f.habilitada ? 'btn-secondary' : 'btn-primary'}" data-action="plataforma-funcion" data-clave="${esc(f.clave)}" data-on="${f.habilitada ? '1' : '0'}">${f.habilitada ? 'Desactivar' : 'Activar'}</button></div>`).join('')}</div>`);
}
