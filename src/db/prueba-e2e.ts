/**
 * Prueba de extremo a extremo del flujo completo, sin navegador.
 *
 *   npx tsx src/db/prueba-e2e.ts
 *
 * Recorre exactamente el mismo código que el producto: onboarding →
 * generación de textos → enlace mágico → verificación → publicación.
 * Si esto pasa, el camino crítico funciona.
 */

import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db, blocks, loginTokens, organizations, pages, pool, users } from './index'
import {
  solicitarAcceso,
  verificarToken,
  asegurarOrganizacion,
  entrarConClave,
  solicitarCambioDeClave,
  enlaceDeClaveValido,
  cambiarClaveConEnlace,
} from '@/lib/auth'
import { claveCorrecta, huellaDeClave } from '@/lib/clave'
import { dentroDelPlan, huecosDePaginas } from '@/lib/paginas'
import { publicarDesdeOnboarding } from '@/lib/publicar'
import { textosPorReglas } from '@/onboarding/copy'
import { generarPagina } from '@/onboarding/generador'
import { OBJETIVOS, camposQueFaltan } from '@/onboarding/definicion'
import {
  CAMPOS_POR_TIPO,
  conservarInternos,
  leerRuta,
  normalizarConfig,
  recalcularPrioridades,
} from '@/bloques/campos'
import { createToken, sha256 } from '@/lib/ids-y-hash'
import { validarSlug } from '@/lib/slug'
import {
  DIAS_PRUEBA,
  PLANES,
  PLANES_A_LA_VENTA,
  aplicarPlanAAjustes,
  diasDePrueba,
  limitesDe,
  planEfectivo,
  precioEnEuros,
  siguientePlan,
  validarAjustes,
} from '@/lib/planes'
import { cambioDePlan, firmaValida, pagoPorEnlace, planDePrecio } from '@/lib/stripe'
import { activarPagoPorEnlace } from '@/lib/pago-por-enlace'
import { env as entorno } from '@/lib/env'
import { memberships } from './index'
import { createHmac } from 'node:crypto'

/** Igual que lo que hace Stripe al firmar: HMAC-SHA256 en hexadecimal. */
function createHmacHex(secreto: string, dato: string): string {
  return createHmac('sha256', secreto).update(dato, 'utf8').digest('hex')
}
import {
  ANCHOS,
  BOTONES,
  ESTILOS_BOTON,
  FONDOS,
  FUENTES,
  PRESETS,
  SEPARACIONES,
  TAMANOS_TEXTO,
  normalizarTema,
  textoSobre,
} from '@/bloques/tema'
import { CLAVES_ICONO } from '@/iconos/botones'
import { detectarOrigen, esBot, redDeLaApp } from '@/lib/analitica'
import { archivoIcs, diasReservables, enlaceGoogleCalendar, huecosDelDia, instanteLocal } from '@/bloques/reservas'
import { contextoReserva, reservar } from '@/lib/reservas'
import {
  asignarAfiliado,
  calcularComision,
  crearAfiliado,
  dentroDelPlazo,
  editarAfiliado,
  listarAfiliados,
  marcarPagadas,
  normalizarCodigo,
  registrarComision,
} from '@/lib/afiliados'
import { facturaPagada } from '@/lib/stripe'
import { afiliados as tablaAfiliados, comisiones as tablaComisiones } from './index'
import { citas as tablaCitas, conversions as tablaConversiones, leads as tablaLeads } from './index'
import type { ConfigReserva } from '@/bloques/tipos'
import { diaLocal } from '@/lib/crypto'
import { escaparHtml } from '@/lib/mail'
import { tieneContenido } from '@/bloques/Render'
import { TIPOS_IMAGEN, firmarPeticion, formatoReal, hostDeR2 } from '@/lib/r2'
import { ICONO_BLOQUE, ICONO_CATEGORIA, LOGO_RED } from '@/iconos/mapas'
import { TIPOS_BLOQUE } from '@/bloques/registro'
import { estadoAhora, leerTramos, reconocerVideo } from '@/bloques/medios'
import { aplicarPlanABloque, ventanaDe } from '@/bloques/campos'
import {
  aplicarPlanATema as aplicarPlanATemaTest,
  atributosTema as atributosTemaTest,
  contraste as contrasteTest,
  normalizarTema as normalizarTemaTest,
} from '@/bloques/tema'
import { NOMBRES_REDES } from '@/bloques/tipos'
import { CATEGORIAS } from '@/onboarding/definicion'

let fallos = 0
let pasos = 0

/** Lee un fichero del proyecto, con la ruta relativa a src/. */
async function leerFuente(ruta: string): Promise<string> {
  const fs = await import('node:fs/promises')
  return fs.readFile(new URL(`../${ruta}`, import.meta.url), 'utf8')
}

/** Todos los .ts y .tsx bajo src/, en rutas relativas a src/. */
async function ficherosDeCodigo(): Promise<string[]> {
  const fs = await import('node:fs/promises')
  const raiz = new URL('../', import.meta.url)
  const salida: string[] = []
  async function recorrer(prefijo: string) {
    const dir = new URL(prefijo, raiz)
    for (const entrada of await fs.readdir(dir, { withFileTypes: true })) {
      if (entrada.isDirectory()) await recorrer(`${prefijo}${entrada.name}/`)
      else if (/\.tsx?$/.test(entrada.name)) salida.push(`${prefijo}${entrada.name}`)
    }
  }
  await recorrer('')
  return salida
}

function comprobar(descripcion: string, condicion: boolean, detalle?: string) {
  pasos++
  if (condicion) {
    console.log(`  ✓ ${descripcion}`)
  } else {
    fallos++
    console.log(`  ✗ ${descripcion}${detalle ? ` — ${detalle}` : ''}`)
  }
}

