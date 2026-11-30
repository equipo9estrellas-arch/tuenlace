import Link from 'next/link'
import { notFound } from 'next/navigation'
import { detalleAfiliado } from '@/lib/afiliados'
import { formatoEuros } from '@/lib/crm-etapas'
import { planDe } from '@/lib/planes'
import { activarColaborador, editarColaborador, pagarColaborador } from '../../acciones'
import { BOTON, BOTON_PELIGRO, Caja, Cifra, FECHA } from '../../piezas'
import { FormularioColaborador } from '../Formulario'

export const dynamic = 'force-dynamic'

export default async function PaginaColaborador({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ error?: string; guardado?: string }>
}) {
  const { id } = await params
  const { error, guardado } = await searchParams
  const a = await detalleAfiliado(id)
  if (!a) notFound()

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/admin/afiliados" className="text-[13.5px] text-[var(--color-tinta-60)] no-underline">
            ← Colaboradores
          </Link>
          <h1 className="mt-1 text-[22px] font-bold tracking-[-0.02em]">
            {a.nombre} <span className="font-mono text-[var(--color-tinta-40)]">{a.codigo}</span>
          </h1>
          <p className="text-[14px] text-[var(--color-tinta-60)]">
            {a.tipo === 'FIJO' ? `${formatoEuros(a.valor)} por cada cuota pagada` : `${(a.valor / 100).toLocaleString('es-ES')} % de cada cuota pagada (sin IGIC)`}
            {a.meses > 0 ? `, los primeros ${a.meses} meses de cada cliente` : ', mientras el cliente siga pagando'}
            {a.activo ? '' : ' · DESACTIVADO: no genera comisiones nuevas y su código no se acepta'}
          </p>
        </div>
        <form action={activarColaborador.bind(null, a.id, !a.activo)}>
          <button type="submit" className={a.activo ? BOTON : BOTON_PELIGRO}>
            {a.activo ? 'Desactivar código' : 'Activar código'}
          </button>
        </form>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Cifra nombre="Le debemos" valor={formatoEuros(a.pendienteCentimos)} />
        <Cifra nombre="Ya pagado" valor={formatoEuros(a.pagadoCentimos)} />
        <Cifra nombre="Clientes" valor={a.clientes} nota={`${a.clientesPagando} pagando ahora`} />
      </div>

      {a.pendienteCentimos > 0 && (
        <Caja titulo="Pagar">
          <form action={pagarColaborador.bind(null, a.id)} className="flex flex-wrap items-center gap-3">
            <p className="text-[14px]">
              Marca como pagadas todas las comisiones pendientes ({formatoEuros(a.pendienteCentimos)}) cuando le hagas la transferencia.
            </p>
            <button type="submit" className={BOTON}>Marcar como pagado</button>
          </form>
        </Caja>
      )}

      <Caja titulo="Clientes que ha traído">
        {a.cuentas.length === 0 ? (
          <p className="text-[14px] text-[var(--color-tinta-60)]">Todavía ninguno.</p>
        ) : (
          <ul className="flex flex-col gap-1.5 text-[14px]">
            {a.cuentas.map((c) => (
              <li key={c.id} className="flex flex-wrap justify-between gap-2">
                <Link href={`/admin/cuentas/${c.id}`} className="font-semibold text-[var(--color-azul)] no-underline">
                  {c.nombre}
                </Link>
                <span className="text-[var(--color-tinta-60)]">
                  {c.plan === 'GRATIS' ? 'Sin plan' : planDe(c.plan).nombre}
                  {c.suscripcionEstado === 'trialing' ? ' · en los 14 días gratis' : ''}
                  {c.desde ? ` · desde el ${FECHA.format(c.desde)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Caja>

      <Caja titulo="Comisiones">
        {a.comisiones.length === 0 ? (
          <p className="text-[14px] text-[var(--color-tinta-60)]">Se apuntan solas cada vez que uno de sus clientes paga una cuota.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-[14px]">
              <thead>
                <tr className="border-b border-[var(--color-borde)] text-left text-[12px] font-bold uppercase tracking-wide text-[var(--color-tinta-40)]">
                  <th className="py-2 pr-3">Fecha</th>
                  <th className="py-2 pr-3">Cliente</th>
                  <th className="py-2 pr-3 text-right">Cuota sin IGIC</th>
                  <th className="py-2 pr-3 text-right">Comisión</th>
                  <th className="py-2 text-right">Estado</th>
                </tr>
              </thead>
              <tbody>
                {a.comisiones.map((c) => (
                  <tr key={c.id} className="border-b border-[var(--color-borde-suave)] last:border-0">
                    <td className="py-2 pr-3 text-[var(--color-tinta-60)]">{FECHA.format(c.creadoEn)}</td>
                    <td className="py-2 pr-3">{c.cuenta}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatoEuros(c.baseCentimos)}</td>
                    <td className="py-2 pr-3 text-right font-semibold tabular-nums">{formatoEuros(c.comisionCentimos)}</td>
                    <td className="py-2 text-right text-[13px]">
                      {c.estado === 'PAGADA' ? `Pagada${c.pagadaEn ? ` el ${FECHA.format(c.pagadaEn)}` : ''}` : 'Pendiente'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Caja>

      <Caja titulo="Editar">
        {guardado && <p className="mb-3 text-[14px] font-semibold text-[var(--color-exito)]">Guardado.</p>}
        {error && <p className="mb-3 text-[14px] font-semibold text-[var(--color-alerta)]">{error}</p>}
        <p className="mb-3 text-[13.5px] text-[var(--color-tinta-60)]">
          Cambiar el porcentaje o el importe solo afecta a las cuotas que se paguen a partir de ahora.
        </p>
        <FormularioColaborador accion={editarColaborador.bind(null, a.id)} valores={a} boton="Guardar cambios" />
      </Caja>
    </div>
  )
}
