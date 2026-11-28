# MER · ZAHO Inventario (Supabase / PostgreSQL)

Script ejecutable: [`supabase/migrations/20261117000001_esquema_inicial.sql`](../supabase/migrations/20261117000001_esquema_inicial.sql)
Datos iniciales: [`supabase/seed.sql`](../supabase/seed.sql)

## Cómo ejecutarlo

**Opción A — Panel de Supabase**
1. Supabase → **SQL Editor** → New query → pega todo el archivo de migración → **Run**.
2. Nueva query → pega `supabase/migrations/20261117000002_eliminar_usuarios.sql` → **Run** (permite eliminar usuarios conservando su historial).
3. Nueva query → pega `supabase/migrations/20261117000003_caja.sql` → **Run** (módulo de Caja: cuentas de dinero, libro de caja, traslados y arqueos; renombra el permiso Salidas → Caja).
4. Nueva query → pega `supabase/migrations/20261117000004_sin_recargo_credito_y_mora.sql` → **Run** (quita el recargo por crédito y agrega el recargo por mora en cartera).
4a. Nueva query → pega `supabase/migrations/20261120000005_marcas.sql` → **Run** (color de marca, permiso para crear marcas desde Proveedores y marcas iniciales Nike, Adidas y Calvin Klein).
4b. Nueva query → pega `supabase/migrations/20261120000006_proveedores_datos.sql` → **Run** (NIT o cédula, correo y dirección del proveedor).
4c. Nueva query → pega `supabase/migrations/20261120000007_sin_pedido_automatico.sql` → **Run** (retira el pedido automático a proveedores; el historial se conserva).
4d. Nueva query → pega `supabase/migrations/20261120000008_modulo_pedidos.sql` → **Run** (módulo Pedidos con permisos propios; los roles con permisos de Proveedores los reciben también en Pedidos).
4e. Nueva query → pega `supabase/migrations/20261120000009_categorias.sql` → **Run** (agrega la categoría Zapatos; las demás se crean desde la app).
4f. Nueva query → pega `supabase/migrations/20261120000010_recibir_pedido.sql` → **Run** (recibir pedidos con las cantidades que realmente llegaron; suma al stock existente).
4g. Nueva query → pega `seed.sql` → **Run** (solo configuración y catálogos; se puede repetir sin duplicar).
4h. Nueva query → pega `supabase/migrations/20261123000011_flujo_contable.sql` → **Run** (flujo contable: saldos iniciales, compras, cuentas por pagar, gastos por concepto, movimientos de dinero, costo promedio y reporte del ejercicio. Ver «Flujo contable» abajo). Se puede volver a ejecutar.
4i. Nueva query → pega `supabase/migrations/20261124000012_cuadre_estricto.sql` → **Run** (cuadre estricto: descuento a cliente y deuda incobrable como gasto, y bloqueo en la base de todo cambio manual que descuadre). Se puede volver a ejecutar.
4j. Nueva query → pega `supabase/migrations/20261128000013_apertura_importar.sql` → **Run** (carga por archivo CSV en Saldos iniciales: el inventario guarda código, categoría, talla y stock mínimo, y la cartera inicial crea el plan de cuotas de cada deuda según su frecuencia y número de cuotas, con concepto mercancía (cuenta por cobrar) o préstamo (préstamo por recuperar)). Se puede volver a ejecutar.
4k. Nueva query → pega `supabase/migrations/20261128000014_ajustar_saldo_inicial.sql` → **Run** (el administrador puede corregir el dinero inicial de Caja, Nequi y Bancolombia después de la apertura; ajusta el patrimonio inicial y deja historial en `ajustes_saldo_inicial`). Se puede volver a ejecutar.
5. **Authentication → Users → Add user**: crea tu usuario. El **primer** usuario queda como **Administrador**; los demás se crean desde la app (módulo Usuarios).
6. Despliega la Edge Function que crea usuarios (requiere el CLI vinculado al proyecto, ver opción B): `npx supabase functions deploy admin-usuarios`.
7. Recomendado: **Authentication → Providers → Email → desactiva "Allow new users to sign up"**. Aunque alguien se registre por su cuenta, su perfil queda inactivo y sin rol.
8. Verifica: pega [`supabase/verificacion.sql`](../supabase/verificacion.sql) en el SQL Editor → **Run**. Todos los chequeos deben salir ✅.
8b. Flujo contable: con la base vacía (recién limpiada, sin saldos iniciales), pega [`supabase/verificacion_flujo.sql`](../supabase/verificacion_flujo.sql) → **Run**. Carga datos de prueba (saldos iniciales, 2 compras, 3 ventas, 1 abono, 1 pago a proveedor, 2 gastos), verifica que el inventario, los saldos y el patrimonio cuadren, y **deshace todo**: no deja datos.
9. Para **borrar todos los datos** y dejar solo un usuario administrador: [`supabase/limpieza.sql`](../supabase/limpieza.sql) (cambia el correo al inicio del script; requiere la migración 11). No se puede deshacer. Después, entra a la app → **Saldos iniciales**.

