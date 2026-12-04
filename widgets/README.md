# Widgets de perfil propios ("Gefy Glass")

Generador sin dependencias (Node 20+, solo `fetch` y `node:test`) que consulta la API GraphQL de GitHub y escribe los SVG del README. Reemplaza a `github-readme-stats`, `github-pr-stats`, `streak-stats`, `capsule-render`, `readme-typing-svg`, `skillicons` y los badges de shields. Diseño de Davinci (`Shared/gh-profile-widgets/diseno/`), portado a módulos.

```
widgets/
  config.json        usuario, stack, límites
  assets/            logos (simple-icons, CC0)
  src/
    github.js        cliente GraphQL (reintentos, paginación) y fetchProfile
    avatars.js       descarga avatares como data: URI (solo hosts de GitHub, tipos de imagen, <= 12 KB)
    compute.js       cálculos puros: racha, lenguajes, PRs por repo, stats, calendario (GitHub + Forgejo)
    model.js         arma el contrato de datos del diseño (forma de test/fixtures/sample.json)
    glass.js         plantillas SVG (hero, stack, prs, stats, langs, streak, calendar) + variantes móviles + marco para la snake
    index.js         orquestador y CLI; DEFINITIONS (qué cuenta cada número)
  forgejo-snapshot.json  PRs, stars, avatar y commits por día de XCL en git.xcl.st (el repo ya no está en GitHub)
  scripts/forgejo.mjs    refresca ese snapshot con la API de Forgejo (lo corre la Action)
  test/              node --test (SVG con datos vacíos, enormes y hostiles)
```

## XCL (Forgejo)

XCL se mudó de GitHub a `https://git.xcl.st/xcl/xcl` y el repo ya no existe en la API de GitHub. Sus PRs y estrellas salen de `forgejo-snapshot.json` (mismo formato que usa el portfolio) y se suman a los PRs ajenos en `groupPullRequests({ extraRepos })`. La instancia pide sesión: `scripts/forgejo.mjs` la consulta con `FORGEJO_TOKEN` (scope `read:repository`) antes de generar los SVG y reescribe `total`, `merged`, `stars`, los títulos de las últimas PRs y los commits por email y por día. Sin token, o si la API falla, se usa el snapshot versionado y el build no se rompe.

El avatar de XCL va embebido (`avatarDataUri`) porque `/repo-avatars` también pide sesión.

Los commits van por email (`commits.byEmail` / `days`): la misma persona commiteó con `hi@gefy.dev`, dos noreply de GitHub y `gena@comidolar.com.ar`. Para no duplicar, solo se suman los commits hechos en Forgejo desde la migración (los anteriores ya los cuenta GitHub) y en el calendario se toma el máximo por día. PRs y estrellas no necesitan esto: se atribuyen a la cuenta, no al email.

## Uso

```
cd widgets && npm test
GITHUB_TOKEN=... node src/index.js --out dist                 # consulta la API
node src/index.js --out dist --fixture raw.json               # sin red, desde datos guardados
node src/index.js --out dist --save-raw raw.json              # guarda lo consultado
node src/index.js --out dist --fixture raw.json --sample      # con la marca "DATOS DE EJEMPLO"
```

Salida: `<widget>-{dark,light}.svg` (escritorio, hasta 850 px), `<widget>-m-{dark,light}.svg` (móvil, 340 px, todos los widgets) y `data.json`. El encabezado es estático (`assets/hero/`, diseño de Davinci) y se publica tal cual.

## Definición única de los números

Todos los widgets salen de la misma consulta y de las mismas funciones de `compute.js`; la definición viaja en `data.json`.

