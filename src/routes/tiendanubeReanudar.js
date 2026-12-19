import { Router } from 'express';
import { negocioSolicitado } from '../middleware/authorize.js';
import { reanudarTiendanube } from '../services/tiendanubeReanudarService.js';

const mensajes={
  REANUDAR_SIN_PERMISO:'Reanudar la sincronización corresponde al administrador del negocio.',
  REANUDAR_IDENTIFICADOR_INVALIDO:'El negocio o la sesión no son válidos.',
  REANUDAR_SIN_CONEXION:'Primero conectá la tienda de Tiendanube.',
  REANUDAR_CONEXION_CAMBIO:'La conexión cambió durante la revisión. Volvé a revisar.',
  REANUDAR_VINCULO_CAMBIO:'Un vínculo cambió durante la revisión. Volvé a revisar.',
  REANUDAR_ACCESO_REVOCADO:'Tiendanube rechazó el acceso. La sincronización sigue pausada.',
  REANUDAR_LECTURA_FALLIDA:'No se pudo leer Tiendanube. La sincronización sigue pausada; probá de nuevo en unos minutos.',
  REANUDAR_RESPUESTA_INVALIDA:'La respuesta de Tiendanube no pudo verificarse. La sincronización sigue pausada.',
  REANUDAR_LIMITE_LECTURA:'La revisión alcanzó su límite de lectura. La sincronización sigue pausada.',
  REANUDAR_SOLICITUD_INVALIDA:'La solicitud no es válida. Volvé a revisar.',
  REANUDAR_SIN_CONFIRMACION:'Confirmá antes de reanudar.',
  REANUDAR_CON_BLOQUEOS:'Todavía hay algo por resolver. La sincronización sigue pausada.',
};

// GET is read-only. POST re-runs the same check under the worker lock and
// resumes only if it is still clean.
export function crearRouterReanudarTiendanube({servicio=reanudarTiendanube}={}){
  const router=Router();
  router.use('/reanudar',(req,res,next)=>{
    res.setHeader('Cache-Control','no-store');
    if(!req.usuario||!req.usuarioId)return res.status(401).json({error:'Falta iniciar sesión'});
    if(req.usuario.rol!=='administrador')return res.status(403).json({code:'REANUDAR_SIN_PERMISO',error:mensajes.REANUDAR_SIN_PERMISO});
    next();
  });
  const handle=fn=>async(req,res)=>{
    try{
      const n=negocioSolicitado(req);
      if(!n)return res.status(400).json({error:'Seleccioná un negocio'});
      res.json(await fn(req,n));
    }catch(e){
      const code=Object.hasOwn(mensajes,e?.code)?e.code:'REANUDAR_NO_VERIFICADO';
      if(code==='REANUDAR_NO_VERIFICADO')console.error('[tiendanube-reanudar] error inesperado:',e?.message||e);
      const status=Number.isInteger(e?.status)&&e.status>=400&&e.status<=599?e.status:500;
      res.status(status).json({code,error:mensajes[code]||'No se pudo revisar la sincronización. Sigue pausada.',
        ...(Array.isArray(e?.bloqueos)?{bloqueos:e.bloqueos.filter(b=>typeof b==='string'&&/^[A-Z_]{1,80}$/.test(b))}:{})});
    }
  };
  router.get('/reanudar',handle((req,n)=>servicio.revisar(n,req.usuarioId)));
  router.post('/reanudar',handle((req,n)=>servicio.reanudar(n,req.body,req.usuarioId)));
  return router;
}

export const tiendanubeReanudarRouter=crearRouterReanudarTiendanube();
