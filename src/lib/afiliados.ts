import 'server-only'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { afiliados, comisiones, db, organizations } from '@/db'

/**
 * COLABORADORES (afiliados)
 *
 * Un colaborador tiene un código. El cliente lo escribe al suscribirse (en
 * «Tu plan» o en el payment link de Stripe) y su cuenta queda ligada a ese
 * colaborador para siempre: la primera atribución manda, no se pisa.
 *
 * La comisión se genera por cada factura PAGADA de esa cuenta (evento
 * invoice.paid de Stripe), nunca al apuntarse: una prueba que no llega a
 * pagar no genera nada. Se calcula sobre lo cobrado SIN IGIC.
 */

export type TipoComision = 'PORCENTAJE' | 'FIJO'

/** «ana 20 » → «ANA20». Solo letras, números y guiones. */
export function normalizarCodigo(crudo: unknown): string {
  if (typeof crudo !== 'string') return ''
  return crudo
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 32)
}

/** El colaborador activo con ese código, o null. */
export async function afiliadoPorCodigo(crudo: unknown) {
  const codigo = normalizarCodigo(crudo)
  if (!codigo) return null
  const [a] = await db
    .select()
    .from(afiliados)
    .where(and(eq(afiliados.codigo, codigo), eq(afiliados.activo, true)))
    .limit(1)
  return a ?? null
}

/**
 * Liga la cuenta al colaborador del código. Si la cuenta ya tenía uno, no se
 * toca. Si el código no existe se guarda igual (afiliadoCodigo) para poder
 * revisarlo a mano: un error de tecleo no debería costarle la comisión a
 * nadie.
 */
export async function asignarAfiliado(orgId: string, codigoCrudo: unknown, ahora = new Date()) {
  const codigo = normalizarCodigo(codigoCrudo)
  if (!codigo) return { asignado: false as const }
  const [org] = await db
    .select({ afiliadoId: organizations.afiliadoId, afiliadoCodigo: organizations.afiliadoCodigo })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1)
  if (!org || org.afiliadoId || org.afiliadoCodigo) return { asignado: false as const }

  const afiliado = await afiliadoPorCodigo(codigo)
  await db
    .update(organizations)
    .set({ afiliadoId: afiliado?.id ?? null, afiliadoCodigo: codigo, afiliadoDesde: ahora })
    .where(eq(organizations.id, orgId))
  return { asignado: Boolean(afiliado), afiliadoId: afiliado?.id ?? null, codigo }
}

export function calcularComision(tipo: string, valor: number, baseCentimos: number): number {
  if (baseCentimos <= 0 || valor <= 0) return 0
  if (tipo === 'FIJO') return valor
  return Math.round((baseCentimos * valor) / 10_000)
}

/** ¿Sigue dentro de los meses que cobra comisión? */
export function dentroDelPlazo(desde: Date | null, meses: number, ahora = new Date()): boolean {
  if (meses <= 0 || !desde) return true
  const fin = new Date(desde)
  fin.setMonth(fin.getMonth() + meses)
  return ahora < fin
}

/**
 * Apunta la comisión de una factura pagada. Idempotente: Stripe reenvía los
 * webhooks y el índice único por factura impide contarla dos veces.
 */
