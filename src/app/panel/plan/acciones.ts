'use server'

import { redirect } from 'next/navigation'
import { eq } from 'drizzle-orm'
import { db, organizations, users } from '@/db'
import { exigirSesion } from '@/lib/session'
import { env } from '@/lib/env'
import { cambiarPlanDeSuscripcion, crearSesionDeCompra, crearSesionDePortal, hayPrecioPara } from '@/lib/stripe'
import { DIAS_PRUEBA, PLANES, type ClavePlan } from '@/lib/planes'
import { afiliadoPorCodigo, normalizarCodigo } from '@/lib/afiliados'

/**
 * Llevar al cliente a pagar.
 *
 * Esto NO sube el plan. Lo único que lo sube es el webhook, cuando Stripe
 * confirma el cobro con una firma válida.
 */
export async function irAPagar(plan: string, codigoColaborador?: string): Promise<{ error: string } | never> {
  const sesion = await exigirSesion()

  const definicion = PLANES[plan as ClavePlan]
  if (!definicion || !definicion.disponible || definicion.precioMensualCentimos === 0) {
    return { error: 'Ese plan no está a la venta.' }
  }
  if (!hayPrecioPara(definicion.clave)) {
    return { error: 'Ese plan todavía no tiene precio configurado en la pasarela.' }
  }

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, sesion.orgId))
    .limit(1)
  if (!org) return { error: 'No encontramos tu cuenta.' }

  // Ya paga: se cambia su suscripción, no se abre otra.
  if (org.stripeSubscriptionId) {
    const cambio = await cambiarPlanDeSuscripcion({
      subscriptionId: org.stripeSubscriptionId,
      orgId: org.id,
      plan: definicion.clave,
    })
    if (!cambio.ok) return { error: cambio.error }
    redirect('/panel/plan?pago=cambio')
  }

  // Código de colaborador: se comprueba ANTES de pagar, para que un error de
  // tecleo se vea aquí y no se pierda la comisión.
  let afiliado: string | undefined
  if (codigoColaborador && normalizarCodigo(codigoColaborador)) {
    const a = await afiliadoPorCodigo(codigoColaborador)
    if (!a) return { error: 'Ese código de colaborador no existe. Revísalo o déjalo vacío.' }
    afiliado = a.codigo
  }

  const [usuario] = await db.select().from(users).where(eq(users.id, sesion.userId)).limit(1)

  const sesionPago = await crearSesionDeCompra({
    orgId: org.id,
    plan: definicion.clave,
    email: usuario?.email ?? '',
    customerId: org.stripeCustomerId,
    baseUrl: env.appUrl,
    // La prueba de 14 días, solo a quien nunca ha tenido suscripción ni prueba.
    diasPrueba: !org.pruebaUsadaEn && !org.pruebaHasta && !org.stripeCustomerId ? DIAS_PRUEBA : undefined,
    afiliado,
  })

  if (!sesionPago.ok) return { error: sesionPago.error }
  redirect(sesionPago.datos.url)
}

/** El portal de Stripe: facturas, cambiar tarjeta y darse de baja. */
export async function irAlPortal(): Promise<{ error: string } | never> {
  const sesion = await exigirSesion()

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, sesion.orgId))
    .limit(1)

  if (!org?.stripeCustomerId) {
    return { error: 'Todavía no tienes ninguna suscripción que gestionar.' }
  }

  const portal = await crearSesionDePortal({
    customerId: org.stripeCustomerId,
    baseUrl: env.appUrl,
  })

  if (!portal.ok) return { error: portal.error }
  redirect(portal.datos.url)
}