**Opción B — Supabase CLI**
```bash
npx supabase link --project-ref <tu-ref>
npx supabase db push          # aplica supabase/migrations
npx supabase db reset         # (local) aplica migraciones + seed.sql
npx supabase gen types typescript --linked > src/infrastructure/supabase/database.types.ts
```

## Diagrama

```mermaid
erDiagram
  roles ||--o{ perfiles : ""
  roles ||--o{ rol_permisos : ""
  permisos ||--o{ rol_permisos : ""
  perfiles }o--o| comerciales : "es"
  marcas ||--o{ productos : ""
  categorias ||--o{ productos : ""
  productos ||--o{ existencias : "stock por bodega"
  bodegas ||--o{ existencias : ""
  productos ||--o{ movimientos_inventario : "kardex"
  bodegas ||--o{ movimientos_inventario : ""
  proveedores ||--o{ proveedor_marcas : ""
  marcas ||--o| proveedor_marcas : "1 proveedor por marca"

  clientes ||--o{ ventas : ""
  comerciales ||--o{ ventas : ""
  ventas ||--|{ venta_items : ""
  productos ||--o{ venta_items : ""
  ventas ||--o{ movimientos_inventario : ""

  ventas ||--o| cuentas_cobrar : "crédito"
  salidas ||--o| cuentas_cobrar : "préstamo"
  clientes ||--o{ cuentas_cobrar : ""
  cuentas_cobrar ||--o{ planes_pago : "1 vigente"
  planes_pago ||--|{ cuotas : ""
  cuentas_cobrar ||--o{ abonos : ""
  abonos ||--o{ abono_aplicaciones : ""
  cuotas ||--o{ abono_aplicaciones : ""
  cuentas_cobrar ||--o{ gestiones_cobro : ""
  metodos_pago ||--o{ abonos : ""
  metodos_pago ||--o{ salidas : ""

  proveedores ||--o{ pedidos : ""
  bodegas ||--o{ pedidos : "destino"
  pedidos ||--|{ pedido_items : ""
  productos ||--o{ pedido_items : ""
  pedidos ||--o{ movimientos_inventario : "recepción"

  productos {
    uuid id PK
    text codigo UK
    text nombre
    uuid marca_id FK
    uuid categoria_id FK
    text talla
    text color
    numeric costo
    numeric precio
  }
  existencias {
    uuid producto_id PK,FK
    uuid bodega_id PK,FK
    int stock "CHECK >= 0"
    int stock_minimo
  }
  movimientos_inventario {
    bigint id PK
    uuid producto_id FK
    uuid bodega_id FK
    enum tipo
    int cantidad "+ entra / - sale"
    uuid venta_id FK
    uuid pedido_id FK
  }
  ventas {
    uuid id PK
    bigint numero UK
    text codigo "V-1001"
    date fecha
    uuid cliente_id FK
    text cliente_nombre
    uuid comercial_id FK
    enum forma_pago
    numeric recargo_pct
  }
  venta_items {
    uuid id PK
    uuid venta_id FK
    uuid producto_id FK
    uuid bodega_id FK
    int cantidad
    numeric precio_base
    numeric precio_unitario
    numeric costo_unitario
  }
  cuentas_cobrar {
    uuid id PK
    enum tipo "venta | prestamo | manual"
    uuid venta_id FK,UK
    uuid salida_id FK,UK
    uuid cliente_id FK
    date fecha_vencimiento
    numeric valor_total
  }
  planes_pago {
    uuid id PK
    uuid cuenta_id FK
    enum frecuencia
    bool vigente
  }
  cuotas {
    uuid id PK
    uuid plan_id FK
    smallint numero
    date fecha_vencimiento
    numeric valor
  }
  abonos {
    uuid id PK
    uuid cuenta_id FK
    uuid plan_id FK
    date fecha
    numeric valor
    uuid metodo_pago_id FK
  }
  salidas {
    uuid id PK
    text codigo "G-01"
    enum tipo
    numeric valor
    text comprobante_path
  }
  pedidos {
    uuid id PK
    text codigo "O-101"
    uuid proveedor_id FK
    enum estado
    bool automatico
  }
```