async function main() {
  const sufijo = Math.random().toString(36).slice(2, 7)
  const slug = `peluqueria-marta-${sufijo}`
  const email = `prueba-${sufijo}@ejemplo.test`

  console.log('\n━━━ 1. Validación de slugs ━━━')
  comprobar('acepta un slug normal', validarSlug('mipeluqueria').valido)
  comprobar('normaliza acentos', validarSlug('Peluquería Marta').valido)
  comprobar(
    'convierte "Peluquería Marta" en "peluqueria-marta"',
    (validarSlug('Peluquería Marta') as { slug: string }).slug === 'peluqueria-marta',
  )
  comprobar('rechaza palabras reservadas', !validarSlug('panel').valido)
  comprobar('rechaza slugs muy cortos', !validarSlug('ab').valido)

  console.log('\n━━━ 2. Generación de textos por reglas ━━━')
  const textos = textosPorReglas(
    slug,
    'local',
    'Peluquería de barrio en La Laguna, especialistas en color y mechas',
    ['whatsapp', 'cita', 'ubicacion'],
  )
  comprobar('genera un titular', textos.titulo.length > 0, textos.titulo)
  comprobar('genera una descripción', textos.descripcion.length > 0)
  comprobar('usa "Pedir cita" y no "Reservar mesa"', textos.botones.cita === 'Pedir cita')

  const textosResto = textosPorReglas(slug, 'restaurante', 'Cocina canaria en Santa Cruz', [
    'cita',
    'catalogo',
  ])
  comprobar('en restaurante dice "Reservar mesa"', textosResto.botones.cita === 'Reservar mesa')
  comprobar('en restaurante dice "Ver la carta"', textosResto.botones.catalogo === 'Ver la carta')

  console.log('\n━━━ 3. El motor de generación: la jerarquía de conversión ━━━')
  const generada = generarPagina(
    {
      slug,
      categoria: 'local',
      descripcionNegocio: 'Peluquería de barrio en La Laguna',
      objetivos: ['whatsapp', 'cita', 'ubicacion'],
      canales: ['instagram', 'qr'],
      datos: {
        telefonoWhatsapp: '612345678',
        urlReservas: 'booksy.com/marta',
        direccion: 'Calle Herradores 12, La Laguna',
      },
    },
    textos,
  )

  const cabecera = generada.bloques[0]
  comprobar('la cabecera va primero', cabecera?.tipo === 'TEXTO')

  const primerCta = generada.bloques.find((b) => b.prioridad === 1)
  comprobar(
    'el primer objetivo elegido es el CTA principal (prioridad 1)',
    primerCta?.tipo === 'WHATSAPP',
    `era ${primerCta?.tipo}`,
  )

  const secundarios = generada.bloques.filter((b) => b.prioridad === 2)
  comprobar('los otros dos objetivos son secundarios', secundarios.length === 2)

  const wa = generada.bloques.find((b) => b.tipo === 'WHATSAPP')
  comprobar(
    'el teléfono español se normaliza con prefijo 34',
    (wa?.config.telefono as string) === '34612345678',
    String(wa?.config.telefono),
  )
  // Con un botón "Pedir cita" propio, el WhatsApp genérico NO debe repetir esa
  // intención: serían dos botones que abren la misma conversación.
  comprobar(
    'el WhatsApp genérico no duplica la intención del botón de cita',
    !String(wa?.config.mensaje).toLowerCase().includes('cita'),
    String(wa?.config.mensaje),
  )
  const soloWhatsapp = generarPagina(
    {
      slug: `${slug}-wa`,
      categoria: 'restaurante',
      descripcionNegocio: 'Bar sin reservas',
      objetivos: ['whatsapp'],
      canales: [],
      datos: { telefonoWhatsapp: '612345678' },
    },
    textos,
  )
  comprobar(
    'un restaurante sin botón de reserva sí pretecleaba "reservar mesa"',
    String(soloWhatsapp.bloques.find((b) => b.tipo === 'WHATSAPP')?.config.mensaje)
      .toLowerCase()
      .includes('reservar mesa'),
  )

  const enlaceCita = generada.bloques.find((b) => b.tipo === 'ENLACE')
  comprobar(
    'la URL sin protocolo se completa con https',
    String(enlaceCita?.config.url).startsWith('https://'),
    String(enlaceCita?.config.url),
  )

  console.log('\n━━━ 4. El orden elegido cambia la página ━━━')
  const alReves = generarPagina(
    {
      slug: `${slug}-2`,
      categoria: 'local',
      descripcionNegocio: 'Peluquería de barrio',
      objetivos: ['ubicacion', 'whatsapp'],
      canales: [],
      datos: { telefonoWhatsapp: '612345678', direccion: 'Calle Herradores 12' },
    },
    textos,
  )
  const ctaAlReves = alReves.bloques.find((b) => b.prioridad === 1)
  comprobar(
    'si el usuario pone Ubicación primero, el CTA principal es Ubicación',
    ctaAlReves?.tipo === 'UBICACION',
    `era ${ctaAlReves?.tipo}`,
  )

  console.log('\n━━━ 5. Datos incompletos generan avisos, no errores ━━━')
  const incompleta = generarPagina(
    {
      slug: `${slug}-3`,
      categoria: 'local',
      descripcionNegocio: 'Sin datos',
      objetivos: ['whatsapp', 'cita'],
      canales: ['ads'],
      datos: {},
    },
    textos,
  )
  comprobar('no revienta sin datos', incompleta.bloques.length >= 1)
  comprobar('avisa de lo que falta', incompleta.pendientes.length >= 2)
  comprobar(
    'quien marca "anuncios" recibe el aviso del píxel',
    incompleta.pendientes.some((p) => p.toLowerCase().includes('píxel')),
  )

  console.log('\n━━━ 5b. NINGÚN objetivo elegido puede desaparecer ━━━')
  //
  // El fallo que nos comió el primer test real: el usuario elegía tres
  // objetivos y en la página salía uno. Dos causas, las dos cubiertas aquí.
  //
  // Causa A · la pantalla 6 dejaba pasar un enlace vacío y el generador,
  //           al no encontrarlo, borraba el objetivo entero sin avisar.
  // Causa B · la pantalla 3 llegaba con tres objetivos premarcados y el cupo
  //           lleno, así que pulsar los que querías los DESmarcaba.
  //
  // La regla, y esta prueba la vigila: TODO objetivo elegido produce un botón,
  // o el onboarding no te deja publicar.

  const sinEnlaces = generarPagina(
    {
      slug: `${slug}-4`,
      categoria: 'local',
      descripcionNegocio: 'Peluquería sin sistema de reservas',
      objetivos: ['whatsapp', 'cita', 'ubicacion'],
      canales: [],
      datos: {
        telefonoWhatsapp: '612345678',
        direccion: 'Calle Herradores 12, La Laguna',
        // urlReservas a propósito vacío: es el caso de Diego.
      },
    },
    textos,
  )
  const accionables = sinEnlaces.bloques.filter((b) => b.tipo !== 'TEXTO')
  comprobar(
    'tres objetivos elegidos → tres botones, aunque falte el enlace de reservas',
    accionables.length === 3,
    `salieron ${accionables.length}: ${accionables.map((b) => b.tipo).join(', ')}`,
  )
  const citaPorRespaldo = sinEnlaces.bloques.find(
    (b) => (b.config as { objetivo?: string }).objetivo === 'cita',
  )
  comprobar(
    'el botón de cita existe y sale por WhatsApp',
    citaPorRespaldo?.tipo === 'WHATSAPP',
    `era ${citaPorRespaldo?.tipo ?? 'ninguno'}`,
  )
  comprobar(
    'su mensaje pretecleado habla de pedir cita',
    String(citaPorRespaldo?.config.mensaje).toLowerCase().includes('cita'),
    String(citaPorRespaldo?.config.mensaje),
  )
  comprobar(
    'el respaldo conserva la prioridad de la posición elegida (2.º → prioridad 2)',
    citaPorRespaldo?.prioridad === 2,
    String(citaPorRespaldo?.prioridad),
  )
  comprobar(
    'se avisa de cómo arreglarlo',
    sinEnlaces.pendientes.some((p) => p.toLowerCase().includes('reservas')),
    sinEnlaces.pendientes.join(' · '),
  )

  // Respaldo por teléfono cuando no hay WhatsApp.
  const porTelefono = generarPagina(
    {
      slug: `${slug}-5`,
      categoria: 'restaurante',
      descripcionNegocio: 'Bar de barrio sin web',
      objetivos: ['catalogo', 'llamar'],
      canales: [],
      datos: { telefono: '922334455' },
    },
    textos,
  )
  const catalogoPorTelefono = porTelefono.bloques.find(
    (b) => (b.config as { objetivo?: string }).objetivo === 'catalogo',
  )
  comprobar(
    'sin WhatsApp, el botón de carta cae al teléfono',
    catalogoPorTelefono?.tipo === 'LLAMAR',
    `era ${catalogoPorTelefono?.tipo ?? 'ninguno'}`,
  )
  comprobar(
    'y el texto no miente al visitante: no dice "Ver la carta"',
    !String(catalogoPorTelefono?.config.texto).toLowerCase().includes('ver la carta'),
    String(catalogoPorTelefono?.config.texto),
  )

  // Nunca dos formularios en la misma página.
  const dosFormularios = generarPagina(
    {
      slug: `${slug}-6`,
      categoria: 'marca',
      descripcionNegocio: 'Creadora sin teléfono público',
      objetivos: ['cita', 'datos'],
      canales: [],
      datos: { emailAvisos: 'hola@ejemplo.test' },
    },
    textos,
  )
  comprobar(
    'no se generan dos formularios en la misma página',
    dosFormularios.bloques.filter((b) => b.tipo === 'FORMULARIO').length === 1,
  )

  console.log('\n━━━ 5c. La pantalla 6 pide exactamente lo que el generador necesita ━━━')
  comprobar(
    'sin ningún canal de contacto, el enlace de reservas deja de ser opcional',
    camposQueFaltan(['cita'], {}).some((c) => c.clave === 'urlReservas'),
  )
  comprobar(
    'con WhatsApp escrito, el enlace de reservas vuelve a ser opcional',
    !camposQueFaltan(['whatsapp', 'cita'], { telefonoWhatsapp: '612345678' }).some(
      (c) => c.clave === 'urlReservas',
    ),
  )
  comprobar(
    'quien elige "Seguirme en redes" tiene que dar al menos una red',
    camposQueFaltan(['redes'], {}).length > 0,
  )
  comprobar(
    'con Instagram basta: TikTok no se exige',
    camposQueFaltan(['redes'], { instagram: 'nuevepuntoestrellas' }).length === 0,
  )
  comprobar(
    'nada de lo que la pantalla 6 deja pasar hace desaparecer un objetivo',
    (() => {
      // Para cada objetivo, unos datos que la pantalla 6 aceptaría como
      // completos tienen que producir su bloque. Sin excepciones.
      const minimos: Record<string, Record<string, string>> = {
        whatsapp: { telefonoWhatsapp: '612345678' },
        llamar: { telefono: '612345678' },
        ubicacion: { direccion: 'Calle Herradores 12' },
        datos: { emailAvisos: 'hola@ejemplo.test' },
        redes: { instagram: 'nueve' },
        cita: { urlReservas: 'booksy.com/x' },
        catalogo: { urlCatalogo: 'ejemplo.test/carta' },
        comprar: { urlTienda: 'ejemplo.test/tienda' },
      }
      return OBJETIVOS.every((o) => {
        const datos = minimos[o.clave]
        if (camposQueFaltan([o.clave], datos).length > 0) return false
        const pagina = generarPagina(
          {
            slug: `${slug}-${o.clave}`,
            categoria: 'local',
            descripcionNegocio: 'Prueba',
            objetivos: [o.clave],
            canales: [],
            datos,
          },
          textos,
        )
        return pagina.bloques.some((b) => b.tipo !== 'TEXTO')
      })
    })(),
  )

  console.log('\n━━━ 6. Enlace mágico y publicación (contra la base de datos) ━━━')
  const solicitud = await solicitarAcceso(email, {
    slug,
    titulo: textos.titulo,
    categoria: 'local',
    sector: null,
    descripcionNegocio: 'Peluquería de barrio en La Laguna',
    objetivos: ['whatsapp', 'cita', 'ubicacion'],
    canales: ['instagram', 'qr'],
    datos: {
      telefonoWhatsapp: '612345678',
      urlReservas: 'booksy.com/marta',
      direccion: 'Calle Herradores 12, La Laguna',
      __descripcion: textos.descripcion,
      __botones: JSON.stringify(textos.botones),
    },
    claveHash: await huellaDeClave('clave-del-alta-1'),
  })
  comprobar('se solicita el acceso sin error', solicitud.ok, solicitud.error)

  const [usuario] = await db.select().from(users).where(eq(users.email, email)).limit(1)
  comprobar('se crea el usuario', Boolean(usuario))

  // En producción el token solo existe en el correo. Aquí generamos uno
  // equivalente para poder verificar el resto del camino.
  const tokenClaro = createToken()
  const [tokenFila] = await db.select().from(loginTokens).where(eq(loginTokens.userId, usuario.id)).limit(1)
  await db
    .update(loginTokens)
    .set({ tokenHash: sha256(tokenClaro) })
    .where(eq(loginTokens.id, tokenFila.id))

  const verificado = await verificarToken(tokenClaro)
  comprobar('el token se verifica', verificado.ok)
  comprobar('el token trae el contexto del onboarding', verificado.ok && verificado.contexto !== null)

  const reuso = await verificarToken(tokenClaro)
  comprobar('el token NO se puede reutilizar', !reuso.ok)

  // ── Contraseña ─────────────────────────────────────────────────────────
  comprobar('la huella de la contraseña no es la contraseña', !(await huellaDeClave('x12345678')).includes('x12345678'))
  comprobar(
    'una huella acepta su contraseña y rechaza otra',
    (await claveCorrecta('x12345678', await huellaDeClave('x12345678'))) &&
      !(await claveCorrecta('x12345679', await huellaDeClave('x12345678'))),
  )
  comprobar('al confirmar el correo queda la contraseña del alta', (await entrarConClave(email, 'clave-del-alta-1')).ok)
  comprobar('con otra contraseña no se entra', !(await entrarConClave(email, 'otra-cosa-123')).ok)
  comprobar('un correo sin cuenta no entra (y responde igual)', !(await entrarConClave('nadie-' + email, 'clave-del-alta-1')).ok)
  comprobar('el contexto que se devuelve no lleva la huella', verificado.ok && !verificado.contexto?.claveHash)

  // Darse de alta otra vez con el mismo correo NO cambia la contraseña de la
  // cuenta: si no, se podría robar una cuenta ajena.
  await solicitarAcceso(email, { ...(verificado.ok ? verificado.contexto! : ({} as never)), claveHash: await huellaDeClave('clave-del-ladron') })
  const tokenLadron = createToken()
  const [filaLadron] = await db
    .select()
    .from(loginTokens)
    .where(and(eq(loginTokens.userId, usuario.id), isNull(loginTokens.usadoEn)))
    .limit(1)
  await db.update(loginTokens).set({ tokenHash: sha256(tokenLadron) }).where(eq(loginTokens.id, filaLadron.id))
  await verificarToken(tokenLadron)
  comprobar(
    'un segundo alta con el mismo correo no pisa la contraseña',
    (await entrarConClave(email, 'clave-del-alta-1')).ok && !(await entrarConClave(email, 'clave-del-ladron')).ok,
  )

  // Recuperar: el enlace no se gasta al abrirlo, sí al guardar.
  await solicitarCambioDeClave(email)
  const tokenClave = createToken()
  const [filaClave] = await db
    .select()
    .from(loginTokens)
    .where(and(eq(loginTokens.userId, usuario.id), isNull(loginTokens.usadoEn)))
    .limit(1)
  await db.update(loginTokens).set({ tokenHash: sha256(tokenClave) }).where(eq(loginTokens.id, filaClave.id))
  comprobar('el enlace de contraseña vale', await enlaceDeClaveValido(tokenClave))
  comprobar('abrirlo dos veces no lo gasta', await enlaceDeClaveValido(tokenClave))
  comprobar('el enlace de contraseña no sirve para entrar sin más', !(await verificarToken(tokenClave)).ok)
  comprobar('con el enlace se guarda la nueva', (await cambiarClaveConEnlace(tokenClave, await huellaDeClave('clave-nueva-22'))).ok)
  comprobar('y se entra con la nueva', (await entrarConClave(email, 'clave-nueva-22')).ok)
  comprobar('el enlace de contraseña es de un solo uso', !(await cambiarClaveConEnlace(tokenClave, await huellaDeClave('otra-mas-333'))).ok)
  comprobar('pedirlo para un correo sin cuenta no falla ni crea nada', (await solicitarCambioDeClave('nadie-' + email)).ok)

  if (!verificado.ok || !verificado.contexto) throw new Error('Sin contexto, no se puede seguir')

  const orgId = await asegurarOrganizacion(verificado.userId, verificado.contexto.titulo)
  comprobar('se crea la organización', Boolean(orgId))

  const publicada = await publicarDesdeOnboarding(orgId, verificado.contexto)
  comprobar('la página se publica', publicada.slug === slug, publicada.slug)
  comprobar('se insertan los bloques', publicada.bloques >= 4, String(publicada.bloques))

  const [enBase] = await db.select().from(pages).where(eq(pages.slug, slug)).limit(1)
  comprobar('la página está en la base de datos', Boolean(enBase))
  comprobar('está publicada', enBase?.estado === 'PUBLICADA')
  comprobar('NO es indexable al nacer', enBase?.ajustes.indexable === false)
  comprobar('muestra la marca', enBase?.ajustes.mostrarMarca === true)
  const [orgNueva] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1)
  comprobar('la cuenta nueva ya no trae prueba al darse de alta', orgNueva?.pruebaHasta === null)
  comprobar(
    'y sin pagar no publica: su plan efectivo es «sin plan»',
    planEfectivo(orgNueva!.plan, orgNueva!.pruebaHasta) === 'GRATIS',
  )
  comprobar('la prueba de Stripe al publicar es de 14 días', DIAS_PRUEBA === 14)

  const bloquesEnBase = await db.select().from(blocks).where(eq(blocks.pageId, enBase.id))
  comprobar('los bloques se guardan', bloquesEnBase.length === publicada.bloques)
  const ctaGuardado = bloquesEnBase.find((b) => b.prioridad === 1)
  comprobar('la prioridad del CTA persiste', ctaGuardado?.tipo === 'WHATSAPP')

  console.log('\n━━━ 7. Aislamiento entre inquilinos ━━━')
  const otras = await db
    .select()
    .from(pages)
    .where(and(eq(pages.orgId, orgId), eq(pages.slug, slug)))
  comprobar('la consulta por orgId devuelve solo lo de esa organización', otras.length === 1)

  console.log('\n━━━ 8. El editor del panel ━━━')

  // La jerarquía no se edita: se deduce del orden. Es la misma promesa del
  // producto que aplica el generador, así que se comprueba igual de fuerte.
  const prio = recalcularPrioridades([
    { tipo: 'WHATSAPP', activo: true },
    { tipo: 'TEXTO', activo: true },
    { tipo: 'LLAMAR', activo: true },
    { tipo: 'UBICACION', activo: true },
    { tipo: 'ENLACE', activo: true },
    { tipo: 'REDES', activo: true },
  ])
  comprobar(
    'el primer bloque de conversión es el principal',
    prio[0] === 1,
    String(prio[0]),
  )
  comprobar('texto y redes nunca compiten con un botón', prio[1] === 3 && prio[5] === 3)
  comprobar('el segundo y el tercero son secundarios', prio[2] === 2 && prio[3] === 2)
  comprobar('a partir del cuarto, normales', prio[4] === 3)

  const prioApagado = recalcularPrioridades([
    { tipo: 'WHATSAPP', activo: false },
    { tipo: 'LLAMAR', activo: true },
  ])
  comprobar(
    'un bloque oculto no se lleva la prioridad principal',
    prioApagado[0] === 3 && prioApagado[1] === 1,
  )

  // Normalización: lo que el editor acepta tiene que quedar utilizable.
  const waEditor = normalizarConfig('WHATSAPP', {
    texto: 'Escríbenos',
    telefono: '612 34 56 78',
    mensaje: 'Hola',
  })
  comprobar(
    'el editor normaliza el teléfono igual que el onboarding',
    waEditor.ok && waEditor.config.telefono === '34612345678',
    waEditor.ok ? String(waEditor.config.telefono) : waEditor.error,
  )

  const enlace = normalizarConfig('ENLACE', { texto: 'Ver carta', url: 'ejemplo.test/carta' })
  comprobar(
    'el editor completa el https que falta',
    enlace.ok && String(enlace.config.url).startsWith('https://'),
  )

  comprobar(
    'rechaza un enlace que no lo es',
    normalizarConfig('ENLACE', { texto: 'Ver', url: 'no es una url' }).ok === false,
  )
  comprobar(
    'exige el texto del botón',
    normalizarConfig('LLAMAR', { texto: '', telefono: '612345678' }).ok === false,
  )
  comprobar(
    'un bloque de redes vacío no se guarda',
    normalizarConfig('REDES', {}).ok === false,
  )
  comprobar(
    'con una red basta',
    normalizarConfig('REDES', { 'redes.instagram': '@nueveestrellas' }).ok === true,
  )
  const redes = normalizarConfig('REDES', { 'redes.instagram': '@nueveestrellas' })
  comprobar(
    'la arroba se quita al guardar',
    redes.ok && (redes.config.redes as Record<string, string>).instagram === 'nueveestrellas',
  )
  comprobar(
    'un bloque de texto sin título ni texto no se guarda',
    normalizarConfig('TEXTO', { titulo: '', texto: '' }).ok === false,
  )

  // Los campos internos no se pierden al editar: si se perdieran, la cabecera
  // dejaría de serlo y el bloque perdería la atribución de su objetivo.
  const conservados = conservarInternos(
    { esCabecera: true, objetivo: 'cita', campos: ['nombre'], texto: 'viejo' },
    { texto: 'nuevo' },
  )
  comprobar(
    'editar un bloque no le quita sus campos internos',
    conservados.esCabecera === true &&
      conservados.objetivo === 'cita' &&
      Array.isArray(conservados.campos) &&
      conservados.texto === 'nuevo',
  )

  // Y el cierre del círculo: todo bloque que el generador produce tiene que
  // poder abrirse en el editor y volver a guardarse sin perder nada.
  comprobar(
    'todo bloque generado se puede reeditar sin romperse',
    generada.bloques.every((b) => {
      const valores: Record<string, string> = {}
      for (const campo of CAMPOS_POR_TIPO[b.tipo]) {
        valores[campo.ruta] = leerRuta(b.config, campo.ruta)
      }
      const r = normalizarConfig(b.tipo, valores)
      if (!r.ok) return false
      const final = conservarInternos(b.config, r.config)
      // La cabecera es el único bloque sin campos obligatorios; el resto tiene
      // que conservar su texto.
      return b.config.esCabecera ? true : Boolean(final.texto ?? final.url ?? final.redes)
    }),
  )


  // ── 9 · Marca, tema y almacenamiento ──────────────────────────────────────
  //
  // Lo que se rediseñó: el tema pasó de 4 campos a 6 y cambiaron los valores
  // de `fuente`. En producción hay páginas guardadas con los antiguos. Si el
  // normalizador se rompe, esas páginas se quedan sin paleta y sin que nadie
  // vea un error en ningún log.
  console.log('\n9 · Marca, tema y almacenamiento')

  const temaAntiguo = normalizarTema({
    preset: 'calido',
    acento: '#C2410C',
    fuente: 'serif',
    botones: 'redondeados',
  })
  comprobar(
    'un tema guardado antes del rediseño se sigue leyendo',
    temaAntiguo.preset === 'calido' &&
      temaAntiguo.fuente === 'clasica' &&
      temaAntiguo.fondo === 'sutil' &&
      temaAntiguo.avatarForma === 'circulo',
    JSON.stringify(temaAntiguo),
  )

  comprobar(
    'las fuentes antiguas se traducen a las nuevas',
    normalizarTema({ fuente: 'sistema' }).fuente === 'moderna' &&
      normalizarTema({ fuente: 'grotesca' }).fuente === 'moderna',
  )

  const temaBasura = normalizarTema({
    preset: 'arcoiris',
    acento: 'javascript:alert(1)',
    fuente: 'comic',
    botones: 'triangulares',
    fondo: '../../etc/passwd',
  })
  comprobar(
    'un tema con valores inventados cae en los valores por defecto',
    temaBasura.preset === 'claro' &&
      temaBasura.acento === '#FF5D2E' &&
      temaBasura.fuente === 'moderna' &&
      temaBasura.botones === 'redondeados',
    JSON.stringify(temaBasura),
  )

  comprobar('normalizarTema aguanta null', normalizarTema(null).preset === 'claro')

  // Contraste del botón principal: es el único sitio donde un color mal
  // elegido deja el texto ilegible al sol, que es donde se usa esto.
  comprobar(
    'el texto del botón principal se adapta al color elegido',
    textoSobre('#14120F') === '#ffffff' &&
      textoSobre('#FFE066') === '#14120f' &&
      textoSobre('#FF5D2E') === '#ffffff',
    `${textoSobre('#14120F')} / ${textoSobre('#FFE066')} / ${textoSobre('#FF5D2E')}`,
  )

  // Todas las opciones que ofrece el editor tienen que existir en el CSS.
  // Si no, el cliente elige algo que no cambia nada y cree que está roto.
  const css = await leerFuente('app/globals.css')
  const faltanPresets = PRESETS.filter(
    (p) => p.clave !== 'claro' && !css.includes(`data-preset='${p.clave}'`),
  ).map((p) => p.clave)
  comprobar(
    'todas las paletas del editor están definidas en el CSS',
    faltanPresets.length === 0,
    faltanPresets.join(', '),
  )
  comprobar(
    'todas las tipografías del editor están definidas en el CSS',
    FUENTES.every((f) => css.includes(`data-fuente='${f.clave}'`)),
  )
  comprobar(
    'todas las formas de botón del editor existen en el CSS',
    BOTONES.every((b) => b.clave === 'redondeados' || css.includes(`data-botones='${b.clave}'`)),
  )
  comprobar(
    'todos los acabados de fondo existen en el CSS',
    FONDOS.every((f) => f.clave === 'liso' || css.includes(`data-fondo='${f.clave}'`)),
  )

  // Ni un emoji en lo que ve el cliente: los dibuja el sistema operativo, así
  // que la misma página se vería distinta en cada móvil.
  const conEmoji: string[] = []
  for (const ruta of await ficherosDeCodigo()) {
    if (ruta.includes('prueba-e2e')) continue
    // Emoji de verdad: los que el sistema operativo dibuja a color. El símbolo
    // de copyright o una marca de verificación tipográfica no lo son.
    if (/\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F/u.test(await leerFuente(ruta)))
      conEmoji.push(ruta)
  }
  comprobar('no queda ni un emoji en el código del producto', conEmoji.length === 0, conEmoji.join(', '))

  // Cada cosa que el editor puede pintar tiene su icono. Un hueco aquí es un
  // botón vacío en la pantalla de añadir bloque.
  comprobar(
    'todos los tipos de bloque tienen icono',
    TIPOS_BLOQUE.every((t) => typeof ICONO_BLOQUE[t] === 'function'),
  )
  comprobar(
    'todas las categorías tienen icono',
    CATEGORIAS.every((c) => typeof ICONO_CATEGORIA[c.clave] === 'function'),
  )
  comprobar(
    'todas las redes tienen logo',
    Object.keys(NOMBRES_REDES).every(
      (r) => typeof LOGO_RED[r as keyof typeof LOGO_RED] === 'function',
    ),
  )

  // La firma de R2 está escrita a mano. Se comprueba contra el vector oficial
  // de AWS (aws-sig-v4-test-suite, caso get-vanilla): si esto deja de
  // coincidir, ninguna subida funcionará y el error de Cloudflare no dirá
  // por qué.
  const firma = firmarPeticion({
    metodo: 'GET',
    host: 'example.amazonaws.com',
    ruta: '/',
    cuerpoHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    servicio: 'service',
    fecha: new Date('2015-08-30T12:36:00Z'),
  })
  comprobar(
    'la firma SigV4 coincide con el vector oficial de AWS',
    firma.cabeceras.Authorization ===
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
    firma.cabeceras.Authorization,
  )

  // El tipo MIME lo pone el navegador; lo que manda son los bytes.
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1])
  const webp = new TextEncoder().encode('RIFF$   WEBP')
  const noImagen = new TextEncoder().encode('<?php system($_GET[0]); ?>')
  comprobar(
    'se reconoce una imagen de verdad por sus bytes',
    formatoReal(png) === 'image/png' &&
      formatoReal(jpg) === 'image/jpeg' &&
      formatoReal(webp) === 'image/webp',
    `${formatoReal(png)} / ${formatoReal(jpg)} / ${formatoReal(webp)}`,
  )
  comprobar('un fichero que no es imagen se rechaza', formatoReal(noImagen) === null)
  comprobar(
    'el SVG no está entre los formatos aceptados',
    !Object.keys(TIPOS_IMAGEN).includes('image/svg+xml'),
  )


  comprobar(
    'todos los acabados de botón existen en el CSS',
    ESTILOS_BOTON.every((e) => e.clave === 'relleno' || css.includes(`data-estilo='${e.clave}'`)),
  )
  comprobar(
    'todos los tamaños de texto existen en el CSS',
    TAMANOS_TEXTO.every((t) => t.clave === 'normal' || css.includes(`data-tam='${t.clave}'`)),
  )
  comprobar(
    'todos los anchos de página existen en el CSS',
    ANCHOS.every((a) => a.clave === 'normal' || css.includes(`data-ancho='${a.clave}'`)),
  )
  comprobar(
    'todas las separaciones existen en el CSS',
    SEPARACIONES.every((s) => s.clave === 'normal' || css.includes(`data-separacion='${s.clave}'`)),
  )

  // El tema nuevo sobre uno guardado con la versión anterior: los campos que
  // no existían tienen que nacer con su valor por defecto, no como undefined,
  // porque acaban escritos tal cual en un atributo del HTML.
  const temaV2 = normalizarTema({
    preset: 'oscuro',
    acento: '#7B3FF2',
    fuente: 'tecnica',
    botones: 'pildora',
    fondo: 'sutil',
    avatarForma: 'cuadrado',
  })
  comprobar(
    'un tema de la versión anterior gana los campos nuevos',
    temaV2.estiloBoton === 'relleno' &&
      temaV2.tamanoTexto === 'normal' &&
      temaV2.ancho === 'normal' &&
      temaV2.separacion === 'normal' &&
      temaV2.fondoImagenUrl === '' &&
      temaV2.preset === 'oscuro',
    JSON.stringify(temaV2),
  )

  // Un fondo de foto sin foto dejaría la página en blanco.
  comprobar(
    'el fondo de foto sin foto vuelve al halo',
    normalizarTema({ fondo: 'imagen', fondoImagenUrl: '' }).fondo === 'sutil',
  )
  comprobar(
    'una imagen de fondo por http se descarta',
    normalizarTema({ fondo: 'imagen', fondoImagenUrl: 'http://x.test/a.jpg' }).fondoImagenUrl === '',
  )
  comprobar(
    'el velo se recorta al rango permitido',
    normalizarTema({ fondoVelo: 500 }).fondoVelo === 90 &&
      normalizarTema({ fondoVelo: -20 }).fondoVelo === 0,
  )

  // Apariencia por botón: lo que llega del navegador se valida igual que todo.
  const botonBonito = normalizarConfig('ENLACE', {
    texto: 'Reservar',
    url: 'reservas.test/x',
    icono: 'calendario',
    color: '#0B5FFF',
    destacado: 'si',
  })
  comprobar(
    'un botón puede tener icono, color y destacado propios',
    botonBonito.ok === true &&
      botonBonito.config.icono === 'calendario' &&
      botonBonito.config.color === '#0B5FFF' &&
      botonBonito.config.destacado === true &&
      botonBonito.config.url === 'https://reservas.test/x',
    JSON.stringify(botonBonito),
  )

  const iconoInventado = normalizarConfig('ENLACE', {
    texto: 'Ver',
    url: 'https://x.test',
    icono: '../../../etc/passwd',
  })
  comprobar(
    'un icono que no existe se descarta sin romper el botón',
    iconoInventado.ok === true && iconoInventado.config.icono === undefined,
  )

  const colorMalo = normalizarConfig('ENLACE', {
    texto: 'Ver',
    url: 'https://x.test',
    color: 'red; background: url(x)',
  })
  comprobar('un color inválido se rechaza al guardar', colorMalo.ok === false)

  comprobar(
    'un botón sin destacar no guarda la clave',
    (() => {
      const r = normalizarConfig('ENLACE', { texto: 'Ver', url: 'https://x.test', destacado: '' })
      return r.ok === true && r.config.destacado === undefined
    })(),
  )

  // El editor lee booleanos como cadenas; si esto se rompe, el interruptor
  // aparece apagado cada vez que se abre el bloque.
  comprobar(
    'el editor lee un interruptor guardado como booleano',
    leerRuta({ destacado: true }, 'destacado') === 'si' &&
      leerRuta({ destacado: false }, 'destacado') === '',
  )

  comprobar(
    'todos los iconos elegibles tienen clave única',
    new Set(CLAVES_ICONO).size === CLAVES_ICONO.length && CLAVES_ICONO.length >= 20,
  )

  // El velo de la foto de fondo se salía de la vista previa y tapaba el
  // editor entero, clics incluidos. Un position: fixed se mide contra la
  // ventana, no contra su contenedor.
  const velo = css.slice(css.indexOf("[data-fondo='imagen']::after"))
  comprobar(
    'el velo de la foto no usa position fixed',
    velo.slice(0, 220).includes('position: absolute') && !velo.slice(0, 220).includes('position: fixed'),
  )
  comprobar(
    'los pseudoelementos del fondo no interceptan clics',
    (css.match(/pointer-events: none/g) ?? []).length >= 2,
  )
  comprobar(
    'la maqueta del editor contiene los position fixed de dentro',
    css.includes('.te-maqueta') && css.includes('transform: translateZ(0)'),
  )

  // Un bucket con jurisdicción europea vive en otro endpoint. Llamar al
  // genérico devuelve AccessDenied, indistinguible de un token sin permisos.
  comprobar(
    'un bucket con jurisdicción EU usa su propio endpoint',
    hostDeR2('abc123', 'eu') === 'abc123.eu.r2.cloudflarestorage.com' &&
      hostDeR2('abc123', 'EU ') === 'abc123.eu.r2.cloudflarestorage.com' &&
      hostDeR2('abc123', '') === 'abc123.r2.cloudflarestorage.com' &&
      hostDeR2('abc123', 'cualquier-cosa') === 'abc123.r2.cloudflarestorage.com',
    `${hostDeR2('abc123', 'eu')} / ${hostDeR2('abc123', '')}`,
  )

  // Lo que sale de una cámara de iPhone.
  const heic = new Uint8Array(24)
  heic.set(new TextEncoder().encode('ftypheic'), 4)
  comprobar(
    'una foto HEIC de iPhone se reconoce para poder explicarlo',
    formatoReal(heic) === 'image/heic' && !TIPOS_IMAGEN['image/heic'],
  )

  // ── 10 · Correcciones de la auditoría (14-oct-2026) ───────────────────────
  console.log('\n━━━ 10. Correcciones de la auditoría ━━━')

  // Orden: la cabecera manda y nadie comparte posición. Antes el editor
  // numeraba desde 0 y la cabecera del onboarding también valía 0.
  const ordenes = bloquesEnBase.map((b) => b.orden)
  comprobar(
    'ningún bloque comparte el orden con otro',
    new Set(ordenes).size === ordenes.length,
    ordenes.join(','),
  )
  const cabeceraEnBase = bloquesEnBase.find(
    (b) => (b.config as { esCabecera?: boolean }).esCabecera,
  )
  comprobar('la cabecera es el orden más bajo', cabeceraEnBase?.orden === Math.min(...ordenes))

  // Un utm_source inventado ya no entra como dimensión agregable.
  comprobar(
    'un utm_source desconocido se agrupa como "otro"',
    detectarOrigen(null, 'campana-rara-de-un-tercero') === 'otro',
  )
  comprobar('un utm_source conocido se sigue reconociendo', detectarOrigen(null, 'ig') === 'instagram')

  // Previsualizaciones de enlace y rastreadores fuera de las métricas.
  comprobar(
    'WhatsApp, Facebook y los bots no cuentan como visita',
    esBot('WhatsApp/2.23.20.0') &&
      esBot('facebookexternalhit/1.1') &&
      esBot('Mozilla/5.0 (compatible; Googlebot/2.1)') &&
      esBot(''),
  )
  comprobar(
    'un iPhone real sí cuenta',
    !esBot(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    ),
  )

  // El correo de aviso de lead ya no transporta HTML del visitante.
  comprobar(
    'los datos del formulario se escapan en el correo',
    escaparHtml('<a href="https://banco-falso.es">Verifica tu cuenta</a>') ===
      '&lt;a href=&quot;https://banco-falso.es&quot;&gt;Verifica tu cuenta&lt;/a&gt;',
  )

  // El día del hash de sesión se calcula en la zona del producto, no en UTC.
  comprobar(
    'el día de analítica se calcula en hora canaria',
    diaLocal(new Date('2026-07-15T00:30:00Z')) === '2026-07-15' &&
      diaLocal(new Date('2026-07-14T23:30:00Z')) === '2026-07-15',
    `${diaLocal(new Date('2026-07-15T00:30:00Z'))} / ${diaLocal(new Date('2026-07-14T23:30:00Z'))}`,
  )

  // El JSON-LD no puede cerrar su propia etiqueta.
  const tituloMalicioso = '</script><img src=x onerror=alert(1)>'
  const jsonLd = JSON.stringify({ name: tituloMalicioso }).replace(/</g, '\\u003c')
  comprobar('el JSON-LD escapa "<"', !jsonLd.includes('<'), jsonLd)

  // Un bloque sin sus datos esenciales no se publica.
  comprobar(
    'un bloque vacío no pinta nada en la página pública',
    !tieneContenido({ tipo: 'WHATSAPP', config: { telefono: '' } } as never) &&
      !tieneContenido({ tipo: 'ENLACE', config: { url: '' } } as never) &&
      tieneContenido({ tipo: 'WHATSAPP', config: { telefono: '34612345678' } } as never),
  )

  // ── Limpieza ──────────────────────────────────────────────────────────────
  //
  // Antes cada ejecución dejaba un usuario, una organización, una página y sus
  // bloques en la base de DATABASE_URL. Ejecutarla por error contra producción
  // la iba llenando de peluquerías inventadas.
  // La organización arrastra en cascada páginas y bloques; el usuario va aparte
  // porque cuelga de memberships, no de la organización.
  await db.delete(organizations).where(eq(organizations.id, orgId))
  await db.delete(users).where(eq(users.id, usuario.id))
  const quedan = await db.select({ id: pages.id }).from(pages).where(eq(pages.slug, slug))
  comprobar('la prueba no deja basura en la base de datos', quedan.length === 0)


  // ── 11 · Planes, puertas y cobro ──────────────────────────────────────────
  //
  // Lo que se vende y lo que se aplica tienen que salir de la misma línea. El
  // producto vendía «quitar la marca» y no existía ninguna forma de quitarla:
  // esta sección está para que eso no vuelva a pasar sin que alguien se entere.
  console.log('\n━━━ 11. Planes, puertas y cobro ━━━')

  comprobar(
    'sin plan se puede configurar todo (pipeline incluido) antes de pagar',
    limitesDe('GRATIS').pipeline === true && limitesDe('GRATIS').seguimiento === true && limitesDe('ESENCIAL').pipeline === true,
  )
  comprobar(
    'el sello «Creado con TUENLACE» no se quita en ningún plan',
    Object.values(PLANES).every((p) => p.limites.quitarMarca === false),
  )
  comprobar(
    'sin plan no se sale en Google',
    limitesDe('GRATIS').indexar === false,
  )
  comprobar(
    'un plan desconocido cae en «sin plan»: no publica',
    planEfectivo('PLAN_INVENTADO', null) === 'GRATIS' &&
      limitesDe('').bloques === limitesDe('GRATIS').bloques,
  )
  comprobar(
    'no hay plan gratis a la venta: todo lo que se vende cuesta algo',
    PLANES_A_LA_VENTA.length > 0 && PLANES_A_LA_VENTA.every((p) => p.precioMensualCentimos > 0),
  )
  comprobar(
    'ningún plan promete quitar la marca',
    Object.values(PLANES).every((p) =>
      p.incluye.every((l) => !/creado con tuenlace|sin marca|quitar la marca/i.test(l)),
    ),
  )

  // ── La prueba de 15 días ────────────────────────────────────────────────
  const AHORA = new Date('2026-11-18T12:00:00Z')
  const enDias = (d: number) => new Date(AHORA.getTime() + d * 86_400_000)
  comprobar('en prueba se funciona como Esencial', planEfectivo('GRATIS', enDias(3), AHORA) === 'ESENCIAL')
  comprobar('con la prueba acabada, sin plan', planEfectivo('GRATIS', enDias(-1), AHORA) === 'GRATIS')
  comprobar('sin fecha de prueba, sin plan', planEfectivo('GRATIS', null, AHORA) === 'GRATIS')
  comprobar(
    'quien paga tiene su plan aunque la prueba haya acabado',
    planEfectivo('ESENCIAL', enDias(-30), AHORA) === 'ESENCIAL',
  )
  comprobar(
    'los días que quedan se redondean hacia arriba y nunca bajan de 0',
    diasDePrueba(enDias(14.2), AHORA) === 15 && diasDePrueba(enDias(-2), AHORA) === 0,
    `${diasDePrueba(enDias(14.2), AHORA)} / ${diasDePrueba(enDias(-2), AHORA)}`,
  )

  comprobar(
    'Esencial da de verdad lo que cuesta',
    limitesDe('ESENCIAL').indexar &&
      limitesDe('ESENCIAL').diasDeDatos >= 365 &&
      limitesDe('ESENCIAL').pipeline &&
      limitesDe('ESENCIAL').seguimiento &&
      limitesDe('ESENCIAL').exportar,
  )

  // Cada promesa de la home tiene que tener su efecto en el servidor. Las
  // frases se comparan por la palabra clave que las ata a un límite real.
  const PROMESAS_CON_EFECTO: { frase: RegExp; cumple: (p: string) => boolean }[] = [
    { frase: /google pueda encontrar/i, cumple: (p) => limitesDe(p).indexar },
    { frase: /12 meses de estad/i, cumple: (p) => limitesDe(p).diasDeDatos >= 365 },
    { frase: /bloques sin límite/i, cumple: (p) => limitesDe(p).bloques >= 200 },
    { frase: /hasta 10 bloques/i, cumple: (p) => limitesDe(p).bloques === 10 },
    { frase: /30 días de estad/i, cumple: (p) => limitesDe(p).diasDeDatos >= 30 },
    { frase: /píxel de meta/i, cumple: (p) => limitesDe(p).seguimiento },
    { frase: /animación/i, cumple: (p) => limitesDe(p).animaciones },
    { frase: /se programan/i, cumple: (p) => limitesDe(p).programar },
    { frase: /título y descripción propios/i, cumple: (p) => limitesDe(p).seo },
    { frase: /exportar/i, cumple: (p) => limitesDe(p).exportar },
    { frase: /qr con tus colores/i, cumple: (p) => limitesDe(p).qrPersonalizado },
    // Diseño básico, formulario, contactos y bloques nuevos no tienen puerta:
    // los tiene cualquier cuenta activa. Se pueden anunciar en cualquier plan.
    { frase: /diseño a tu medida/i, cumple: () => true },
    { frase: /plantillas de diseño/i, cumple: (p) => limitesDe(p).disenoAvanzado },
    {
      frase: /vídeo, galería/i,
      cumple: () =>
        (['VIDEO', 'GALERIA', 'FAQ', 'HORARIO'] as const).every((t) => (TIPOS_BLOQUE as readonly string[]).includes(t)),
    },
    { frase: /hasta 3 páginas/i, cumple: (p) => limitesDe(p).paginas >= 3 },
    { frase: /hasta 25 páginas/i, cumple: (p) => limitesDe(p).paginas >= 25 },
    { frase: /formulario/i, cumple: () => true },
    { frase: /tus contactos, guardados/i, cumple: () => true },
    { frase: /pipeline/i, cumple: (p) => limitesDe(p).pipeline },
    { frase: /cada canal/i, cumple: (p) => limitesDe(p).pipeline },
  ]

  const promesasHuecas: string[] = []
  for (const plan of Object.values(PLANES)) {
    for (const linea of plan.incluye) {
      const regla = PROMESAS_CON_EFECTO.find((r) => r.frase.test(linea))
      if (regla && !regla.cumple(plan.clave)) {
        promesasHuecas.push(`${plan.nombre}: «${linea}»`)
      }
    }
  }
  comprobar(
    'ninguna promesa de los planes se queda sin efecto en el servidor',
    promesasHuecas.length === 0,
    promesasHuecas.join(' · '),
  )

  comprobar(
    'solo se enseñan los planes que de verdad se pueden dar',
    PLANES_A_LA_VENTA.every((p) => p.disponible) &&
      PLANES_A_LA_VENTA.some((p) => p.clave === 'ESENCIAL'),
  )
  comprobar(
    'no se vende Negocio mientras le falten sus funciones',
    PLANES.NEGOCIO.disponible === false,
    'si esto falla, revisa que multipágina y exportar existan de verdad',
  )
  comprobar(
    'el precio se escribe como en español',
    precioEnEuros(699) === '6,99 €' && precioEnEuros(1499) === '14,99 €',
    `${precioEnEuros(699)} / ${precioEnEuros(1499)}`,
  )
  comprobar(
    'sin plan (o en prueba) se invita a Esencial',
    siguientePlan('GRATIS')?.clave === 'ESENCIAL',
  )

  // ── Las dos mitades de la misma regla ───────────────────────────────────
  //
  // Al guardar se rechaza lo que el plan no da; al renderizar se recorta lo
  // que se guardó cuando sí lo daba. Si solo existiera la primera, quien se
  // diera de baja se quedaría sin marca para siempre.
  comprobar(
    'sin plan no se puede guardar la página como indexable',
    validarAjustes({ mostrarMarca: true, indexable: true }, 'GRATIS').ok === false,
  )
  comprobar(
    'Esencial sí puede salir en Google',
    validarAjustes({ mostrarMarca: true, indexable: true }, 'ESENCIAL').ok === true,
  )
  comprobar(
    'el sello vuelve aunque se guardara quitado cuando se podía (en cualquier plan)',
    aplicarPlanAAjustes({ mostrarMarca: false, indexable: true }, 'ESENCIAL').mostrarMarca === true &&
      aplicarPlanAAjustes({ mostrarMarca: false, indexable: true }, 'GRATIS').mostrarMarca === true,
  )
  comprobar(
    'tras una baja deja de ser indexable aunque siga guardado que sí',
    aplicarPlanAAjustes({ mostrarMarca: true, indexable: true }, 'GRATIS').indexable === false,
    'esto es lo que impide que una baja regale las funciones de pago para siempre',
  )
  comprobar(
    'mientras el plan siga en pie, se respeta lo que pidió el dueño',
    aplicarPlanAAjustes({ mostrarMarca: true, indexable: true }, 'ESENCIAL').indexable === true,
  )

  // ── La firma del webhook ────────────────────────────────────────────────
  //
  // Es lo único que separa «un cliente ha pagado» de «cualquiera puede
  // regalarse el plan de pago con un curl».
  const SECRETO = 'whsec_pruebaDeFirmaDeStripe'
  const CUERPO = '{"id":"evt_1","type":"customer.subscription.created"}'
  const ahoraSeg = Math.floor(Date.now() / 1000)
  const firmar = (cuerpo: string, t: number, secreto = SECRETO) =>
    `t=${t},v1=${createHmacHex(secreto, `${t}.${cuerpo}`)}`

  comprobar(
    'una firma buena se acepta',
    firmaValida(CUERPO, firmar(CUERPO, ahoraSeg), SECRETO),
  )
  comprobar(
    'si cambia el cuerpo, la firma deja de valer',
    !firmaValida(`${CUERPO} `, firmar(CUERPO, ahoraSeg), SECRETO),
  )
  comprobar(
    'con otro secreto no cuela',
    !firmaValida(CUERPO, firmar(CUERPO, ahoraSeg, 'whsec_otro'), SECRETO),
  )
  comprobar(
    'un webhook viejo reenviado se rechaza',
    !firmaValida(CUERPO, firmar(CUERPO, ahoraSeg - 3600), SECRETO),
    'sin esto, capturar un webhook válido permite reactivar un plan cancelado',
  )
  comprobar('sin cabecera no se procesa', !firmaValida(CUERPO, null, SECRETO))
  comprobar('sin secreto configurado no se procesa', !firmaValida(CUERPO, firmar(CUERPO, ahoraSeg), ''))

  // ── Qué cambio de plan implica cada evento ──────────────────────────────
  const evento = (tipo: string, obj: Record<string, unknown>) => ({
    id: 'evt_x',
    type: tipo,
    data: { object: obj },
  })

  const alta = cambioDePlan(
    evento('customer.subscription.created', {
      id: 'sub_1',
      status: 'active',
      customer: 'cus_1',
      current_period_end: ahoraSeg + 2_592_000,
      metadata: { orgId: 'org_1', plan: 'ESENCIAL' },
    }),
  )
  comprobar(
    'un alta pagada sube el plan y guarda hasta cuándo',
    alta?.plan === 'ESENCIAL' && alta?.orgId === 'org_1' && alta?.hasta instanceof Date,
    JSON.stringify(alta),
  )

  // Stripe movió current_period_end a las líneas de la suscripción en 2025.
  // El webhook se da de alta con la versión que tenga el panel ese día.
  const altaNueva = cambioDePlan(
    evento('customer.subscription.created', {
      id: 'sub_2',
      status: 'active',
      customer: 'cus_2',
      items: { data: [{ current_period_end: ahoraSeg + 2_592_000 }] },
      metadata: { orgId: 'org_2', plan: 'ESENCIAL' },
    }),
  )
  comprobar(
    'la fecha de renovación se encuentra también en las líneas de la suscripción',
    altaNueva?.plan === 'ESENCIAL' && altaNueva?.hasta instanceof Date,
    JSON.stringify(altaNueva),
  )
  comprobar(
    'sin fecha de renovación el plan se activa igual',
    (() => {
      const r = cambioDePlan(
        evento('customer.subscription.created', {
          id: 'sub_3',
          status: 'active',
          customer: 'cus_3',
          metadata: { orgId: 'org_3', plan: 'ESENCIAL' },
        }),
      )
      return r?.plan === 'ESENCIAL' && r?.hasta === null
    })(),
    'la fecha es un adorno del panel; perderla nunca debe impedir activar un plan pagado',
  )

  const impago = cambioDePlan(
    evento('customer.subscription.updated', {
      id: 'sub_1',
      status: 'past_due',
      customer: 'cus_1',
      metadata: { orgId: 'org_1', plan: 'ESENCIAL' },
    }),
  )
  comprobar(
    'una tarjeta caducada no corta el servicio de golpe',
    impago?.plan === 'ESENCIAL',
    'Stripe reintenta varios días; cortar al primer fallo es perder al cliente',
  )

  const baja = cambioDePlan(
    evento('customer.subscription.deleted', {
      id: 'sub_1',
      customer: 'cus_1',
      metadata: { orgId: 'org_1', plan: 'ESENCIAL' },
    }),
  )
  comprobar('una baja deja la cuenta sin plan', baja?.plan === 'GRATIS')

  comprobar(
    'un evento sin nuestro orgId no toca nada',
    cambioDePlan(evento('customer.subscription.created', { id: 'sub_9', status: 'active' })) === null,
  )
  comprobar(
    'los eventos que no son de suscripción se ignoran',
    cambioDePlan(evento('invoice.created', { metadata: { orgId: 'org_1' } })) === null,
  )

  // ── 12 · Bloques nuevos y funciones de Esencial ─────────────────────────────
  console.log('\n━━━ 12. Bloques nuevos y funciones de Esencial ━━━')

  const yt = reconocerVideo('https://youtu.be/dQw4w9WgXcQ?si=abc')
  const short = reconocerVideo('https://www.youtube.com/shorts/dQw4w9WgXcQ')
  const tt = reconocerVideo('https://www.tiktok.com/@barberia/video/7312345678901234567')
  comprobar(
    'el vídeo se reconoce en YouTube, Shorts (vertical), TikTok y Vimeo',
    yt?.proveedor === 'youtube' &&
      yt.idVideo === 'dQw4w9WgXcQ' &&
      short?.vertical === true &&
      tt?.proveedor === 'tiktok' &&
      reconocerVideo('https://vimeo.com/123456789')?.proveedor === 'vimeo',
  )
  comprobar(
    'un enlace que no es de vídeo no se acepta',
    reconocerVideo('https://instagram.com/p/abc') === null &&
      !normalizarConfig('VIDEO', { url: 'https://ejemplo.com/video' }).ok,
  )
  comprobar(
    'el horario entiende lo que escribe la gente',
    JSON.stringify(leerTramos('9-14, 17:00-20:30')) === JSON.stringify([[540, 840], [1020, 1230]]) &&
      JSON.stringify(leerTramos('cerrado')) === '[]' &&
      leerTramos('de nueve a dos') === null,
  )
  // Martes 17-11-2026 a las 12:00 en Madrid (11:00 UTC).
  const martesMediodia = new Date('2026-11-17T11:00:00Z')
  const horario = { dias: { mar: '9:00-14:00, 17:00-20:00', mie: '10:00-13:00' } }
  const abierto = estadoAhora(horario, martesMediodia)
  const nocheMartes = estadoAhora(horario, new Date('2026-11-17T21:30:00Z'))
  comprobar(
    '«abierto ahora» se calcula con la hora del negocio',
    abierto.abierto && abierto.texto.includes('14:00') && !nocheMartes.abierto && nocheMartes.texto.includes('mañana'),
    `${abierto.texto} / ${nocheMartes.texto}`,
  )
  comprobar(
    'en Canarias es una hora menos',
    estadoAhora({ dias: { mar: '9:00-11:30' }, canarias: true }, martesMediodia).abierto === true &&
      estadoAhora({ dias: { mar: '9:00-11:30' } }, martesMediodia).abierto === false,
  )
  comprobar(
    'un bar que cierra a las 2 sigue abierto pasada la medianoche',
    estadoAhora({ dias: { vie: '20:00-02:00' } }, new Date('2026-11-21T00:30:00Z')).abierto === true,
  )
  const galeria = normalizarConfig('GALERIA', {
    'imagenes.0.url': 'https://imagenes.tuenlace.es/a.webp',
    'imagenes.1.url': '',
    'imagenes.2.url': 'https://imagenes.tuenlace.es/b.webp',
  })
  comprobar(
    'la galería guarda una lista sin huecos',
    galeria.ok && Array.isArray(galeria.config.imagenes) && (galeria.config.imagenes as unknown[]).length === 2,
  )
  const faq = normalizarConfig('FAQ', { 'preguntas.0.pregunta': '¿Hace falta cita?', 'preguntas.0.respuesta': 'No.' })
  comprobar('las preguntas se guardan como lista', faq.ok && (faq.config.preguntas as unknown[]).length === 1)
  comprobar(
    'un horario que no se entiende se rechaza diciendo qué día',
    (() => {
      const r = normalizarConfig('HORARIO', { 'dias.lun': 'por la mañana' })
      return !r.ok && r.error.includes('lunes')
    })(),
  )

  const conProgramaYAnimacion = { texto: 'Oferta', url: 'https://x.es', animacion: 'pulso', programa: { hasta: '2030-01-01T00:00:00.000Z' } }
  const recortado = aplicarPlanABloque(conProgramaYAnimacion, limitesDe('GRATIS'))
  comprobar(
    'sin plan se guardan la animación y la programación (las verá al publicar)',
    'animacion' in recortado && 'programa' in recortado &&
      'animacion' in aplicarPlanABloque(conProgramaYAnimacion, limitesDe('ESENCIAL')),
  )
  comprobar(
    'la programación pasa a las columnas que filtra la página pública',
    ventanaDe(conProgramaYAnimacion).visibleHasta?.toISOString() === '2030-01-01T00:00:00.000Z' &&
      ventanaDe({}).visibleDesde === null,
  )
  comprobar(
    'una programación que acaba antes de empezar se rechaza',
    !normalizarConfig('ENLACE', {
      texto: 'x',
      url: 'https://x.es',
      'programa.desde': '2030-02-01T00:00:00.000Z',
      'programa.hasta': '2030-01-01T00:00:00.000Z',
    }).ok,
  )

  const base = { mostrarMarca: true, indexable: false }
  comprobar(
    'el píxel y Analytics se pueden dejar puestos antes de pagar y se validan',
    validarAjustes({ ...base, pixelMeta: '123456789012345' }, 'GRATIS').ok &&
      validarAjustes({ ...base, pixelMeta: '123456789012345', ga4: 'g-ab12cd34' }, 'ESENCIAL').ok &&
      !validarAjustes({ ...base, pixelMeta: 'abc' }, 'ESENCIAL').ok &&
      !validarAjustes({ ...base, ga4: 'UA-1234' }, 'ESENCIAL').ok,
  )
  // ── Tema a medida ──
  const temaViejo = normalizarTemaTest({ preset: 'oscuro', fuente: 'moderna' })
  comprobar(
    'un tema guardado antes del tema a medida se ve igual que antes',
    temaViejo.radio === -1 && temaViejo.sombra === 'suave' && temaViejo.colorFondo === '' &&
      temaViejo.cabecera === 'clasica' && temaViejo.entrada === 'ninguna',
  )
  const temaRaro = normalizarTemaTest({ radio: 999, bordeBoton: -4, colorFondo: 'rojo', gradienteAngulo: 'x', fondo: 'video' })
  comprobar(
    'el tema recorta lo que viene fuera de rango y lo que no es un color',
    temaRaro.radio === 40 && temaRaro.bordeBoton === 0 && temaRaro.colorFondo === '' &&
      temaRaro.gradienteAngulo === 160 && temaRaro.fondo === 'sutil',
  )
  const temaPro = normalizarTemaTest({ fondo: 'video', fondoVideoUrl: 'https://imagenes.tuenlace.es/v.mp4', entrada: 'escalonado', efectoHover: 'crecer' })
  const recortadoTema = aplicarPlanATemaTest(temaPro, limitesDe('GRATIS').disenoAvanzado)
  comprobar(
    'sin plan se diseña con todo (vídeo de fondo y efectos) antes de pagar',
    recortadoTema.fondo === 'video' &&
      aplicarPlanATemaTest(temaPro, limitesDe('ESENCIAL').disenoAvanzado).fondo === 'video' &&
      aplicarPlanATemaTest(temaPro, false).fondo === 'sutil',
  )
  comprobar(
    'el contraste se mide como la WCAG',
    Math.round(contrasteTest('#000000', '#ffffff')) === 21 && contrasteTest('#777777', '#888888') < 1.5,
  )
  const attrs = atributosTemaTest(normalizarTemaTest({ colorFondo: '#101010', colorBoton: '#ff0000', radio: 8 }))
  comprobar(
    'los colores libres y el radio llegan como variables CSS',
    attrs.estilo['--p-fondo'] === '#101010' && attrs.estilo['--p-tarjeta'] === '#ff0000' && attrs.estilo['--p-radio'] === '8px',
  )

  comprobar(
    'tras una baja no se pierde lo configurado: vuelve al reactivar',
    (() => {
      const a = aplicarPlanAAjustes({ ...base, pixelMeta: '123456789012345', seoTitulo: 'Hola' }, 'GRATIS')
      return a.pixelMeta === '123456789012345' && a.seoTitulo === 'Hola'
    })(),
  )


  // ── 13 · Varias páginas por cuenta (plan Agencia) ─────────────────────
  console.log('\n━━━ 13. Varias páginas por cuenta ━━━')
  comprobar('Esencial: 1 página; Agencia: 25', limitesDe('ESENCIAL').paginas === 1 && limitesDe('AGENCIA').paginas === 25)
  comprobar('Agencia a la venta a 14,99 €', PLANES.AGENCIA.disponible && PLANES.AGENCIA.precioMensualCentimos === 1499)
  comprobar('a un negocio no se le ofrece Agencia como «subida»', siguientePlan('ESENCIAL') === null)
  {
    const [orgA] = await db
      .insert(organizations)
      .values({ nombre: 'Agencia de prueba', plan: 'AGENCIA' })
      .returning({ id: organizations.id })
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const [p] = await db
        .insert(pages)
        .values({
          orgId: orgA.id,
          slug: `agencia-prueba-${sufijo}-${i}`,
          titulo: `Cliente ${i}`,
          estado: 'PUBLICADA',
          creadoEn: new Date(Date.now() - (3 - i) * 60_000),
        })
        .returning({ id: pages.id })
      ids.push(p.id)
    }
    const huecos = await huecosDePaginas(orgA.id)
    comprobar('cuenta las páginas usadas y las del plan', huecos.usadas === 3 && huecos.limite === 25)
    comprobar('con Agencia las tres se publican', (await Promise.all(ids.map((id) => dentroDelPlan(orgA.id, id, 25)))).every(Boolean))
    comprobar(
      'si baja a Esencial solo sigue publicada la más antigua',
      (await dentroDelPlan(orgA.id, ids[0], 1)) && !(await dentroDelPlan(orgA.id, ids[1], 1)) && !(await dentroDelPlan(orgA.id, ids[2], 1)),
    )
    const otra = await db.insert(organizations).values({ nombre: 'Otra' }).returning({ id: organizations.id })
    comprobar('una página de otra cuenta nunca cuenta como suya', !(await dentroDelPlan(otra[0].id, ids[0], 25)))
    await db.delete(organizations).where(inArray(organizations.id, [orgA.id, otra[0].id]))
  }

  // ── 14 · Pago con payment link (sin cuenta previa) ────────────────────
  console.log('\n━━━ 14. Pago por payment link ━━━')
  {
    const PRECIO_AG = 'price_prueba_agencia'
    const antesPrecio = process.env.STRIPE_PRICE_AGENCIA_MENSUAL
    const antesClave = entorno.stripeSecretKey
    const antesFetch = globalThis.fetch
    process.env.STRIPE_PRICE_AGENCIA_MENSUAL = PRECIO_AG
    ;(entorno as { stripeSecretKey: string }).stripeSecretKey = 'sk_test_prueba'

    // Stripe de mentira: GET de la suscripción y POST de los metadatos.
    const metadatosPuestos: string[] = []
    let precioDeLaSuscripcion = PRECIO_AG
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.startsWith('https://api.stripe.com/v1/subscriptions/')) {
        if ((init?.method ?? 'GET') === 'POST') {
          metadatosPuestos.push(decodeURIComponent(String(init?.body ?? '')))
          return new Response(JSON.stringify({ id: 'sub' }), { status: 200 })
        }
        return new Response(
          JSON.stringify({
            id: u.split('/').pop(),
            status: 'active',
            customer: 'cus_prueba',
            items: { data: [{ price: { id: precioDeLaSuscripcion }, current_period_end: 1_900_000_000 }] },
          }),
          { status: 200 },
        )
      }
      return antesFetch(url, init)
    }) as typeof fetch

    try {
      const evento = (obj: Record<string, unknown>) => ({ id: 'evt', type: 'checkout.session.completed', data: { object: obj } })
      const correo = `enlace-${Date.now()}@prueba.test`
      const base = {
        mode: 'subscription',
        subscription: `sub_${Date.now()}`,
        customer: 'cus_prueba',
        customer_details: { email: correo.toUpperCase(), name: 'Bar Prueba' },
        metadata: {},
      }

      comprobar('el plan sale del precio configurado', planDePrecio(PRECIO_AG) === 'AGENCIA' && planDePrecio('price_otro') === null)
      comprobar('un pago desde el panel (con orgId) no va por el camino del link', pagoPorEnlace(evento({ ...base, metadata: { orgId: 'x' } })) === null)
      comprobar('un pago único (no suscripción) no se toca', pagoPorEnlace(evento({ ...base, mode: 'payment' })) === null)
      const pago = pagoPorEnlace(evento(base))
      comprobar('lee el correo del cliente en minúsculas', pago?.email === correo)

      const r = await activarPagoPorEnlace(pago!)
      comprobar('crea la cuenta con el plan pagado', r.ok && r.cuentaNueva && r.plan === 'AGENCIA')
      const [u] = await db.select().from(users).where(eq(users.email, correo))
      const [m] = await db.select().from(memberships).where(eq(memberships.userId, u.id))
      const [o] = await db.select().from(organizations).where(eq(organizations.id, m.orgId))
      comprobar('la organización guarda plan, cliente y suscripción', o.plan === 'AGENCIA' && o.stripeCustomerId === 'cus_prueba' && o.stripeSubscriptionId === base.subscription)
      comprobar('le pone el orgId a la suscripción en Stripe', metadatosPuestos.some((c) => c.includes(`metadata[orgId]=${o.id}`) && c.includes('metadata[plan]=AGENCIA')))
      const enlaces = await db.select().from(loginTokens).where(and(eq(loginTokens.userId, u.id), isNull(loginTokens.usadoEn)))
      comprobar(
        'deja un enlace para crear la contraseña que dura días, no minutos',
        enlaces.length === 1 && enlaces[0].expiraEn.getTime() - Date.now() > 6 * 86_400_000,
      )

      const otraVez = await activarPagoPorEnlace(pago!)
      const usuarios = await db.select().from(users).where(eq(users.email, correo))
      comprobar('el reenvío del mismo evento no crea otra cuenta', otraVez.ok && otraVez.repetido && usuarios.length === 1)

      // Cliente que ya tenía cuenta (con contraseña) y paga por link.
      const correo2 = `ya-cliente-${Date.now()}@prueba.test`
      const [u2] = await db.insert(users).values({ email: correo2, claveHash: 'x' }).returning()
      const r2 = await activarPagoPorEnlace({ email: correo2, nombre: null, subscriptionId: `sub_b_${Date.now()}`, customerId: 'cus_b' })
      const deU2 = await db.select().from(memberships).where(eq(memberships.userId, u2.id))
      const tokensU2 = await db.select().from(loginTokens).where(eq(loginTokens.userId, u2.id))
      comprobar('a quien ya tenía cuenta le activa el plan sin crear otro usuario', r2.ok && !r2.cuentaNueva && deU2.length === 1)
      comprobar('y no le manda enlace de contraseña', tokensU2.length === 0)

      precioDeLaSuscripcion = 'price_de_otro_producto'
      const r3 = await activarPagoPorEnlace({ email: `otro-${Date.now()}@prueba.test`, nombre: null, subscriptionId: `sub_c_${Date.now()}`, customerId: null })
      comprobar('un link de otro producto de 9 Estrellas no activa nada', !r3.ok && !r3.reintentar)

      await db.delete(organizations).where(inArray(organizations.id, [o.id, deU2[0].orgId]))
      await db.delete(users).where(inArray(users.id, [u.id, u2.id]))
    } finally {
      globalThis.fetch = antesFetch
      ;(entorno as { stripeSecretKey: string }).stripeSecretKey = antesClave
      if (antesPrecio === undefined) delete process.env.STRIPE_PRICE_AGENCIA_MENSUAL
      else process.env.STRIPE_PRICE_AGENCIA_MENSUAL = antesPrecio
    }
  }

  // ── 15 · Red por el navegador de la app y reservas ──────────────────────
  console.log('\n━━━ 15. Redes y reservas ━━━')
  {
    const UA = {
      igIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 325.0.0.35.91 (iPhone15,2; iOS 17_4; es_ES; es; scale=3.00; 1179x2556; 584416130)',
      igAndroid: 'Mozilla/5.0 (Linux; Android 14; SM-S911B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36 Instagram 325.0.0.35.91 Android',
      fb: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/455.0.0.36.111;FBBV/600000000;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/17.4;FBSS/3;FBID/phone;FBLC/es_ES;FBOP/5]',
      tiktok: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_33.4.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/es Region/ES',
      safari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
    }
    comprobar(
      'reconoce Instagram, Facebook y TikTok por su navegador',
      redDeLaApp(UA.igIos) === 'instagram' && redDeLaApp(UA.igAndroid) === 'instagram' && redDeLaApp(UA.fb) === 'facebook' && redDeLaApp(UA.tiktok) === 'tiktok',
    )
    comprobar('Safari normal no se confunde con ninguna red', redDeLaApp(UA.safari) === null)
    comprobar('sin Referer, la visita desde Instagram ya no sale como «directo»', detectarOrigen(null, null, UA.igIos) === 'instagram')
    comprobar('el utm de una campaña sigue mandando', detectarOrigen(null, 'qr', UA.igIos) === 'qr')

    // Horas locales → UTC, con cambio de hora y con Canarias.
    comprobar('10:00 en la península en invierno son las 9:00 UTC', instanteLocal('2026-12-01', 600, 'Europe/Madrid').toISOString() === '2026-12-01T09:00:00.000Z')
    comprobar('10:00 en Canarias en invierno son las 10:00 UTC', instanteLocal('2026-12-01', 600, 'Atlantic/Canary').toISOString() === '2026-12-01T10:00:00.000Z')
    comprobar('10:00 en la península en verano son las 8:00 UTC', instanteLocal('2027-07-01', 600, 'Europe/Madrid').toISOString() === '2027-07-01T08:00:00.000Z')

    const config: ConfigReserva = {
      texto: 'Reserva', servicio: 'Corte', duracion: '30', antelacion: '2', diasVista: '30',
      dias: { mar: '10:00-12:00' }, canarias: true,
    }
    const ahora = new Date('2026-11-30T12:00:00Z') // lunes
    const huecos = huecosDelDia(config, '2026-12-01', [], ahora)
    comprobar('un tramo de 2 horas da 4 citas de 30 minutos', huecos.length === 4 && huecos[0].etiqueta === '10:00' && huecos[3].etiqueta === '11:30')
    const ocupada = { inicio: new Date('2026-12-01T10:30:00Z'), fin: new Date('2026-12-01T11:00:00Z') }
    comprobar('una hora reservada desaparece', huecosDelDia(config, '2026-12-01', [ocupada], ahora).every((h) => h.etiqueta !== '10:30'))
    comprobar('no se puede reservar sin la antelación mínima', huecosDelDia(config, '2026-12-01', [], new Date('2026-12-01T09:00:00Z')).every((h) => h.etiqueta !== '10:00' && h.etiqueta !== '10:30'))
    comprobar('un día sin horas no sale en el calendario', huecosDelDia(config, '2026-12-02', [], ahora).length === 0 && !diasReservables(config, ahora).includes('2026-12-02'))
    comprobar('ni un día pasado ni más allá de los días vista', huecosDelDia(config, '2026-11-24', [], ahora).length === 0 && huecosDelDia(config, '2027-02-02', [], ahora).length === 0)

    const evento = { titulo: 'Corte · Bar', inicio: new Date('2026-12-01T10:00:00Z'), fin: new Date('2026-12-01T10:30:00Z'), lugar: 'Calle Mayor, 3', uid: 'x' }
    const google = enlaceGoogleCalendar(evento)
    comprobar('el enlace de Google Calendar lleva las horas', google.startsWith('https://calendar.google.com/calendar/render?') && google.includes('dates=20261201T100000Z%2F20261201T103000Z'))
    const ics = archivoIcs(evento)
    comprobar('el .ics es un evento válido con la coma escapada', ics.includes('BEGIN:VEVENT') && ics.includes('DTSTART:20261201T100000Z') && ics.includes('LOCATION:Calle Mayor\\, 3'))

    // De punta a punta contra la base de datos.
    const [orgR] = await db.insert(organizations).values({ nombre: 'Peluquería prueba', plan: 'ESENCIAL' }).returning({ id: organizations.id })
    const [pagR] = await db
      .insert(pages)
      .values({ orgId: orgR.id, slug: `reservas-${sufijo}`, titulo: 'Peluquería Prueba', estado: 'PUBLICADA' })
      .returning({ id: pages.id })
    const dentroDeUnaSemana = new Date(Date.now() + 7 * 86_400_000)
    const diaR = new Intl.DateTimeFormat('en-CA', { timeZone: 'Atlantic/Canary' }).format(dentroDeUnaSemana)
    const todosLosDias = { lun: '10:00-11:00', mar: '10:00-11:00', mie: '10:00-11:00', jue: '10:00-11:00', vie: '10:00-11:00', sab: '10:00-11:00', dom: '10:00-11:00' }
    const [bloqueR] = await db
      .insert(blocks)
      .values({ pageId: pagR.id, tipo: 'RESERVA', orden: 0, config: { ...config, dias: todosLosDias } })
      .returning({ id: blocks.id })
    const ctx = await contextoReserva(bloqueR.id, pagR.id)
    comprobar('el bloque de una página publicada admite reservas', Boolean(ctx))
    comprobar('un bloque de otra página no', (await contextoReserva(bloqueR.id, 'otra')) === null)

    const inicio = instanteLocal(diaR, 600, 'Atlantic/Canary').toISOString()
    const cab = { referer: null, userAgent: UA.igIos }
    const [r1, r2] = await Promise.all([
      reservar(ctx!, { inicio, nombre: 'Lucía', telefono: '600111222', email: 'lucia@prueba.test' }, cab),
      reservar(ctx!, { inicio, nombre: 'Pedro', telefono: '600333444' }, cab),
    ])
    comprobar('dos personas a la misma hora a la vez: entra solo una', [r1, r2].filter((r) => r.ok).length === 1 && [r1, r2].some((r) => !r.ok && r.codigo === 'ocupado'))
    const ok = (r1.ok ? r1 : r2) as Extract<typeof r1, { ok: true }>
    const [leadR] = await db.select().from(tablaLeads).where(eq(tablaLeads.id, ok.leadId))
    comprobar('la cita entra en el pipeline en «Cita» con la red de la que vino', leadR.etapa === 'CITA' && leadR.origen === 'instagram' && Boolean(leadR.datos.cita))
    const convR = await db.select().from(tablaConversiones).where(and(eq(tablaConversiones.pageId, pagR.id), eq(tablaConversiones.tipo, 'CITA')))
    comprobar('cuenta como conversión de cita', convR.length === 1)
    const otraVez = await reservar(ctx!, { inicio, nombre: 'Ana', telefono: '600' }, cab)
    comprobar('la hora cogida ya no se puede reservar', !otraVez.ok && otraVez.codigo === 'ocupado')
    const sinDatos = await reservar(ctx!, { inicio: instanteLocal(diaR, 630, 'Atlantic/Canary').toISOString(), nombre: 'Ana' }, cab)
    comprobar('sin teléfono ni correo no se reserva', !sinDatos.ok && sinDatos.codigo === 'datos')
    const inventada = await reservar(ctx!, { inicio: instanteLocal(diaR, 645, 'Atlantic/Canary').toISOString(), nombre: 'Ana', telefono: '600' }, cab)
    comprobar('una hora fuera de los huecos (10:45) se rechaza', !inventada.ok)

    await db.update(tablaCitas).set({ estado: 'CANCELADA' }).where(eq(tablaCitas.pageId, pagR.id))
    const trasCancelar = await reservar(ctx!, { inicio, nombre: 'Ana', telefono: '600' }, cab)
    comprobar('una cita cancelada libera la hora', trasCancelar.ok)

    await db.delete(organizations).where(eq(organizations.id, orgR.id))
  }

  // ── 16 · Colaboradores (afiliados) ──────────────────────────────────────
  console.log('\n━━━ 16. Colaboradores ━━━')
  {
    comprobar('el código se normaliza: mayúsculas, sin tildes ni espacios', normalizarCodigo(' ána 20 ') === 'ANA20')
    comprobar('20 % de 6,99 € son 1,40 €', calcularComision('PORCENTAJE', 2000, 699) === 140)
    comprobar('un fijo de 2,50 € por cuota', calcularComision('FIJO', 250, 1499) === 250)
    comprobar('una cuota de 0 € (los días gratis) no genera nada', calcularComision('PORCENTAJE', 2000, 0) === 0 && calcularComision('FIJO', 250, 0) === 0)
    const hace13 = new Date(); hace13.setMonth(hace13.getMonth() - 13)
    comprobar('con 12 meses, el mes 13 ya no cuenta; con 0, siempre', !dentroDelPlazo(hace13, 12) && dentroDelPlazo(hace13, 0))

    const codigo = `PRB${sufijo}`.toUpperCase()
    const a = await crearAfiliado({ codigo, nombre: 'Colaborador prueba', tipo: 'PORCENTAJE', cantidad: 20, meses: 12 })
    comprobar('se da de alta un colaborador', a.ok)
    const repetido = await crearAfiliado({ codigo: codigo.toLowerCase(), nombre: 'Otro', tipo: 'FIJO', cantidad: 5, meses: 0 })
    comprobar('no puede haber dos con el mismo código', !repetido.ok)
    const malo = await crearAfiliado({ codigo: 'X', nombre: '', tipo: 'PORCENTAJE', cantidad: 150, meses: 0 })
    comprobar('se rechaza un código corto o un porcentaje de más de 100', !malo.ok)
    const afiliadoId = a.ok ? a.datos.id : ''

    const [orgA] = await db.insert(organizations).values({ nombre: 'Cliente de colaborador', plan: 'ESENCIAL', stripeSubscriptionId: `sub_af_${sufijo}` }).returning({ id: organizations.id })
    const asig = await asignarAfiliado(orgA.id, ` ${codigo.toLowerCase()} `)
    comprobar('el código del cliente lo liga al colaborador', asig.asignado === true)
    const otraVez = await asignarAfiliado(orgA.id, 'OTROCODIGO')
    comprobar('la primera atribución manda: un segundo código no la pisa', otraVez.asignado === false)

    const evento = {
      id: 'evt', type: 'invoice.paid',
      data: { object: { id: `in_${sufijo}`, customer: 'cus_x', total_excluding_tax: 699, amount_paid: 748, tax: 49, parent: { subscription_details: { subscription: `sub_af_${sufijo}`, metadata: { orgId: orgA.id } } } } },
    }
    const sesionLink = { id: 'evt', type: 'checkout.session.completed', data: { object: { mode: 'subscription', subscription: 'sub_l', customer: 'cus_l', customer_details: { email: 'x@prueba.test' }, metadata: {}, custom_fields: [{ key: 'cdigodecolaborador', label: { custom: 'Código de colaborador', type: 'custom' }, text: { value: ' laura20 ' } }] } } }
    comprobar('se lee el código del campo del payment link aunque Stripe cambie la clave', pagoPorEnlace(sesionLink)?.codigoAfiliado === ' laura20 ')
    const f = facturaPagada(evento)
    comprobar('de una factura pagada se lee la cuenta y la cuota sin IGIC', f?.orgId === orgA.id && f?.baseCentimos === 699 && f?.subscriptionId === `sub_af_${sufijo}`)
    const conIgicDentro = facturaPagada({ id: 'evt', type: 'invoice.paid', data: { object: { id: 'in_x', total_excluding_tax: 699, amount_paid: 699, tax: 0 } } } as typeof evento)
    comprobar('con el IGIC incluido en el precio, la comisión va sobre 6,53 € (6,99 sin el 7 %)', conIgicDentro?.baseCentimos === 653)
    const r1 = await registrarComision(orgA.id, { id: f!.id, baseCentimos: f!.baseCentimos })
    comprobar('cada cuota pagada apunta la comisión', r1.apuntada && r1.comisionCentimos === 140)
    const r2 = await registrarComision(orgA.id, { id: f!.id, baseCentimos: f!.baseCentimos })
    comprobar('el mismo webhook dos veces no la duplica', !r2.apuntada)
    const r0 = await registrarComision(orgA.id, { id: `in_prueba_${sufijo}`, baseCentimos: 0 })
    comprobar('la factura de 0 € de los días gratis no genera comisión', !r0.apuntada)

    const resumen = (await listarAfiliados()).find((x) => x.id === afiliadoId)
    comprobar('le debemos lo apuntado y se ve su cliente', resumen?.pendienteCentimos === 140 && resumen?.clientes === 1)
    const pago = await marcarPagadas(afiliadoId)
    const tras = (await listarAfiliados()).find((x) => x.id === afiliadoId)
    comprobar('al pagarle, pasa de pendiente a pagado', pago.marcadas === 1 && tras?.pendienteCentimos === 0 && tras?.pagadoCentimos === 140)

    await editarAfiliado(afiliadoId, { codigo, nombre: 'Colaborador prueba', tipo: 'PORCENTAJE', cantidad: 20, meses: 12, activo: false })
    const r3 = await registrarComision(orgA.id, { id: `in2_${sufijo}`, baseCentimos: 699 })
    comprobar('desactivado, sus clientes ya no generan comisión', !r3.apuntada)

    const [orgB] = await db.insert(organizations).values({ nombre: 'Código mal escrito' }).returning({ id: organizations.id })
    await asignarAfiliado(orgB.id, 'NOEXISTE123')
    const [b] = await db.select().from(organizations).where(eq(organizations.id, orgB.id))
    comprobar('un código que no existe se guarda para revisarlo a mano', b.afiliadoCodigo === 'NOEXISTE123' && b.afiliadoId === null)

    await db.delete(organizations).where(inArray(organizations.id, [orgA.id, orgB.id]))
    await db.delete(tablaComisiones).where(eq(tablaComisiones.afiliadoId, afiliadoId))
    await db.delete(tablaAfiliados).where(eq(tablaAfiliados.id, afiliadoId))
  }

  console.log(
    `\n${fallos === 0 ? '✅' : '❌'}  ${pasos - fallos}/${pasos} comprobaciones correctas\n`,
  )
  if (fallos > 0) process.exitCode = 1
}

main()
  .catch((error) => {
    console.error('\n💥 La prueba ha fallado:', error)
    process.exitCode = 1
  })
  .finally(() => pool.end())
