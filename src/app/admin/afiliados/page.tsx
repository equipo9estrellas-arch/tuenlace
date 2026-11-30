import Link from 'next/link'
import { codigosSinColaborador, listarAfiliados } from '@/lib/afiliados'
import { formatoEuros } from '@/lib/crm-etapas'
import { crearColaborador } from '../acciones'
import { Caja, Cifra, FECHA } from '../piezas'
import { FormularioColaborador } from './Formulario'

export const dynamic = 'force-dynamic'

export default async function PaginaColaboradores({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams
  const [lista, sinColaborador] = await Promise.all([listarAfiliados(), codigosSinColaborador()])
  const pendiente = lista.reduce((t, a) => t + a.pendienteCentimos, 0)
  const pagado = lista.reduce((t, a) => t + a.pagadoCentimos, 0)
  const clientes = lista.reduce((t, a) => t + a.clientes, 0)

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-[22px] font-bold tracking-[-0.02em]">Colaboradores</h1>
        <p className="mt-1 text-[14px] text-[var(--color-tinta-60)]">
          Cada colaborador tiene un código. El cliente lo escribe al suscribirse y, por cada cuota que
          paga, se apunta lo que le debemos al colaborador.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Cifra nombre="Les debemos" valor={formatoEuros(pendiente)} nota="Comisiones pendientes de pagar" />
        <Cifra nombre="Ya pagado" valor={formatoEuros(pagado)} />
        <Cifra nombre="Clientes traídos" valor={clientes} />
      </div>

      <Caja titulo="Colaboradores">
        {lista.length === 0 ? (
          <p className="text-[14px] text-[var(--color-tinta-60)]">Todavía no hay ninguno. Da de alta el primero abajo.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-[14px]">
              <thead>
                <tr className="border-b border-[var(--color-borde)] text-left text-[12px] font-bold uppercase tracking-wide text-[var(--color-tinta-40)]">
                  <th className="py-2 pr-3">Código</th>
                  <th className="py-2 pr-3">Colaborador</th>
                  <th className="py-2 pr-3">Se lleva</th>
                  <th className="py-2 pr-3 text-right">Clientes</th>
                  <th className="py-2 pr-3 text-right">Le debemos</th>
                  <th className="py-2 text-right">Pagado</th>
                </tr>
              </thead>
              <tbody>
                {lista.map((a) => (
                  <tr key={a.id} className="border-b border-[var(--color-borde-suave)] last:border-0">
                    <td className="py-2.5 pr-3 font-mono font-semibold">
                      <Link href={`/admin/afiliados/${a.id}`} className="text-[var(--color-azul)] no-underline">
                        {a.codigo}
                      </Link>
                      {!a.activo && <span className="ml-2 text-[11px] font-bold uppercase text-[var(--color-tinta-40)]">Desactivado</span>}
                    </td>
                    <td className="py-2.5 pr-3">{a.nombre}</td>
                    <td className="py-2.5 pr-3 text-[var(--color-tinta-60)]">
                      {a.tipo === 'FIJO' ? `${formatoEuros(a.valor)} por cuota` : `${(a.valor / 100).toLocaleString('es-ES')} %`}
                      {a.meses > 0 ? ` · ${a.meses} meses` : ' · siempre'}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {a.clientes}
                      {a.clientesPagando !== a.clientes && <span className="text-[var(--color-tinta-40)]"> ({a.clientesPagando} pagando)</span>}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">{formatoEuros(a.pendienteCentimos)}</td>
                    <td className="py-2.5 text-right tabular-nums text-[var(--color-tinta-60)]">{formatoEuros(a.pagadoCentimos)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Caja>

      <Caja titulo="Nuevo colaborador">
        {error && <p className="mb-3 text-[14px] font-semibold text-[var(--color-alerta)]">{error}</p>}
        <FormularioColaborador accion={crearColaborador} boton="Dar de alta" />
      </Caja>

      {sinColaborador.length > 0 && (
        <Caja titulo="Códigos que no existen">
          <p className="mb-2 text-[13.5px] text-[var(--color-tinta-60)]">
            Clientes que escribieron un código que no es de ningún colaborador (o lo escribieron mal en
            el payment link). Ábrelos y lígalos a mano si sabes de quién son.
          </p>
          <ul className="flex flex-col gap-1.5 text-[14px]">
            {sinColaborador.map((o) => (
              <li key={o.id}>
                <Link href={`/admin/cuentas/${o.id}`} className="font-semibold text-[var(--color-azul)] no-underline">
                  {o.nombre}
                </Link>{' '}
                escribió <span className="font-mono">{o.codigo}</span>
                {o.desde ? ` el ${FECHA.format(o.desde)}` : ''}
              </li>
            ))}
          </ul>
        </Caja>
      )}
    </div>
  )
}
