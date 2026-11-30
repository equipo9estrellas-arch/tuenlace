import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { env } from './env'
import { sinIgic, type ClavePlan } from './planes'

/**
 * Stripe, sin SDK.
 *
 * Usamos tres endpoints: crear una sesión de pago, crear una sesión del portal
 * de cliente y verificar la firma del webhook. Son tres POST con el cuerpo en
 * `application/x-www-form-urlencoded` y una comprobación HMAC. El SDK oficial
 * pesa más de un mega y arrastra sus propias dependencias para eso; es el mismo
 * criterio que se siguió con R2, y por la misma razón: menos superficie que
 * auditar en el bundle del servidor.
 *
 * Lo único delicado es la firma del webhook, y tiene su test con el ejemplo de
 * la documentación de Stripe en la sección 10 de prueba-e2e.
 */

const API = 'https://api.stripe.com/v1'

/** Los identificadores de precio de Stripe, por plan. Solo mensual. */
function precioDe(plan: ClavePlan): string {
  const porPlan: Partial<Record<ClavePlan, string>> = {
    ESENCIAL: process.env.STRIPE_PRICE_ESENCIAL_MENSUAL ?? '',
    NEGOCIO: process.env.STRIPE_PRICE_NEGOCIO_MENSUAL ?? '',
    AGENCIA: process.env.STRIPE_PRICE_AGENCIA_MENSUAL ?? '',
  }
  return porPlan[plan] ?? ''
}

export function hayPrecioPara(plan: ClavePlan): boolean {
  return precioDe(plan) !== ''
}

/**
 * Convierte un objeto anidado al formato que espera Stripe:
 * `{ a: { b: 1 } }` → `a[b]=1`. Stripe no acepta JSON en estos endpoints.
 */
function aFormulario(datos: Record<string, unknown>, prefijo = ''): string {
  const partes: string[] = []
  for (const [clave, valor] of Object.entries(datos)) {
    if (valor === undefined || valor === null || valor === '') continue
    const nombre = prefijo ? `${prefijo}[${clave}]` : clave
    if (typeof valor === 'object') {
      partes.push(aFormulario(valor as Record<string, unknown>, nombre))
    } else {
      partes.push(`${encodeURIComponent(nombre)}=${encodeURIComponent(String(valor))}`)
    }
  }
  return partes.filter(Boolean).join('&')
}

type Respuesta<T> = { ok: true; datos: T } | { ok: false; error: string }

async function llamar<T>(
  ruta: string,
  cuerpo: Record<string, unknown> | null,
  /** Misma clave = misma operación. Evita cobrar dos veces si el usuario repite el clic. */
  claveIdempotencia?: string,
): Promise<Respuesta<T>> {
  if (!env.stripeSecretKey) {
    return { ok: false, error: 'Los pagos todavía no están configurados.' }
  }

  try {
    const respuesta = await fetch(`${API}${ruta}`, {
      // cuerpo null = lectura (GET).
      method: cuerpo === null ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${env.stripeSecretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        // Fijar la versión evita que un cambio en la API de Stripe altere las
        // respuestas sin avisar. Se sube a mano, leyendo sus notas de versión.
        'Stripe-Version': '2024-06-20',
        ...(claveIdempotencia ? { 'Idempotency-Key': claveIdempotencia } : {}),
      },
      body: cuerpo === null ? undefined : aFormulario(cuerpo),
    })

    const datos = (await respuesta.json()) as T & { error?: { message?: string; code?: string } }
    if (!respuesta.ok) {
      console.error('[stripe]', ruta, respuesta.status, datos.error?.code, datos.error?.message)
      return { ok: false, error: datos.error?.message ?? `Stripe ha devuelto un ${respuesta.status}.` }
    }
    return { ok: true, datos }
  } catch (error) {
    console.error('[stripe] error de red', ruta, error)
    return { ok: false, error: 'No hemos podido contactar con la pasarela de pago.' }
  }
}