- **PRs (titular y widget por repo):** creados por la cuenta en repositorios **públicos ajenos** (de otras personas u organizaciones), en todos los estados. Los PRs en repos propios se muestran aparte como dato chico ("+ N in own repositories").
- **Repos del widget:** ordenados por PRs mergeados (desempate: PR más reciente), máximo 6, cada uno con sus 3 PRs más recientes por fecha de creación.
- **Commits:** públicos de los últimos 12 meses.
- **Estrellas:** repos públicos propios que no son forks. **Lenguajes:** bytes en esos mismos repos.
- **Racha:** días consecutivos con alguna contribución; el día en curso sin contribuciones todavía no corta la racha. Coincide con `streak-stats`.
- **Privados:** PRs, repos, lenguajes y estrellas usan solo repos públicos; nunca aparecen nombres, títulos ni lenguajes privados. No hay PAT: la Action usa solo `GITHUB_TOKEN`. **Excepción conocida:** la racha y el calendario salen del calendario de contribuciones de GitHub, que incluye contribuciones privadas anonimizadas (solo cantidades, sin nombres) si el perfil tiene activado "Include private contributions on my profile"; es el mismo número que ya muestra el perfil público. A ese calendario se le suman, por día, los commits de XCL en Forgejo (máximo entre las dos fuentes, nunca la suma: los commits hechos en GitHub antes de migrar están en las dos).

## Publicación

`.github/workflows/profile-widgets.yml` corre cada 6 h, a mano (`workflow_dispatch`) y en cada push a `main`: tests, snapshot de Forgejo (`scripts/forgejo.mjs`, con `FORGEJO_TOKEN`), snake (`platane/snk`), widgets, y publica todo como un único commit en la rama `widgets-output` (se reescribe cada vez: el historial de `main` no crece). Todas las acciones están fijadas por SHA. Si la snake falla o el snapshot de Forgejo no se puede refrescar, se conservan los SVG y los datos anteriores. El README referencia `https://raw.githubusercontent.com/gefydev/gefydev/widgets-output/...`. El cron solo se activa cuando el workflow está en la rama por defecto. `snake.yml` y la rama `output` quedan obsoletos (la snake ahora se genera acá).

## Calendario y snake dentro del marco de vidrio

- **Calendario (`calendar-*.svg`):** propio, no de terceros. Toma `d.calendar` (12 meses de días ya unificados de GitHub + Forgejo) y dibuja la grilla de cuadritos con la paleta de marca (5 niveles teal → azul → violeta), meses, total y leyenda Less/More. Reemplaza al 3D de `github-profile-3d-contrib`, que solo leía GitHub y por eso perdía los cuadritos de XCL al salir de GitHub.
- **Snake (`snake-*.svg`):** SVG de terceros; se conservan su animación y su paleta y se le quitan las animaciones en móvil.
- **Snake:** se prefijan sus clases y animaciones (`c`, `u`, `s` chocarían con las del marco) y se reemplaza su paleta por la de marca según el tema.
- La snake se incrusta en línea (no como `<image>`), porque pesa menos comprimida (~11 KB, gzip).

## Caché de las imágenes

Medido en github.com con el README de la rama: las imágenes de `raw.githubusercontent.com` del mismo repositorio se cargan **directo desde `raw.githubusercontent.com`, no a través de `camo`** (solo las de terceros, como el contador de visitas, pasan por `camo`). `raw` responde `Cache-Control: max-age=300`, así que un SVG nuevo se ve en el README en unos 5 minutos (más el caché del navegador), contra las 24 h de `max-age=86400` que mandaba `github-readme-stats`. Eso explica el "57" viejo. Verificado en la vista de archivo de la rama; no se pudo verificar en la página de perfil `github.com/gefydev` porque muestra el README de `main`, que este PR no toca.

## Responsive

El README elige con `<picture>`: hasta 1011 px de ancho de pantalla usa la variante móvil de 340 px (con la barra lateral de GitHub, a 768 px el README mide 398 px). Entre 1012 y 1279 px se ve la de escritorio reducida y su texto más chico queda por debajo de 11 px. Desde la rama de un PR, el workflow publica en `widgets-preview`; solo `main` escribe `widgets-output`.

## Cambiar el diseño

Cada widget es una función `(datos, tema) -> SVG` en `glass.js`; los temas (`THEMES`) y tamaños están ahí. Los cálculos y el contrato de datos (`model.js`) no se tocan. `test/svg.test.js` valida el XML de todos los widgets × temas × tamaños con datos de ejemplo, vacíos, enormes y hostiles.
