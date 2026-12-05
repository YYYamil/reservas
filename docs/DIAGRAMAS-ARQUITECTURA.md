# Diagramas de arquitectura y flujo

Los diagramas están escritos en Mermaid para poder versionarlos junto con el código.

## Arquitectura general

```mermaid
flowchart LR
    U[Usuario navegador] --> WEB[Nginx / servidor web]
    WEB --> UI[HTML CSS JS v2 en raíz]
    UI --> API[api/index.php]
    API --> DB[(PostgreSQL reserva_albergue)]
    API --> FS[(comprobantes/ e imágenes)]
    API --> SMTP[SMTP Resend]
    ADMIN[Panel admin] --> API
    CRON[Cron interno] --> API
    DEV[Desarrollo local] -. túnel SSH .-> DBDEV[(reserva_albergue_dev)]
```

## Flujo de reserva de visita

```mermaid
sequenceDiagram
    actor Usuario
    participant Home as index.html + index.js
    participant Reserva as reservar.html + reservar.js
    participant API as api/index.php
    participant DB as PostgreSQL
    participant Mail as notificaciones/SMTP

    Usuario->>Home: Elige albergue, modalidad y cantidad
    Home->>Reserva: reservar.html?albergue=&modalidad=&cantidad=
    Reserva->>API: obtenerDisponibilidadDia
    API->>DB: Lee cupo y reservas activas
    DB-->>API: capacidad, ocupados, disponibles
    API-->>Reserva: Disponibilidad
    Usuario->>Reserva: Selecciona fecha y horarios + datos
    Reserva->>API: POST crearReserva
    API->>DB: Transacción + bloqueo de albergue + revalidación
    API->>DB: Inserta Pre-Reserva y notificación pendiente
    DB-->>API: Código público y monto
    API->>Mail: Intenta envío o deja outbox
    API-->>Reserva: R-XXXXXX, monto, vencimiento
    Reserva-->>Usuario: Confirmación inline + enlace de pago
```

## Flujo de alojamiento y comprobante

```mermaid
flowchart TD
    A[Elegir camas y delegación] --> B[Consultar disponibilidad mensual]
    B --> C[Seleccionar rango consecutivo, máximo 4 días]
    C --> D{Revalidación día por día}
    D -- sin cupo --> E[Mostrar error y no avanzar]
    D -- disponible --> F[Completar datos y aceptar reglamento]
    F --> G[POST crearReservaAlojamiento]
    G --> H[(Inserta reserva + días en transacción)]
    H --> I[Estado Pre-Reserva]
    I --> J[Subir comprobante]
    J --> K{MIME PDF/JPG/PNG y plazo vigente}
    K -- no --> L[Rechazar]
    K -- sí --> M[(Guardar archivo + fila comprobante)]
    M --> N[Estado Comprobar]
    N --> O{Panel administrativo}
    O -- aprobar --> P[Confirmado]
    O -- rechazar --> I
    O -- anular --> Q[Cancelado]
```

## Estados de una reserva

```mermaid
stateDiagram-v2
    [*] --> PreReserva: crearReserva
    PreReserva --> Comprobar: comprobante válido
    PreReserva --> Cancelado: cancelar sin pago
    PreReserva --> Vencido: vence pago
    Comprobar --> Confirmado: admin aprueba
    Comprobar --> PreReserva: admin rechaza comprobante
    Comprobar --> Devolver: cancelación paga
    Confirmado --> Devolver: cancelación antes del ingreso
    Confirmado --> Finalizado: pasa el ingreso/estadía
    PreReserva --> Cancelado: admin anula
    Comprobar --> Cancelado: admin anula
    Devolver --> Cancelado: admin registra devolución
    Devolver --> Cancelado: sin devolución pendiente
    Cancelado --> [*]
    Vencido --> [*]
    Finalizado --> [*]
```

## Estructura del proyecto

```mermaid
flowchart TB
    ROOT[Repositorio]
    ROOT --> PUBLIC[Páginas públicas]
    PUBLIC --> INDEX[index.html]
    PUBLIC --> RES[reservar.html]
    PUBLIC --> MIRE[mi-reserva.html]
    PUBLIC --> PAGO[pago.html]
    PUBLIC --> CONF[confirmacion.html]
    ROOT --> ASSETS[assets/]
    ASSETS --> CSS[css: tokens, base, components, wizard, pago]
    ASSETS --> JS[js: app, index, reservar, pago, mi-reserva, validacion]
    ASSETS --> IMG[img: marca y albergues]
    ROOT --> API[api/]
    API --> ROUTER[index.php]
    API --> SUPPORT[db.php, notificaciones.php, reservas_estado.php]
    API --> MIG[migrations/]
    API --> TESTS[tests/]
    ROOT --> ADMIN[admin/ panel separado]
    ROOT --> DOCS[docs/ contratos, checklist, diagramas]
    ROOT --> STORAGE[comprobantes/ y Img/albergues/]
```

## Herramientas para visualizar Mermaid

- **Mermaid Live Editor:** https://mermaid.live — pegar el bloque y exportar PNG/SVG/PDF.
- **Visual Studio Code:** instalar la extensión `Markdown Preview Mermaid Support` y abrir la vista previa Markdown.
- **GitHub/GitLab:** renderizan Mermaid directamente en archivos `.md`.
- **Obsidian:** soporta bloques Mermaid de forma nativa.
- **draw.io / diagrams.net:** permite insertar Mermaid desde `Arrange` → `Insert` → `Advanced` → `Mermaid` según la versión.
- **Mermaid CLI:** para automatización conviene separar cada bloque en un archivo `.mmd` y ejecutar `npx @mermaid-js/mermaid-cli -i flujo.mmd -o flujo.svg`.