export async function registrarComision(
  orgId: string,
  factura: { id: string; baseCentimos: number },
  ahora = new Date(),
): Promise<{ apuntada: boolean; comisionCentimos?: number; motivo?: string }> {
  const [org] = await db
    .select({
      nombre: organizations.nombre,
      afiliadoId: organizations.afiliadoId,
      afiliadoDesde: organizations.afiliadoDesde,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1)
  if (!org?.afiliadoId) return { apuntada: false, motivo: 'sin colaborador' }

  const [afiliado] = await db.select().from(afiliados).where(eq(afiliados.id, org.afiliadoId)).limit(1)
  if (!afiliado) return { apuntada: false, motivo: 'colaborador borrado' }
  if (!afiliado.activo) return { apuntada: false, motivo: 'colaborador desactivado' }
  if (!dentroDelPlazo(org.afiliadoDesde, afiliado.meses, ahora)) return { apuntada: false, motivo: 'fuera de plazo' }

  const comision = calcularComision(afiliado.tipo, afiliado.valor, factura.baseCentimos)
  if (comision <= 0) return { apuntada: false, motivo: 'factura a cero' }

  const filas = await db
    .insert(comisiones)
    .values({
      afiliadoId: afiliado.id,
      orgId,
      cuenta: org.nombre,
      facturaId: factura.id,
      baseCentimos: factura.baseCentimos,
      comisionCentimos: comision,
    })
    .onConflictDoNothing({ target: comisiones.facturaId })
    .returning({ id: comisiones.id })
  return filas.length ? { apuntada: true, comisionCentimos: comision } : { apuntada: false, motivo: 'ya apuntada' }
}

// ── Consultas para Gestiona-lo y /admin ──────────────────────────────────────

export type ResumenAfiliado = {
  id: string
  codigo: string
  nombre: string
  email: string | null
  telefono: string | null
  tipo: TipoComision
  valor: number
  meses: number
  activo: boolean
  notas: string | null
  creadoEn: Date
  clientes: number
  clientesPagando: number
  pendienteCentimos: number
  pagadoCentimos: number
}

export async function listarAfiliados(): Promise<ResumenAfiliado[]> {
  const lista = await db.select().from(afiliados).orderBy(desc(afiliados.creadoEn))
  if (!lista.length) return []
  const ids = lista.map((a) => a.id)
  const [porCliente, porComision] = await Promise.all([
    db
      .select({
        afiliadoId: organizations.afiliadoId,
        clientes: sql<number>`count(*)::int`,
        pagando: sql<number>`count(*) filter (where ${organizations.plan} <> 'GRATIS' and coalesce(${organizations.suscripcionEstado}, 'active') <> 'trialing')::int`,
      })
      .from(organizations)
      .where(inArray(organizations.afiliadoId, ids))
      .groupBy(organizations.afiliadoId),
    db
      .select({
        afiliadoId: comisiones.afiliadoId,
        pendiente: sql<number>`coalesce(sum(${comisiones.comisionCentimos}) filter (where ${comisiones.estado} = 'PENDIENTE'), 0)::int`,
        pagado: sql<number>`coalesce(sum(${comisiones.comisionCentimos}) filter (where ${comisiones.estado} = 'PAGADA'), 0)::int`,
      })
      .from(comisiones)
      .where(inArray(comisiones.afiliadoId, ids))
      .groupBy(comisiones.afiliadoId),
  ])
  return lista.map((a) => {
    const c = porCliente.find((x) => x.afiliadoId === a.id)
    const m = porComision.find((x) => x.afiliadoId === a.id)
    return {
      ...a,
      tipo: a.tipo as TipoComision,
      clientes: c?.clientes ?? 0,
      clientesPagando: c?.pagando ?? 0,
      pendienteCentimos: m?.pendiente ?? 0,
      pagadoCentimos: m?.pagado ?? 0,
    }
  })
}

export async function detalleAfiliado(id: string) {
  const resumen = (await listarAfiliados()).find((a) => a.id === id)
  if (!resumen) return null
  const [clientes, movimientos] = await Promise.all([
    db
      .select({
        id: organizations.id,
        nombre: organizations.nombre,
        plan: organizations.plan,
        suscripcionEstado: organizations.suscripcionEstado,
        desde: organizations.afiliadoDesde,
      })
      .from(organizations)
      .where(eq(organizations.afiliadoId, id))
      .orderBy(desc(organizations.afiliadoDesde)),
    db.select().from(comisiones).where(eq(comisiones.afiliadoId, id)).orderBy(desc(comisiones.creadoEn)).limit(500),
  ])
  return { ...resumen, cuentas: clientes, comisiones: movimientos }
}

/** Códigos que escribieron clientes y no corresponden a ningún colaborador. */
export async function codigosSinColaborador() {
  return db
    .select({ id: organizations.id, nombre: organizations.nombre, codigo: organizations.afiliadoCodigo, desde: organizations.afiliadoDesde })
    .from(organizations)
    .where(and(sql`${organizations.afiliadoCodigo} is not null`, sql`${organizations.afiliadoId} is null`))
    .orderBy(desc(organizations.afiliadoDesde))
    .limit(200)
}

export type DatosAfiliado = {
  codigo: string
  nombre: string
  email?: string | null
  telefono?: string | null
  tipo: TipoComision
  /** PORCENTAJE: tanto por ciento (20 = 20 %). FIJO: euros por factura (2,5). */
  cantidad: number
  meses: number
  activo?: boolean
  notas?: string | null
}

type Resultado<T> = { ok: true; datos: T } | { ok: false; error: string }

/** Valida lo que llega de un formulario o de Gestiona-lo y lo pasa a la forma de la tabla. */
export function validarAfiliado(d: Partial<DatosAfiliado>): Resultado<typeof afiliados.$inferInsert> {
  const codigo = normalizarCodigo(d.codigo)
  if (codigo.length < 3) return { ok: false, error: 'El código tiene que tener al menos 3 letras o números.' }
  const nombre = typeof d.nombre === 'string' ? d.nombre.trim().slice(0, 120) : ''
  if (!nombre) return { ok: false, error: 'Falta el nombre del colaborador.' }
  const tipo: TipoComision = d.tipo === 'FIJO' ? 'FIJO' : 'PORCENTAJE'
  const cantidad = Number(String(d.cantidad ?? '').replace(',', '.'))
  if (!Number.isFinite(cantidad) || cantidad <= 0) return { ok: false, error: 'Indica cuánto se lleva el colaborador.' }
  if (tipo === 'PORCENTAJE' && cantidad > 100) return { ok: false, error: 'El porcentaje no puede pasar de 100.' }
  if (tipo === 'FIJO' && cantidad > 1000) return { ok: false, error: 'El importe fijo parece demasiado alto.' }
  const meses = Math.max(0, Math.min(120, Math.round(Number(d.meses ?? 0)) || 0))
  const email = typeof d.email === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(d.email.trim()) ? d.email.trim().toLowerCase() : null
  return {
    ok: true,
    datos: {
      codigo,
      nombre,
      email,
      telefono: typeof d.telefono === 'string' ? d.telefono.trim().slice(0, 40) || null : null,
      tipo,
      valor: Math.round(cantidad * 100),
      meses,
      activo: d.activo ?? true,
      notas: typeof d.notas === 'string' ? d.notas.trim().slice(0, 1000) || null : null,
    },
  }
}

export async function crearAfiliado(d: Partial<DatosAfiliado>): Promise<Resultado<{ id: string }>> {
  const v = validarAfiliado(d)
  if (!v.ok) return v
  const filas = await db.insert(afiliados).values(v.datos).onConflictDoNothing({ target: afiliados.codigo }).returning({ id: afiliados.id })
  if (!filas.length) return { ok: false, error: 'Ya hay un colaborador con ese código.' }
  return { ok: true, datos: { id: filas[0].id } }
}

export async function editarAfiliado(id: string, d: Partial<DatosAfiliado>): Promise<Resultado<{ id: string }>> {
  const v = validarAfiliado(d)
  if (!v.ok) return v
  const [otro] = await db.select({ id: afiliados.id }).from(afiliados).where(eq(afiliados.codigo, v.datos.codigo)).limit(1)
  if (otro && otro.id !== id) return { ok: false, error: 'Ya hay otro colaborador con ese código.' }
  const filas = await db
    .update(afiliados)
    .set({ ...v.datos, actualizadoEn: new Date() })
    .where(eq(afiliados.id, id))
    .returning({ id: afiliados.id })
  if (!filas.length) return { ok: false, error: 'Ese colaborador no existe.' }
  return { ok: true, datos: { id } }
}

export async function activarAfiliado(id: string, activo: boolean) {
  await db.update(afiliados).set({ activo, actualizadoEn: new Date() }).where(eq(afiliados.id, id))
}

/** Marca como pagadas las comisiones pendientes (todas, o las indicadas). */
export async function marcarPagadas(afiliadoId: string, ids?: string[]): Promise<{ marcadas: number; centimos: number }> {
  const condiciones = [eq(comisiones.afiliadoId, afiliadoId), eq(comisiones.estado, 'PENDIENTE')]
  if (ids?.length) condiciones.push(inArray(comisiones.id, ids))
  const filas = await db
    .update(comisiones)
    .set({ estado: 'PAGADA', pagadaEn: new Date() })
    .where(and(...condiciones))
    .returning({ c: comisiones.comisionCentimos })
  return { marcadas: filas.length, centimos: filas.reduce((a, f) => a + f.c, 0) }
}

/** Liga a mano una cuenta a un colaborador (p. ej. si tecleó mal el código). */
export async function ligarCuenta(orgId: string, afiliadoId: string | null) {
  await db
    .update(organizations)
    .set({ afiliadoId, afiliadoDesde: afiliadoId ? sql`coalesce(${organizations.afiliadoDesde}, now())` : null })
    .where(eq(organizations.id, orgId))
}