## Flujo contable (migración 11)

`saldos iniciales → compras → inventario → ventas → gastos → reportes → cierre del ejercicio`

| Regla | Cómo se cumple |
|---|---|
| Inventario sin marca, color ni bodega | Columnas opcionales (no se borraron). Una sola ubicación interna (`app.bodega_principal()`). `v_inventario` da una fila por producto. |
| Nadie edita el inventario a mano | Sin políticas de escritura en `productos`, `existencias` y `movimientos_inventario`; `ajustar_stock`, `trasladar_stock`, `crear_producto`, `avanzar_pedido` y `recibir_pedido` revocadas. Solo `registrar_compra`, `registrar_venta`, `anular_venta` y `cargar_saldos_iniciales` lo mueven. |
| Costo promedio ponderado | Cada producto lleva `valor_inventario`; cada movimiento del kardex trae `valor` (+ compra a costo, − costo de lo vendido). `costo = valor / cantidad`. La venta guarda `costo_total` por línea (la última unidad se lleva el valor que queda: sin descuadres por redondeo). |
| 3 cuentas de dinero | Caja, Nequi y Bancolombia (las demás se desactivan). Medios de pago = cuentas. |
| Todo movimiento de dinero en una tabla | `movimientos_dinero` (fecha, cuenta, ingreso/egreso, origen, valor, documento de origen con FK en cascada). Ventas de contado y compras de contado lo insertan en su RPC; abonos, pagos a proveedores, gastos y traslados por trigger. `v_libro_caja` y `v_saldos_caja` leen solo de ahí. |
| Operaciones atómicas | Cada operación es una función RPC (una transacción). |
| Saldos iniciales una sola vez | Tabla `apertura` (fila única). Las operaciones exigen apertura y fecha ≥ apertura (`app.exigir_apertura`). |
| Arqueo | Solo registra la diferencia; ya no crea ajustes. |
| Cuadre estricto (migración 12) | Nada cambia el patrimonio sin una operación contable. Para bajar una deuda se usa `registrar_ajuste_cartera` (descuento o incobrable): un abono con `ajuste` que no mueve dinero y es gasto del periodo. La base rechaza: cambiar valor/tipo/fecha de una cuenta por cobrar o borrarla, editar o borrar ventas fuera de `anular_venta`, editar gastos, crear "otros ingresos", editar cuentas de dinero y crear cuentas manuales. Lo que cuadra solo sigue permitido: anular venta, borrar un gasto, quitar un recargo, borrar un traslado. El reporte además compara el inventario con su kardex. |

| Tabla / vista nueva | Para qué sirve |
|---|---|
| `apertura` | Fecha y patrimonio inicial. |
| `compras`, `compra_items` | Factura de compra con varios productos (costo, precio contado, precio crédito). |
| `cuentas_pagar`, `pagos_proveedor`, `v_cuentas_pagar` | Deudas con proveedores (compras a crédito y saldos iniciales) y sus pagos. |
| `conceptos_gasto` | Lista editable: Arriendo, Servicios, Transporte, Nómina, Otros. `salidas.concepto_gasto_id`. |
| `movimientos_dinero` | Fuente única de los saldos de Caja, Nequi y Bancolombia. |
| `v_kardex` | Historial por producto con saldo acumulado en unidades y valor. |