// ── Compra ───────────────────────────────────────────────────────────────────

export async function crearSesionDeCompra(opciones: {
  orgId: string
  plan: ClavePlan
  email: string
  /** Si la organización ya compró antes, se reutiliza su cliente de Stripe. */
  customerId: string | null
  baseUrl: string
  /** Días de prueba de Stripe: solo la primera suscripción de la cuenta. */
  diasPrueba?: number
  /** Código de colaborador ya validado. Viaja en los metadatos. */
  afiliado?: string
}): Promise<Respuesta<{ url: string }>> {
  const price = precioDe(opciones.plan)
  if (!price) return { ok: false, error: 'Ese plan todavía no está a la venta.' }

  return llamar<{ url: string }>('/checkout/sessions', {
    mode: 'subscription',
    line_items: { 0: { price, quantity: 1 } },
    success_url: `${opciones.baseUrl}/panel/plan?pago=hecho`,
    cancel_url: `${opciones.baseUrl}/panel/plan?pago=cancelado`,
    locale: 'es',
    // Sin cliente previo se manda el correo para que Stripe no lo pida otra
    // vez; con cliente previo mandar los dos es un error de la API.
    ...(opciones.customerId
      ? { customer: opciones.customerId }
      : { customer_email: opciones.email }),
    // El webhook llega sin contexto de nuestra base de datos. El orgId viaja en
    // los metadatos de la suscripción (no solo de la sesión) porque las
    // renovaciones y las bajas llegan como eventos de la suscripción, que ya no
    // llevan la sesión de compra.
    subscription_data: {
      metadata: { orgId: opciones.orgId, plan: opciones.plan, ...(opciones.afiliado ? { afiliado: opciones.afiliado } : {}) },
      // Prueba con tarjeta: no se cobra hasta que acaba. Stripe avisa por
      // correo antes del primer cobro.
      ...(opciones.diasPrueba ? { trial_period_days: opciones.diasPrueba } : {}),
    },
    metadata: { orgId: opciones.orgId, plan: opciones.plan, ...(opciones.afiliado ? { afiliado: opciones.afiliado } : {}) },
    allow_promotion_codes: 'true',
    // Sin impuesto automático: los precios llevan el IGIC (7 %) incluido.
    tax_id_collection: { enabled: 'true' },
    billing_address_collection: 'required',
  })
}

/**
 * Cambiar de plan a quien ya paga (Esencial ↔ Agencia): se cambia el precio
 * de la MISMA suscripción, con prorrateo. Mandarle a una compra nueva le
 * dejaría dos suscripciones cobrando a la vez.
 *
 * El plan no se aplica aquí: lo aplica el webhook de
 * customer.subscription.updated, que lee `metadata.plan`.
 */
export async function cambiarPlanDeSuscripcion(opciones: {
  subscriptionId: string
  orgId: string
  plan: ClavePlan
}): Promise<Respuesta<{ id: string; status: string }>> {
  const price = precioDe(opciones.plan)
  if (!price) return { ok: false, error: 'Ese plan todavía no tiene precio configurado en la pasarela.' }

  const actual = await llamar<{ status: string; items: { data: { id: string; price: { id: string } }[] } }>(
    `/subscriptions/${encodeURIComponent(opciones.subscriptionId)}`,
    null,
  )
  if (!actual.ok) return actual
  const item = actual.datos.items.data[0]
  if (!item) return { ok: false, error: 'No encontramos tu suscripción en la pasarela.' }
  if (item.price.id === price) return { ok: true, datos: { id: opciones.subscriptionId, status: actual.datos.status } }

  return llamar<{ id: string; status: string }>(
    `/subscriptions/${encodeURIComponent(opciones.subscriptionId)}`,
    {
      items: { 0: { id: item.id, price } },
      proration_behavior: 'create_prorations',
      metadata: { orgId: opciones.orgId, plan: opciones.plan },
    },
    `cambio-${opciones.subscriptionId}-${opciones.plan}`,
  )
}

