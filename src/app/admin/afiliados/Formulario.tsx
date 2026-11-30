import { CAMPO } from '../piezas'

/** El formulario de alta y edición de un colaborador. */
export function FormularioColaborador({
  accion,
  valores,
  boton,
}: {
  accion: (fd: FormData) => Promise<void>
  valores?: { codigo: string; nombre: string; email: string | null; telefono: string | null; tipo: string; valor: number; meses: number; notas: string | null }
  boton: string
}) {
  const cantidad = valores ? String(valores.valor / 100).replace('.', ',') : ''
  return (
    <form action={accion} className="grid gap-3 sm:grid-cols-2">
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Código
        <input name="codigo" required defaultValue={valores?.codigo} placeholder="ANA20" className={`${CAMPO} uppercase`} maxLength={32} />
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Nombre del colaborador
        <input name="nombre" required defaultValue={valores?.nombre} className={CAMPO} />
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Correo
        <input name="email" type="email" defaultValue={valores?.email ?? ''} className={CAMPO} />
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Teléfono
        <input name="telefono" defaultValue={valores?.telefono ?? ''} className={CAMPO} />
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Cómo cobra
        <select name="tipo" defaultValue={valores?.tipo ?? 'PORCENTAJE'} className={CAMPO}>
          <option value="PORCENTAJE">Un % de cada cuota que paga el cliente (sin IGIC)</option>
          <option value="FIJO">Un importe fijo por cada cuota pagada</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Cuánto (% o €)
        <input name="cantidad" required inputMode="decimal" defaultValue={cantidad} placeholder="20" className={CAMPO} />
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Durante cuántos meses de cada cliente
        <input name="meses" inputMode="numeric" defaultValue={valores ? String(valores.meses) : '0'} className={CAMPO} />
        <span className="font-normal text-[var(--color-tinta-40)]">0 = mientras el cliente siga pagando</span>
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Notas
        <input name="notas" defaultValue={valores?.notas ?? ''} className={CAMPO} />
      </label>
      <div className="sm:col-span-2">
        <button type="submit" className="rounded-[10px] bg-[var(--color-tinta)] px-4 py-2.5 text-[14px] font-semibold text-white">
          {boton}
        </button>
      </div>
    </form>
  )
}