| RPC | Qué hace |
|---|---|
| `cargar_saldos_iniciales(p)` | Dinero, inventario, cartera y cuentas por pagar iniciales. Una sola vez (`configuracion.editar`). |
| `registrar_compra(p)` | Crea productos nuevos, suma inventario y valor, actualiza precios; contado → sale dinero, crédito → cuenta por pagar (`compras.crear`). |
| `registrar_pago_proveedor(...)` | Abono o pago total a una cuenta por pagar (`compras.crear`). |
| `registrar_venta(p)` | Fecha, precio editable por línea, valida stock, costo del momento; contado → entra dinero, crédito → cartera (+ abono inicial y plan). |
| `registrar_abono(...)` | Abono a cartera con fecha y cuenta de dinero. |
| `registrar_gasto(...)` | Gasto con concepto; sale el dinero. |
| `registrar_ajuste_cartera(...)` | Descuento al cliente o deuda incobrable: baja la deuda (repartida en cuotas), no mueve dinero, es gasto (`cartera.editar`). |
| `reporte_ejercicio(desde, hasta)` | Estado de resultados, balance inicial y final, movimiento de cada cuenta, resumen (top 10, clientes y proveedores con saldo) y cuadre `patrimonio inicial + utilidad = patrimonio final` (`reportes.ver`). |

## Diccionario de entidades

| Grupo | Tabla | Para qué sirve |
|---|---|---|
| Seguridad | `permisos` | Catálogo fijo módulo × acción (`ventas.crear`, `inventario.editar`…). Lo define el código. |
| | `roles`, `rol_permisos` | Roles creados desde la app con su lista de permisos. `Administrador` (sistema) tiene acceso total. |
| | `perfiles` | Usuario de Supabase Auth + rol + comercial vinculado + activo. |
| Catálogos | `marcas`, `categorias`, `bodegas`, `metodos_pago` | Listas que antes estaban fijas en `constants.ts`. Ahora se administran sin tocar código. |
| | `configuracion` | Fila única: recargo por crédito (10 %), resumen diario, días para "vence pronto". |
| | `plantillas_mensaje` | Textos de WhatsApp (`{nombre}`, `${saldo}`, `{fecha}`). |
| Maestros | `clientes`, `comerciales`, `proveedores`, `proveedor_marcas` | Igual que en la app; cada marca la surte un solo proveedor. |
| Inventario | `productos` | La referencia (código, talla, color, costo, precio). |
| | `existencias` | Stock y mínimo **por bodega**. Reemplaza el duplicar productos al trasladar. |
| | `movimientos_inventario` | Kardex. **El stock solo cambia insertando movimientos** (venta, ajuste, traslado, recepción…). Da trazabilidad completa. |
| Ventas | `ventas`, `venta_items` | Cada ítem guarda precio de lista, precio cobrado (con recargo) y costo del momento → utilidad histórica exacta. |
| Cartera | `cuentas_cobrar` | Unifica crédito de venta, préstamo y deuda manual (restricciones `CHECK` por tipo). |
| | `planes_pago`, `cuotas` | Un plan vigente por cuenta; al rehacer el plan el anterior queda como historial. |
| | `abonos`, `abono_aplicaciones` | Cada abono y cómo se repartió entre las cuotas. |
| | `gestiones_cobro` | Llamadas, WhatsApp, promesas de pago. |
| | `recargos_cartera` | Recargos por mora a cuentas vencidas (porcentaje sobre lo vencido o valor fijo). Suman al saldo y a la cuota atrasada. Las ventas a crédito no llevan recargo. |
| Caja | `cuentas_dinero` | Efectivo, Nequi, bancos… con saldo inicial y fecha de apertura. Cada medio de pago (`metodos_pago.cuenta_id`) entra a una cuenta. |
| | `movimientos_caja` | Otros ingresos, traslados entre cuentas y ajustes de arqueo. Ventas, abonos y salidas NO se copian aquí: el libro (`v_libro_caja`) los toma de su tabla. |
| | `cierres_caja` | Arqueos: saldo del sistema contra dinero contado (con conteo de billetes) y su diferencia. |
| | `salidas` | Gastos y préstamos otorgados; comprobante en Storage (bucket `comprobantes`). |
| Compras | `pedidos`, `pedido_items` | Enviado → Confirmado → Recibido (al recibir suma stock por kardex). |