/** El portal de Stripe: facturas, cambiar la tarjeta y darse de baja. */
export async function crearSesionDePortal(opciones: {
  customerId: string
  baseUrl: string
}): Promise<Respuesta<{ url: string }>> {
  return llamar<{ url: string }>('/billing_portal/sessions', {
    customer: opciones.customerId,
    return_url: `${opciones.baseUrl}/panel/plan`,
    locale: 'es',
  })
}

// ── Webhook ──────────────────────────────────────────────────────────────────

/**
 * ¿Viene de verdad de Stripe?
 *
 * La cabecera es `t=<marca>,v1=<firma>`. Se firma `<marca>.<cuerpo en crudo>`
 * con el secreto del endpoint. Dos detalles que no son opcionales:
 *
 *  · El cuerpo tiene que ser el CRUDO, byte a byte. Si se parsea el JSON y se
 *    vuelve a serializar, cambia un espacio y la firma deja de cuadrar.
 *  · Se comprueba la antigüedad. Sin eso, quien capture un webhook válido puede
 *    reenviarlo mañana y volver a activar un plan ya cancelado.
 */
export function firmaValida(
  cuerpoCrudo: string,
  cabecera: string | null,
  secreto: string,
  toleranciaSegundos = 300,
  ahora = Date.now(),
): boolean {
  if (!cabecera || !secreto) return false

  const partes = new Map(
    cabecera.split(',').map((p) => {
      const i = p.indexOf('=')
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as [string, string]
    }),
  )

  const marca = Number(partes.get('t'))
  const recibida = partes.get('v1')
  if (!Number.isFinite(marca) || !recibida) return false

  const edad = Math.abs(ahora / 1000 - marca)
  if (edad > toleranciaSegundos) return false

  const esperada = createHmac('sha256', secreto).update(`${marca}.${cuerpoCrudo}`, 'utf8').digest('hex')

  // Comparación en tiempo constante: una comparación normal filtra, por lo que
  // tarda, cuántos caracteres del principio ha acertado quien lo intenta.
  const a = Buffer.from(esperada, 'utf8')
  const b = Buffer.from(recibida, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Cuándo se renueva.
 *
 * A partir de la versión 2025-03-31 de la API, Stripe movió
 * `current_period_end` de la suscripción a cada una de sus líneas. El webhook
 * se da de alta con la versión que tenga el panel en ese momento, que no tiene
 * por qué ser la misma con la que se escribió este código, así que se mira en
 * los dos sitios en vez de fijar una versión y olvidarse.
 *
 * Si no aparece en ninguno, se devuelve null: la fecha de renovación es un
 * adorno del panel, y perderla nunca debe impedir que se active un plan pagado.
 */
function finDelPeriodo(obj: Record<string, unknown>): Date | null {
  const directo = Number(obj.current_period_end)
  if (Number.isFinite(directo) && directo > 0) return new Date(directo * 1000)

  const items = (obj.items as { data?: Array<Record<string, unknown>> } | undefined)?.data
  if (Array.isArray(items)) {
    for (const item of items) {
      const fin = Number(item.current_period_end)
      if (Number.isFinite(fin) && fin > 0) return new Date(fin * 1000)
    }
  }
  return null
}

/** Los campos que nos interesan de un evento de Stripe. */
export type EventoStripe = {
  id: string
  type: string
  data: { object: Record<string, unknown> }
}

/**
 * De un evento al cambio de plan que implica.
 *
 * Devuelve null cuando el evento no nos afecta: Stripe manda decenas de tipos
 * y procesar uno que no toca es la forma más fácil de dejar a alguien sin su
 * plan por accidente.
 */
export function cambioDePlan(evento: EventoStripe):
  | {
      orgId: string
      plan: ClavePlan | 'GRATIS'
      customerId: string | null
      subscriptionId: string | null
      hasta: Date | null
      /** trialing, active, past_due, canceled… */
      estado: string | null
      /** Código de colaborador que viajó en los metadatos (compra desde el panel). */
      afiliado: string | null
    }
  | null {
  const obj = evento.data.object
  const metadatos = (obj.metadata ?? {}) as Record<string, string>
  const orgId = metadatos.orgId

  switch (evento.type) {
    // Alta y cada renovación pagada.
    case 'customer.subscription.created':
    case 'customer.subscription.updated': {
      if (!orgId) return null
      const estado = String(obj.status ?? '')
      // `past_due` NO baja el plan: Stripe reintenta el cobro varios días y
      // cortarle el servicio a alguien cuya tarjeta caducó el martes es la
      // mejor forma de que se vaya.
      const activa = estado === 'active' || estado === 'trialing' || estado === 'past_due'
      return {
        orgId,
        plan: activa ? ((metadatos.plan as ClavePlan) ?? 'ESENCIAL') : 'GRATIS',
        customerId: obj.customer ? String(obj.customer) : null,
        subscriptionId: String(obj.id ?? '') || null,
        hasta: finDelPeriodo(obj),
        estado: estado || null,
        afiliado: metadatos.afiliado ?? null,
      }
    }

    // Baja definitiva, o impago tras todos los reintentos.
    case 'customer.subscription.deleted': {
      if (!orgId) return null
      return {
        orgId,
        plan: 'GRATIS',
        customerId: obj.customer ? String(obj.customer) : null,
        subscriptionId: null,
        hasta: null,
        estado: 'canceled',
        afiliado: null,
      }
    }

    default:
      return null
  }
}

// ── Pago por payment link (sin cuenta previa) ────────────────────────────────

/**
 * ¿A qué plan corresponde este precio de Stripe? Solo los precios que tenemos
 * configurados en las variables; cualquier otro (los links antiguos, un
 * producto de 9 Estrellas que no es TUENLACE) devuelve null y no toca nada.
 */
export function planDePrecio(priceId: string | null | undefined): ClavePlan | null {
  if (!priceId) return null
  for (const plan of ['ESENCIAL', 'AGENCIA', 'NEGOCIO'] as ClavePlan[]) {
    if (precioDe(plan) === priceId) return plan
  }
  return null
}

/** Lo que trae un checkout.session.completed de un payment link. */
export type PagoPorEnlace = {
  email: string
  nombre: string | null
  subscriptionId: string
  customerId: string | null
  /** Lo que escribió en el campo «Código de colaborador» del payment link. */
  codigoAfiliado?: string | null
}

/** La clave del campo personalizado del payment link (Stripe: solo letras y números). */
export const CAMPO_CODIGO_AFILIADO = 'codigocolaborador'

function codigoDeCampos(obj: Record<string, unknown>): string | null {
  const campos = obj.custom_fields
  if (!Array.isArray(campos)) return null
  // La clave la pone el panel de Stripe a partir de la etiqueta, así que se
  // acepta también cualquier campo cuya etiqueta o clave diga «colaborador».
  for (const c of campos as Array<{ key?: string; label?: { custom?: string | null }; text?: { value?: string | null } }>) {
    const esElCampo =
      c?.key === CAMPO_CODIGO_AFILIADO || /colaborador/i.test(c?.key ?? '') || /colaborador/i.test(c?.label?.custom ?? '')
    if (esElCampo && c.text?.value) return String(c.text.value)
  }
  return null
}

/**
 * Un pago que llega SIN orgId: lo ha hecho alguien desde un payment link (la
 * web de 9 Estrellas, Gestiona-lo, un WhatsApp), no desde su panel. Los pagos
 * hechos desde el panel llevan el orgId en los metadatos y van por
 * cambioDePlan(); estos se resuelven por el correo del cliente.
 */
export function pagoPorEnlace(evento: EventoStripe): PagoPorEnlace | null {
  if (evento.type !== 'checkout.session.completed') return null
  const obj = evento.data.object
  const metadatos = (obj.metadata ?? {}) as Record<string, string>
  if (metadatos.orgId) return null
  if (obj.mode !== 'subscription' || !obj.subscription) return null
  const detalles = (obj.customer_details ?? {}) as { email?: string | null; name?: string | null }
  const email = String(detalles.email ?? obj.customer_email ?? '').trim().toLowerCase()
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) return null
  return {
    email,
    nombre: detalles.name?.trim() || null,
    subscriptionId: String(obj.subscription),
    customerId: obj.customer ? String(obj.customer) : null,
    codigoAfiliado: codigoDeCampos(obj),
  }
}

/**
 * Una factura cobrada (invoice.paid): de qué suscripción es y cuánto se ha
 * cobrado SIN IGIC. La factura de una prueba es de 0 € y no cuenta.
 *
 * Desde la API 2025-03-31 la suscripción y sus metadatos van en
 * `parent.subscription_details`; antes iban en la raíz. Se miran los dos.
 */
export function facturaPagada(evento: EventoStripe):
  | { id: string; subscriptionId: string | null; customerId: string | null; orgId: string | null; baseCentimos: number }
  | null {
  if (evento.type !== 'invoice.paid') return null
  const f = evento.data.object as Record<string, unknown>
  const detalles = ((f.parent as Record<string, unknown> | undefined)?.subscription_details ?? {}) as {
    subscription?: string
    metadata?: Record<string, string>
  }
  const subscriptionId = detalles.subscription ?? (typeof f.subscription === 'string' ? f.subscription : null)
  const metadatos = detalles.metadata ?? ((f.subscription_details as { metadata?: Record<string, string> } | undefined)?.metadata ?? {})
  // Si Stripe calculó el impuesto aparte, la base es lo cobrado sin él. Si no
  // (lo normal: los precios llevan el IGIC incluido), se le quita el IGIC.
  const impuesto = Number(f.tax ?? 0)
  const sinImpuesto = Number(f.total_excluding_tax)
  const base =
    impuesto > 0
      ? Number.isFinite(sinImpuesto) ? sinImpuesto : Number(f.amount_paid ?? 0) - impuesto
      : sinIgic(Number.isFinite(sinImpuesto) ? sinImpuesto : Number(f.amount_paid ?? 0))
  return {
    id: String(f.id ?? ''),
    subscriptionId,
    customerId: f.customer ? String(f.customer) : null,
    orgId: metadatos.orgId ?? null,
    baseCentimos: Number.isFinite(base) ? Math.max(0, Math.round(base)) : 0,
  }
}

type SuscripcionStripe = {
  id: string
  status: string
  customer: string
  metadata?: Record<string, string>
  current_period_end?: number
  items?: { data?: Array<{ price?: { id?: string }; current_period_end?: number }> }
}

/** Lee la suscripción para saber qué precio se ha pagado y hasta cuándo. */
export async function leerSuscripcion(
  id: string,
): Promise<Respuesta<{ priceId: string | null; estado: string; customerId: string; hasta: Date | null }>> {
  const r = await llamar<SuscripcionStripe>(`/subscriptions/${encodeURIComponent(id)}`, null)
  if (!r.ok) return r
  const s = r.datos
  return {
    ok: true,
    datos: {
      priceId: s.items?.data?.[0]?.price?.id ?? null,
      estado: s.status,
      customerId: String(s.customer ?? ''),
      hasta: finDelPeriodo(s as unknown as Record<string, unknown>),
    },
  }
}

/**
 * Le pone a la suscripción el orgId y el plan. A partir de aquí las
 * renovaciones, los cambios y la baja llegan con orgId y los trata
 * cambioDePlan() como cualquier otra.
 */
export async function vincularSuscripcion(subscriptionId: string, orgId: string, plan: ClavePlan) {
  return llamar<{ id: string }>(
    `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    { metadata: { orgId, plan } },
    `vincular-${subscriptionId}-${orgId}`,
  )
}
