import 'server-only'
import { eq } from 'drizzle-orm'
import { afiliados, db, organizations } from '@/db'
import { registrar, type Actor } from './admin'
import {
  activarAfiliado,
  crearAfiliado,
  editarAfiliado,
  ligarCuenta,
  marcarPagadas,
  type DatosAfiliado,
} from './afiliados'

/**
 * Las acciones sobre colaboradores, con su apunte en el registro. Las usan
 * /admin y la API de Gestiona-lo: así las dos puertas hacen exactamente lo
 * mismo.
 */

export type Resultado<T = unknown> = { ok: true; datos?: T } | { ok: false; error: string; codigo?: 400 | 404 | 409 }

export async function nuevoColaborador(actor: Actor, d: Partial<DatosAfiliado>): Promise<Resultado<{ id: string }>> {
  const r = await crearAfiliado(d)
  if (!r.ok) return { ok: false, error: r.error, codigo: 409 }
  await registrar(actor, 'crear_colaborador', `afiliado:${r.datos.id}`, { codigo: d.codigo, tipo: d.tipo, cantidad: d.cantidad, meses: d.meses })
  return { ok: true, datos: r.datos }
}

export async function cambiarColaborador(actor: Actor, id: string, d: Partial<DatosAfiliado>): Promise<Resultado<{ id: string }>> {
  const [antes] = await db.select().from(afiliados).where(eq(afiliados.id, id)).limit(1)
  if (!antes) return { ok: false, error: 'Ese colaborador no existe.', codigo: 404 }
  const r = await editarAfiliado(id, { activo: antes.activo, ...d })
  if (!r.ok) return { ok: false, error: r.error }
  await registrar(actor, 'editar_colaborador', `afiliado:${id}`, {
    antes: { codigo: antes.codigo, tipo: antes.tipo, valor: antes.valor, meses: antes.meses },
    ahora: { codigo: d.codigo, tipo: d.tipo, cantidad: d.cantidad, meses: d.meses },
  })
  return { ok: true, datos: r.datos }
}

export async function activarColaborador(actor: Actor, id: string, activo: boolean): Promise<Resultado> {
  const [a] = await db.select({ id: afiliados.id }).from(afiliados).where(eq(afiliados.id, id)).limit(1)
  if (!a) return { ok: false, error: 'Ese colaborador no existe.', codigo: 404 }
  await activarAfiliado(id, activo)
  await registrar(actor, activo ? 'activar_colaborador' : 'desactivar_colaborador', `afiliado:${id}`)
  return { ok: true }
}

export async function pagarColaborador(
  actor: Actor,
  id: string,
  ids?: string[],
): Promise<Resultado<{ marcadas: number; centimos: number }>> {
  const [a] = await db.select({ id: afiliados.id }).from(afiliados).where(eq(afiliados.id, id)).limit(1)
  if (!a) return { ok: false, error: 'Ese colaborador no existe.', codigo: 404 }
  const r = await marcarPagadas(id, ids)
  await registrar(actor, 'pagar_colaborador', `afiliado:${id}`, r)
  return { ok: true, datos: r }
}

export async function ligarCuentaAColaborador(actor: Actor, orgId: string, afiliadoId: string | null): Promise<Resultado> {
  const [org] = await db.select({ id: organizations.id, afiliadoId: organizations.afiliadoId }).from(organizations).where(eq(organizations.id, orgId)).limit(1)
  if (!org) return { ok: false, error: 'Esa cuenta no existe.', codigo: 404 }
  if (afiliadoId) {
    const [a] = await db.select({ id: afiliados.id }).from(afiliados).where(eq(afiliados.id, afiliadoId)).limit(1)
    if (!a) return { ok: false, error: 'Ese colaborador no existe.', codigo: 404 }
  }
  await ligarCuenta(orgId, afiliadoId)
  await registrar(actor, 'ligar_colaborador', `org:${orgId}`, { antes: org.afiliadoId, ahora: afiliadoId })
  return { ok: true }
}
