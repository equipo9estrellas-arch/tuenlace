import { NextResponse } from 'next/server'
import { eq, or } from 'drizzle-orm'
import { db, organizations } from '@/db'
import { env } from '@/lib/env'
import { cambioDePlan, facturaPagada, firmaValida, pagoPorEnlace, type EventoStripe } from '@/lib/stripe'
import { asignarAfiliado, registrarComision } from '@/lib/afiliados'
import { activarPagoPorEnlace } from '@/lib/pago-por-enlace'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * El webhook de Stripe: lo único que sube y baja el plan de una organización.
 *
 * Ninguna otra parte del código toca `organizations.plan`. Que el cliente
 * vuelva de la pasarela con `?pago=hecho` NO activa nada: esa redirección la
 * puede escribir cualquiera en la barra de direcciones. El plan lo cambia este
 * endpoint, y solo si la firma cuadra.
 */
export async function POST(peticion: Request) {
  if (!env.stripeWebhookSecret) {
    console.error('[stripe] llega un webhook y no hay STRIPE_WEBHOOK_SECRET')
    return NextResponse.json({ ok: false }, { status: 503 })
  }

  // El cuerpo CRUDO, sin parsear. Si se parsea y se vuelve a serializar, la
  // firma deja de cuadrar por un espacio.
  const crudo = await peticion.text()
  const cabecera = peticion.headers.get('stripe-signature')

  if (!firmaValida(crudo, cabecera, env.stripeWebhookSecret)) {
    // 400 a propósito: un 401 haría que Stripe lo reintentara durante días.
    console.error('[stripe] firma inválida o caducada')
    return NextResponse.json({ ok: false, error: 'firma' }, { status: 400 })
  }

  let evento: EventoStripe
  try {
    evento = JSON.parse(crudo) as EventoStripe
  } catch {
    return NextResponse.json({ ok: false, error: 'json' }, { status: 400 })
  }

  // Pago con un payment link (web de 9 Estrellas, Gestiona-lo…): no trae
  // orgId; la cuenta se busca o se crea por el correo del cliente.
  const porEnlace = pagoPorEnlace(evento)
  if (porEnlace) {
    const r = await activarPagoPorEnlace(porEnlace)
    if (!r.ok) {
      console.error('[stripe] pago por enlace sin activar:', r.motivo)
      // 500 solo si merece la pena que Stripe lo reintente (pasarela caída).
      return NextResponse.json({ ok: false, error: r.motivo }, { status: r.reintentar ? 500 : 200 })
    }
    if (porEnlace.codigoAfiliado) await asignarAfiliado(r.orgId, porEnlace.codigoAfiliado)
    console.log('[stripe] pago por enlace →', r.orgId, r.plan, r.cuentaNueva ? '(cuenta nueva)' : '', r.repetido ? '(repetido)' : '')
    return NextResponse.json({ ok: true })
  }

  // Factura cobrada: la comisión del colaborador, si la cuenta tiene uno.
  const factura = facturaPagada(evento)
  if (factura) {
    const condiciones = [
      factura.orgId ? eq(organizations.id, factura.orgId) : undefined,
      factura.subscriptionId ? eq(organizations.stripeSubscriptionId, factura.subscriptionId) : undefined,
      factura.customerId ? eq(organizations.stripeCustomerId, factura.customerId) : undefined,
    ].filter(Boolean)
    if (!condiciones.length || !factura.id) return NextResponse.json({ ok: true, ignorado: 'factura sin cuenta' })
    const [cuenta] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(or(...(condiciones as NonNullable<(typeof condiciones)[number]>[])))
      .limit(1)
    if (!cuenta) return NextResponse.json({ ok: true, ignorado: 'factura de una cuenta que no es de TUENLACE' })
    const r = await registrarComision(cuenta.id, { id: factura.id, baseCentimos: factura.baseCentimos })
    console.log('[stripe] factura', factura.id, '→', cuenta.id, r.apuntada ? `comisión ${r.comisionCentimos}` : r.motivo)
    return NextResponse.json({ ok: true })
  }

  const cambio = cambioDePlan(evento)
  if (!cambio) {
    // Stripe manda decenas de tipos de evento. Los que no nos tocan se
    // confirman igual: devolver error haría que los reintentara sin fin.
    return NextResponse.json({ ok: true, ignorado: evento.type })
  }

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, cambio.orgId))
    .limit(1)

  if (!org) {
    console.error('[stripe] evento para una organización que no existe', cambio.orgId)
    return NextResponse.json({ ok: true, ignorado: 'org desconocida' })
  }

  // Stripe no garantiza el orden de entrega. Una baja de una suscripción
  // ANTIGUA puede llegar después del alta de la nueva; aplicarla dejaría sin
  // plan a alguien que acaba de pagar. Si la baja no es de la suscripción que
  // tenemos guardada, no es la nuestra.
  if (
    cambio.plan === 'GRATIS' &&
    evento.type === 'customer.subscription.deleted' &&
    org.stripeSubscriptionId &&
    String(evento.data.object.id ?? '') !== org.stripeSubscriptionId
  ) {
    return NextResponse.json({ ok: true, ignorado: 'baja de una suscripción anterior' })
  }

  await db
    .update(organizations)
    .set({
      plan: cambio.plan,
      stripeCustomerId: cambio.customerId ?? org.stripeCustomerId,
      stripeSubscriptionId: cambio.subscriptionId,
      planHasta: cambio.hasta,
      planAnual: false,
      suscripcionEstado: cambio.estado,
      // La primera suscripción gasta la prueba, aunque luego se dé de baja.
      pruebaUsadaEn: org.pruebaUsadaEn ?? (cambio.plan !== 'GRATIS' ? new Date() : null),
      actualizadoEn: new Date(),
    })
    .where(eq(organizations.id, org.id))

  if (cambio.afiliado && cambio.plan !== 'GRATIS') await asignarAfiliado(org.id, cambio.afiliado)

  console.log('[stripe]', evento.type, '→', cambio.orgId, cambio.plan)
  return NextResponse.json({ ok: true })
}