## Lógica en la base de datos

| Tipo | Nombre | Qué hace |
|---|---|---|
| Trigger | `tg_movimiento_stock` | Aplica cada movimiento a `existencias`; el `CHECK stock >= 0` impide vender sin stock. |
| Trigger | ~~`tg_existencias_pedido_auto`~~ | Retirado en la migración 7: ya no se crean pedidos automáticos. |
| Trigger | `tg_auth_nuevo_usuario` | Crea el perfil: el primero es Administrador; los demás toman el rol de `app_metadata` (solo la service key lo escribe). |
| Trigger | `tg_perfiles_admin`, `tg_perfiles_cambios`, `tg_roles_proteger` | Siempre queda un admin activo; nadie cambia su propio rol ni se desactiva; solo un admin asigna administradores; los roles de sistema no se borran. |
| RPC | `mi_sesion()` | Perfil, rol y permisos efectivos del usuario conectado (para el front). |
| RPC | `guardar_rol(...)` | Rol + permisos en una transacción. |
| Edge Function | `admin-usuarios` | Crear usuario, cambiar contraseña, activar/desactivar (usa la service key en el servidor). |
| RPC | `registrar_venta(jsonb)` | Venta + ítems + kardex + cuenta + abono inicial + plan, en una transacción. |
| RPC | `anular_venta(uuid)` | Devuelve el stock y borra la venta (y su cuenta). |
| RPC | `registrar_abono(...)` | Valida saldo y guarda el abono con su reparto por cuotas. |
| RPC | `aplicar_plan(...)` | Reemplaza el plan vigente. |
| RPC | `registrar_prestamo(...)` | Salida + cuenta por cobrar. |
| RPC | `registrar_cuenta_manual(jsonb)` | Deuda manual con abono inicial y plan. |
| RPC | `ajustar_stock`, `trasladar_stock`, `avanzar_pedido`, `crear_producto` | Operaciones de inventario vía kardex. |
| Vista | `v_inventario` | Producto × bodega con estado (disponible / bajo / agotado). |
| Vista | `v_ventas` | Total, costo, utilidad, unidades por venta. |
| Vista | `v_cartera` | Total, pagado, saldo, próxima cuota, días y estado. |
| Vista | `v_flujo_caja` | Ingresos y egresos por fecha para el balance. |

## Seguridad (RLS por permisos)

- Todas las tablas tienen RLS. Leer: cualquier usuario activo, excepto `salidas` (requiere `salidas.ver` o `reportes.ver`) y `perfiles` (el propio o `usuarios.ver`).
- Escribir directo en tablas: `INSERT` → `<módulo>.crear`, `UPDATE` → `<módulo>.editar`, `DELETE` → `<módulo>.eliminar`.
- Las RPC son `security definer` y validan su permiso con `app.exigir()`: por ejemplo `registrar_venta` exige `ventas.crear` y escribe también en cartera e inventario.
- Un usuario sin rol o inactivo no ve ni escribe nada.

| Acción en la app | Permiso |
|---|---|
| Registrar venta / anular venta | `ventas.crear` / `ventas.eliminar` |
| Abono, cuenta manual / plan de pagos | `cartera.crear` / `cartera.editar` |
| Crear producto / ajustar o trasladar stock | `inventario.crear` / `inventario.editar` |
| Confirmar o recibir pedido | `pedidos.editar` |
| Gasto o préstamo | `salidas.crear` |
| Crear usuario / editar usuario o rol / activar-desactivar | `usuarios.crear` / `usuarios.editar` / `usuarios.eliminar` |
