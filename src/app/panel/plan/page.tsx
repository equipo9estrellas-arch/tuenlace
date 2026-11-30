import type { Metadata } from 'next'
import { eq } from 'drizzle-orm'
import { redirect } from 'next/navigation'
import { db, organizations, users } from '@/db'
import { MIN_CLAVE, claveCorrecta, huellaDeClave, validarClave } from '@/lib/clave'
import { exigirSesion } from '@/lib/session'
import { capacidades } from '@/lib/env'
import {
  DIAS_PRUEBA,
  ORDEN_PLANES,
  PLANES,
  limitesDe,
  planDe,
  precioEnEuros,
  type Plan,
} from '@/lib/planes'
import { IconoAviso, IconoBien, IconoPendiente } from '@/iconos'
import { BotonPlan, BotonPortal, ID_CAMPO_CODIGO } from './Botones'

export const metadata: Metadata = { title: 'Tu plan', robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'

const FECHA = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })

export default async function PaginaPlan({
  searchParams,
}: {
  searchParams: Promise<{ pago?: string; clave?: string }>
}) {
  const sesion = await exigirSesion()
  const { pago, clave: estadoClave } = await searchParams
  const [usuario] = await db
    .select({ claveHash: users.claveHash })
    .from(users)
    .where(eq(users.id, sesion.userId))
    .limit(1)
  const tieneClave = Boolean(usuario?.claveHash)

  async function cambiarClave(fd: FormData) {
    'use server'
    const s = await exigirSesion()
    // Quien ve la cuenta como superadmin no cambia la contraseña del cliente.
    if (s.suplantadoPor) redirect('/panel/plan?clave=no')
    const [u] = await db.select({ claveHash: users.claveHash }).from(users).where(eq(users.id, s.userId)).limit(1)
    const actual = String(fd.get('actual') ?? '')
    const nueva = String(fd.get('nueva') ?? '')
    if (u?.claveHash && !(await claveCorrecta(actual, u.claveHash))) redirect('/panel/plan?clave=actual')
    if (validarClave(nueva)) redirect('/panel/plan?clave=corta')
    if (nueva !== String(fd.get('repetida') ?? '')) redirect('/panel/plan?clave=distintas')
    await db.update(users).set({ claveHash: await huellaDeClave(nueva) }).where(eq(users.id, s.userId))
    redirect('/panel/plan?clave=lista')
  }

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, sesion.orgId))
    .limit(1)

  const actual = planDe(sesion.plan)
  const limites = limitesDe(sesion.plan)
  const tieneSuscripcion = Boolean(org?.stripeCustomerId)

  // Lo que se ofrece sale del plan CONTRATADO: en prueba se disfruta Esencial,
  // pero aún hay que contratarlo.
  const contratado = planDe(sesion.planContratado)
  const subidas = ORDEN_PLANES.slice(ORDEN_PLANES.indexOf(contratado.clave) + 1)
    .map((clave) => PLANES[clave])
    .filter((p) => p.disponible)

  return (
    <div className="mx-auto max-w-[760px]">
      <h1 className="text-[24px] font-bold tracking-[-0.02em]">Tu plan</h1>

      {/* El aviso de vuelta de la pasarela. Dice "estamos confirmando", no
          "ya está": quien activa el plan es el webhook, y puede tardar unos
          segundos en llegar. Prometer aquí lo que aún no ha pasado es como se
          generan los tickets de "he pagado y no me funciona". */}
      {pago === 'hecho' && contratado.precioMensualCentimos === 0 && (
        <Aviso tono="espera">
          Estamos confirmando el pago con el banco. Suele tardar unos segundos; recarga esta página
          en un momento y verás tu plan nuevo.
        </Aviso>
      )}
      {pago === 'hecho' && contratado.precioMensualCentimos > 0 && (
        <Aviso tono="bien">
          Pago confirmado. Ya tienes {actual.nombre}: lo nuevo está activo en tu página ahora mismo.
        </Aviso>
      )}
      {pago === 'cambio' && (
        <Aviso tono="espera">
          Estamos cambiando tu plan con la pasarela de pago. En unos segundos lo verás aquí; la
          diferencia de este mes se prorratea en tu próxima factura.
        </Aviso>
      )}
      {pago === 'cancelado' && (
        <Aviso tono="espera">
          No se ha cobrado nada.{' '}
          {sesion.enPrueba
            ? `Sigues en tu prueba: te quedan ${sesion.diasPrueba} ${sesion.diasPrueba === 1 ? 'día' : 'días'}.`
            : sesion.sinPlan
              ? 'Tu página sigue sin verse hasta que actives un plan.'
              : `Sigues en ${actual.nombre}.`}
        </Aviso>
      )}

      <section className="mt-5 rounded-[14px] border-2 border-[var(--color-acento)] bg-white p-5">
        <p className="text-[12.5px] font-bold uppercase tracking-wide text-[var(--color-tinta-40)]">
          Ahora mismo
        </p>
        <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-3">
          <p className="text-[26px] font-bold tracking-[-0.02em]">
            {sesion.enPrueba
              ? 'Prueba gratis'
              : sesion.sinPlan
                ? sesion.puedeProbar
                  ? 'Sin publicar'
                  : 'Sin plan'
                : sesion.enPruebaStripe
                  ? `${actual.nombre} · prueba gratis`
                  : actual.nombre}
          </p>
          <p className="text-[16px] font-semibold">
            {sesion.enPrueba
              ? `Te quedan ${sesion.diasPrueba} ${sesion.diasPrueba === 1 ? 'día' : 'días'}`
              : sesion.sinPlan
                ? 'Tu página no se ve todavía'
                : `${precioEnEuros(actual.precioMensualCentimos)} al mes, IGIC incluido`}
          </p>
        </div>

        {sesion.enPrueba && (
          <p className="mt-1.5 text-[14px] text-[var(--color-tinta-60)]">
            Durante la prueba tienes todo lo de Esencial. Si no lo activas, tu página deja de verse
            al terminar, pero no se borra nada: vuelve tal cual en cuanto lo actives.
          </p>
        )}
        {sesion.sinPlan && sesion.puedeProbar && (
          <p className="mt-1.5 text-[14px] text-[var(--color-tinta-60)]">
            Prepara tu página entera gratis, con todo. Para publicarla elige un plan: los primeros{' '}
            {DIAS_PRUEBA} días son gratis. Te pedimos la tarjeta pero no se cobra nada hasta que
            acaban, y puedes cancelar antes sin pagar.
          </p>
        )}
        {sesion.sinPlan && !sesion.puedeProbar && (
          <p className="mt-1.5 text-[14px] text-[var(--color-tinta-60)]">
            Tu plan ha terminado. Tu página, tus bloques y tus contactos siguen guardados; en
            cuanto actives un plan, tu página vuelve a verse tal cual estaba.
          </p>
        )}
        {sesion.enPruebaStripe && org?.planHasta && (
          <p className="mt-1.5 text-[14px] text-[var(--color-tinta-60)]">
            Estás en los días gratis hasta el {FECHA.format(org.planHasta)}. Ese día se hace el primer
            cobro; si cancelas antes, no se cobra nada.
          </p>
        )}
        {org?.planHasta && contratado.precioMensualCentimos > 0 && !sesion.enPruebaStripe && (
          <p className="mt-1.5 text-[14px] text-[var(--color-tinta-60)]">
            Se renueva el {FECHA.format(org.planHasta)}.
          </p>
        )}

        {!sesion.sinPlan && (
        <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-[var(--color-borde-suave)] pt-4 sm:grid-cols-4">
          <Dato nombre="Bloques" valor={limites.bloques >= 200 ? 'Sin límite' : String(limites.bloques)} />
          <Dato
            nombre="Estadísticas"
            valor={
              limites.diasDeDatos >= 365
                ? `${Math.round(limites.diasDeDatos / 30)} meses`
                : `${limites.diasDeDatos} días`
            }
          />
          <Dato nombre="Pipeline" valor={limites.pipeline ? 'Sí' : 'No'} />
          <Dato nombre="En Google" valor={limites.indexar ? 'Sí' : 'No'} />
        </dl>
        )}

        {tieneSuscripcion && (
          <div className="mt-4 border-t border-[var(--color-borde-suave)] pt-4">
            <BotonPortal />
            <p className="mt-1.5 text-[13px] text-[var(--color-tinta-40)]">
              Facturas, cambiar la tarjeta y darte de baja. Lo gestiona Stripe.
            </p>
          </div>
        )}
      </section>

      {!capacidades.pagos && (
        <Aviso tono="aviso">
          La pasarela de pago todavía no está configurada en este servidor, así que los botones de
          abajo no funcionan.
        </Aviso>
      )}

      {/* Solo lo que puede contratar desde donde está. Bajar de plan se hace en
          el portal de Stripe, no aquí. */}
      {/* Código de colaborador: solo en la primera suscripción y si no lo tiene ya. */}
      {subidas.length > 0 && !tieneSuscripcion && !org?.afiliadoCodigo && (
        <div className="mt-6 rounded-[14px] border border-[var(--color-borde)] bg-white p-4">
          <label htmlFor={ID_CAMPO_CODIGO} className="text-[14px] font-semibold">
            ¿Te ha recomendado TUENLACE alguien? <span className="font-normal text-[var(--color-tinta-40)]">(opcional)</span>
          </label>
          <input
            id={ID_CAMPO_CODIGO}
            name="codigo"
            autoComplete="off"
            autoCapitalize="characters"
            placeholder="Código de colaborador"
            maxLength={32}
            className="mt-2 w-full rounded-[10px] border border-[var(--color-borde)] px-3.5 py-2.5 text-[15px] uppercase placeholder:normal-case sm:max-w-[320px]"
          />
        </div>
      )}

      {subidas.length > 0 && (
        <div className={`mt-6 grid gap-4 ${subidas.length > 1 ? 'sm:grid-cols-2' : 'max-w-[440px]'}`}>
          {subidas.map((p) => (
            <Tarjeta
              key={p.clave}
              plan={p}
              verbo={sesion.enPrueba || sesion.sinPlan ? 'Activar' : 'Pasar a'}
              texto={sesion.sinPlan && sesion.puedeProbar ? `Publicar con ${p.nombre}: ${DIAS_PRUEBA} días gratis` : undefined}
            />
          ))}
        </div>
      )}

      <p className="mt-6 text-[13.5px] leading-[1.6] text-[var(--color-tinta-60)]">
        Los precios llevan el IGIC (7 %) incluido y se facturan desde Canarias. Puedes darte de baja cuando
        quieras: al hacerlo mantienes el plan hasta el final del periodo que ya has pagado, y
        después tu página deja de verse hasta que vuelvas a activarlo. No se borra nada.
      </p>

      <section id="acceso" className="mt-8 rounded-[14px] border border-[var(--color-borde)] bg-white p-5">
        <h2 className="text-[12.5px] font-bold uppercase tracking-wide text-[var(--color-tinta-40)]">
          Tu acceso
        </h2>
        <p className="mt-2 text-[14.5px] text-[var(--color-tinta-60)]">
          Entras con <strong className="text-[var(--color-tinta)]">{sesion.email}</strong>
          {tieneClave ? ' y tu contraseña.' : '. Todavía no tienes contraseña: créala aquí.'}
        </p>
        {estadoClave && MENSAJES_CLAVE[estadoClave] && (
          <p
            className={`mt-3 text-[14px] font-medium ${
              estadoClave === 'lista' ? 'text-[var(--color-exito)]' : 'text-[var(--color-alerta)]'
            }`}
          >
            {MENSAJES_CLAVE[estadoClave]}
          </p>
        )}
        <form action={cambiarClave} className="mt-4 grid gap-2 sm:grid-cols-3">
          {tieneClave && (
            <input
              name="actual"
              type="password"
              required
              autoComplete="current-password"
              placeholder="Contraseña actual"
              aria-label="Contraseña actual"
              className="rounded-[10px] border border-[var(--color-borde)] px-3 py-2.5 text-[14.5px]"
            />
          )}
          <input
            name="nueva"
            type="password"
            required
            minLength={MIN_CLAVE}
            autoComplete="new-password"
            placeholder="Contraseña nueva"
            aria-label="Contraseña nueva"
            className="rounded-[10px] border border-[var(--color-borde)] px-3 py-2.5 text-[14.5px]"
          />
          <input
            name="repetida"
            type="password"
            required
            minLength={MIN_CLAVE}
            autoComplete="new-password"
            placeholder="Repítela"
            aria-label="Repite la contraseña"
            className="rounded-[10px] border border-[var(--color-borde)] px-3 py-2.5 text-[14.5px]"
          />
          <button
            type="submit"
            className="rounded-[10px] bg-[var(--color-tinta)] px-4 py-2.5 text-[14.5px] font-semibold text-white sm:col-span-3 sm:justify-self-start"
          >
            {tieneClave ? 'Cambiar contraseña' : 'Crear contraseña'}
          </button>
        </form>
      </section>
    </div>
  )
}

const MENSAJES_CLAVE: Record<string, string> = {
  lista: 'Contraseña guardada.',
  actual: 'La contraseña actual no es correcta.',
  corta: `La contraseña nueva tiene que tener al menos ${MIN_CLAVE} caracteres.`,
  distintas: 'Las dos contraseñas nuevas no coinciden.',
  no: 'Desde una sesión de superadmin no se cambia la contraseña del cliente.',
}

function Tarjeta({ plan, verbo, texto }: { plan: Plan; verbo: string; texto?: string }) {
  return (
    <section className="flex flex-col rounded-[14px] border border-[var(--color-borde)] bg-white p-5">
      <h2 className="text-[17px] font-bold">{plan.nombre}</h2>
      <p className="mt-1.5">
        <span className="text-[26px] font-bold tracking-[-0.02em]">
          {precioEnEuros(plan.precioMensualCentimos)}
        </span>
        <span className="ml-1 text-[14px] text-[var(--color-tinta-40)]">al mes, IGIC incluido</span>
      </p>
      <p className="mt-1 text-[13.5px] text-[var(--color-tinta-40)]">{plan.paraQuien}</p>

      <ul className="mt-4 flex flex-1 flex-col gap-2 text-[14.5px]">
        {plan.incluye.map((linea) => (
          <li key={linea} className="flex gap-2">
            <span className="mt-[2px] shrink-0 text-[var(--color-exito)]">
              <IconoBien tam={15} />
            </span>
            <span className="text-[var(--color-tinta-80)]">{linea}</span>
          </li>
        ))}
      </ul>

      <BotonPlan plan={plan.clave} nombre={plan.nombre} verbo={verbo} texto={texto} />
    </section>
  )
}

function Dato({ nombre, valor }: { nombre: string; valor: string }) {
  return (
    <div>
      <dt className="text-[12px] font-medium uppercase tracking-wide text-[var(--color-tinta-40)]">
        {nombre}
      </dt>
      <dd className="mt-0.5 text-[16px] font-bold">{valor}</dd>
    </div>
  )
}

function Aviso({ tono, children }: { tono: 'bien' | 'aviso' | 'espera'; children: React.ReactNode }) {
  const estilo =
    tono === 'bien'
      ? 'border-[var(--color-exito)] bg-[#F1FAF4]'
      : tono === 'aviso'
        ? 'border-[var(--color-alerta)] bg-[#FDF3F2]'
        : 'border-[var(--color-borde)] bg-[var(--color-borde-suave)]/40'

  return (
    <div className={`mt-5 flex gap-3 rounded-[14px] border-2 p-4 ${estilo}`}>
      <span className="mt-[1px] shrink-0">
        {tono === 'bien' ? (
          <IconoBien tam={18} />
        ) : tono === 'aviso' ? (
          <IconoAviso tam={18} />
        ) : (
          <IconoPendiente tam={18} />
        )}
      </span>
      <p className="text-[14.5px] leading-[1.55]">{children}</p>
    </div>
  )
}
