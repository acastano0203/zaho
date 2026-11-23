-- =====================================================================
--  ZAHO · Migración 11 · Flujo contable completo
--    saldos iniciales → compras → inventario → ventas → gastos → reportes → cierre
--
--   1. Inventario sin marca, color ni bodega (las columnas quedan, ya no son obligatorias).
--      Precio de contado (= precio) y precio a crédito. Costo promedio ponderado:
--      cada producto lleva el VALOR de su inventario y el costo = valor / cantidad.
--   2. El inventario solo se mueve con compras y ventas (se retiran los ajustes,
--      traslados, recepción de pedidos y creación manual de productos).
--   3. Dinero: solo Caja, Nequi y Bancolombia. Todo movimiento de dinero queda en
--      movimientos_dinero (fecha, cuenta, tipo, valor, documento de origen) y los
--      saldos se calculan desde ahí.
--   4. Compras (factura con varios productos), cuentas por pagar y pagos a proveedores.
--   5. Gastos con concepto editable (arriendo, servicios, transporte, nómina, otros).
--   6. Saldos iniciales (se cargan una sola vez).
--   7. Ventas con fecha, precio editable por línea y costo del momento.
--   8. Arqueo: solo registra la diferencia (ya no crea ajustes).
--   9. Reporte del ejercicio (estado de resultados, balance, movimiento de cuentas, resumen).
--
--  Ejecutar en Supabase → SQL Editor → Run (después de la 10 y de seed.sql).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Tipos nuevos
-- ---------------------------------------------------------------------
alter type public.tipo_movimiento add value if not exists 'compra';

do $$ begin
  create type public.origen_dinero as enum (
    'inicial', 'venta', 'abono', 'recuperado', 'compra', 'pago_proveedor', 'gasto', 'prestamo', 'traslado', 'ajuste', 'manual'
  );
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------
-- 1. Permisos: módulo Compras (compras, cuentas por pagar y pagos a proveedores)
-- ---------------------------------------------------------------------
insert into public.permisos (clave, modulo, accion, descripcion, orden)
select 'compras.' || a.accion, 'compras', a.accion, initcap(a.accion) || ' · Compras y cuentas por pagar', 47 + a.orden
  from (values ('ver',1), ('crear',2), ('editar',3), ('eliminar',4)) a(accion, orden)
on conflict (clave) do nothing;

-- Quien tenía permisos de Pedidos los recibe en Compras (solo la primera vez)
insert into public.rol_permisos (rol_id, permiso)
select rp.rol_id, replace(rp.permiso, 'pedidos.', 'compras.')
  from public.rol_permisos rp
 where rp.permiso like 'pedidos.%'
   and not exists (select 1 from public.rol_permisos x where x.permiso like 'compras.%')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 2. Productos: sin marca/categoría/talla/color obligatorios, precio a crédito y valor del inventario
-- ---------------------------------------------------------------------
alter table public.productos alter column marca_id drop not null;
alter table public.productos alter column categoria_id drop not null;
alter table public.productos alter column talla drop not null;
alter table public.productos alter column color drop not null;
alter table public.productos add column if not exists precio_credito numeric(14,2) not null default 0 check (precio_credito >= 0);
alter table public.productos add column if not exists valor_inventario numeric(14,2) not null default 0;
comment on column public.productos.precio is 'Precio de venta de contado';
comment on column public.productos.costo is 'Costo promedio ponderado (valor_inventario / cantidad). Lo calcula la base de datos.';
comment on column public.productos.valor_inventario is 'Valor del inventario a costo: sube con compras y baja con el costo de lo vendido';

create sequence if not exists public.productos_codigo_seq start 1;
alter table public.productos alter column codigo set default 'P-' || lpad(nextval('public.productos_codigo_seq')::text, 4, '0');

-- Nombre único (sin distinguir mayúsculas) si los datos actuales lo permiten
do $$ begin
  if not exists (select 1 from public.productos group by lower(trim(nombre)) having count(*) > 1) then
    create unique index if not exists productos_nombre_uq on public.productos (lower(trim(nombre)));
  else
    raise notice 'Hay productos con el mismo nombre: no se creó el índice único (corre limpieza.sql y vuelve a ejecutar esta migración).';
  end if;
end $$;

-- Una sola ubicación de inventario (interna, no se muestra en la app)
insert into public.bodegas (nombre, es_punto_venta) values ('Local ZAHO', true) on conflict (nombre) do nothing;

create or replace function app.bodega_principal() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.bodegas where activo order by es_punto_venta desc, created_at limit 1
$$;

-- Kardex: fecha del documento, valor a costo y compra de origen
alter table public.movimientos_inventario add column if not exists fecha date not null default current_date;
alter table public.movimientos_inventario add column if not exists valor numeric(14,2) not null default 0;
alter table public.movimientos_inventario add column if not exists compra_id uuid;
comment on column public.movimientos_inventario.valor is '+ valor a costo que entra (compra, inicial) / - costo de lo que sale (venta)';

-- Cada movimiento ajusta la cantidad (existencias) y el valor del producto; el costo es el promedio
create or replace function app.tg_aplicar_movimiento() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_stock int;
begin
  insert into public.existencias (producto_id, bodega_id, stock)
  values (new.producto_id, new.bodega_id, 0)
  on conflict (producto_id, bodega_id) do nothing;

  update public.existencias
     set stock = stock + new.cantidad
   where producto_id = new.producto_id and bodega_id = new.bodega_id;
  -- el CHECK (stock >= 0) aborta la transacción si no hay stock suficiente

  select coalesce(sum(stock), 0) into v_stock from public.existencias where producto_id = new.producto_id;
  update public.productos
     set valor_inventario = valor_inventario + new.valor,
         costo = case when v_stock > 0 then round((valor_inventario + new.valor) / v_stock, 2) else costo end
   where id = new.producto_id;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 3. Cuentas de dinero: Caja, Nequi y Bancolombia
-- ---------------------------------------------------------------------
update public.cuentas_dinero set nombre = 'Caja' where nombre = 'Caja general'
  and not exists (select 1 from public.cuentas_dinero where nombre = 'Caja');
insert into public.cuentas_dinero (nombre, tipo, orden)
select v.nombre, v.tipo::public.tipo_cuenta_dinero, v.orden
  from (values ('Caja', 'efectivo', 1), ('Nequi', 'billetera', 2), ('Bancolombia', 'banco', 3)) v(nombre, tipo, orden)
 where not exists (select 1 from public.cuentas_dinero c where lower(c.nombre) = lower(v.nombre));
update public.cuentas_dinero set activa = (nombre in ('Caja', 'Nequi', 'Bancolombia')),
       orden = case nombre when 'Caja' then 1 when 'Nequi' then 2 when 'Bancolombia' then 3 else orden end;

-- Medios de pago = las 3 cuentas (Efectivo pasa a llamarse Caja; los demás se desactivan)
update public.metodos_pago set nombre = 'Caja' where nombre = 'Efectivo'
  and not exists (select 1 from public.metodos_pago where nombre = 'Caja');
insert into public.metodos_pago (nombre, orden) values ('Caja', 1), ('Nequi', 2), ('Bancolombia', 3) on conflict (nombre) do nothing;
update public.metodos_pago mp set
       cuenta_id = (select c.id from public.cuentas_dinero c where c.nombre = case when mp.nombre in ('Caja', 'Nequi') then mp.nombre else 'Bancolombia' end),
       activo = mp.nombre in ('Caja', 'Nequi', 'Bancolombia'),
       orden = case mp.nombre when 'Caja' then 1 when 'Nequi' then 2 when 'Bancolombia' then 3 else 9 end;

create or replace function app.cuenta_de_metodo(p_metodo uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select cuenta_id from public.metodos_pago where id = p_metodo),
    (select id from public.cuentas_dinero where tipo = 'efectivo' and activa order by orden limit 1)
  )
$$;

-- Cuenta de dinero en cada documento que mueve plata
alter table public.ventas  add column if not exists cuenta_dinero_id uuid references public.cuentas_dinero (id) on delete restrict;
alter table public.abonos  add column if not exists cuenta_dinero_id uuid references public.cuentas_dinero (id) on delete restrict;
alter table public.salidas add column if not exists cuenta_dinero_id uuid references public.cuentas_dinero (id) on delete restrict;

-- Si un documento llega solo con medio de pago, se completa la cuenta (y al revés)
create or replace function app.tg_completar_cuenta() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.cuenta_dinero_id is null then
    if tg_table_name <> 'ventas' then
      new.cuenta_dinero_id := app.cuenta_de_metodo(new.metodo_pago_id);
    elsif new.forma_pago = 'contado' then
      new.cuenta_dinero_id := app.cuenta_de_metodo(new.metodo_pago_id);
    end if;
  end if;
  if new.metodo_pago_id is null and new.cuenta_dinero_id is not null then
    new.metodo_pago_id := (select id from public.metodos_pago where cuenta_id = new.cuenta_dinero_id and activo order by orden limit 1);
  end if;
  return new;
end $$;

drop trigger if exists tg_ventas_cuenta on public.ventas;
drop trigger if exists tg_abonos_cuenta on public.abonos;
drop trigger if exists tg_salidas_cuenta on public.salidas;
create trigger tg_ventas_cuenta  before insert or update of metodo_pago_id, cuenta_dinero_id on public.ventas  for each row execute function app.tg_completar_cuenta();
create trigger tg_abonos_cuenta  before insert or update of metodo_pago_id, cuenta_dinero_id on public.abonos  for each row execute function app.tg_completar_cuenta();
create trigger tg_salidas_cuenta before insert or update of metodo_pago_id, cuenta_dinero_id on public.salidas for each row execute function app.tg_completar_cuenta();

update public.ventas  set cuenta_dinero_id = app.cuenta_de_metodo(metodo_pago_id) where cuenta_dinero_id is null and forma_pago = 'contado';
update public.abonos  set cuenta_dinero_id = app.cuenta_de_metodo(metodo_pago_id) where cuenta_dinero_id is null;
update public.salidas set cuenta_dinero_id = app.cuenta_de_metodo(metodo_pago_id) where cuenta_dinero_id is null;

-- ---------------------------------------------------------------------
-- 4. Saldos iniciales (apertura): una sola vez
-- ---------------------------------------------------------------------
create table if not exists public.apertura (
  id          boolean primary key default true check (id),
  fecha       date not null,
  patrimonio  numeric(14,2) not null,
  created_by  uuid references public.perfiles (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);
comment on table public.apertura is 'Saldos iniciales cargados (fila única). Las operaciones no pueden tener fecha anterior.';

alter table public.cuentas_cobrar add column if not exists inicial boolean not null default false;

-- ---------------------------------------------------------------------
-- 5. Compras, cuentas por pagar y pagos a proveedores
-- ---------------------------------------------------------------------
create sequence if not exists public.compras_numero_seq start 1;

create table if not exists public.compras (
  id                uuid primary key default gen_random_uuid(),
  numero            bigint not null unique default nextval('public.compras_numero_seq'),
  codigo            text generated always as ('C-' || lpad(numero::text, 3, '0')) stored,
  proveedor_id      uuid not null references public.proveedores (id) on delete restrict,
  numero_factura    text not null check (length(trim(numero_factura)) > 0),
  fecha             date not null default current_date,
  forma_pago        public.forma_pago not null default 'contado',
  cuenta_dinero_id  uuid references public.cuentas_dinero (id) on delete restrict,
  total             numeric(14,2) not null default 0,
  nota              text,
  created_by        uuid references public.perfiles (id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  constraint compras_contado_con_cuenta check (forma_pago = 'credito' or cuenta_dinero_id is not null)
);
alter sequence public.compras_numero_seq owned by public.compras.numero;
create unique index if not exists compras_factura_uq on public.compras (proveedor_id, lower(trim(numero_factura)));
create index if not exists compras_fecha_idx on public.compras (fecha desc);

create table if not exists public.compra_items (
  id              uuid primary key default gen_random_uuid(),
  compra_id       uuid not null references public.compras (id) on delete cascade,
  producto_id     uuid not null references public.productos (id) on delete restrict,
  cantidad        integer not null check (cantidad > 0),
  costo_unitario  numeric(14,2) not null check (costo_unitario >= 0),
  precio_contado  numeric(14,2) not null check (precio_contado > 0),
  precio_credito  numeric(14,2) not null check (precio_credito > 0),
  subtotal        numeric(14,2) generated always as (cantidad * costo_unitario) stored
);
create index if not exists compra_items_compra_idx on public.compra_items (compra_id);
create index if not exists compra_items_producto_idx on public.compra_items (producto_id);

do $$ begin
  alter table public.movimientos_inventario
    add constraint movimientos_compra_fk foreign key (compra_id) references public.compras (id) on delete set null;
exception when duplicate_object then null;
end $$;

create sequence if not exists public.cuentas_pagar_numero_seq start 1;

create table if not exists public.cuentas_pagar (
  id                uuid primary key default gen_random_uuid(),
  numero            bigint not null unique default nextval('public.cuentas_pagar_numero_seq'),
  proveedor_id      uuid not null references public.proveedores (id) on delete restrict,
  compra_id         uuid unique references public.compras (id) on delete cascade,
  inicial           boolean not null default false,
  fecha             date not null default current_date,
  fecha_vencimiento date,
  valor             numeric(14,2) not null check (valor > 0),
  concepto          text not null,
  created_by        uuid references public.perfiles (id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  constraint cuentas_pagar_origen_ck check (inicial or compra_id is not null)
);
alter sequence public.cuentas_pagar_numero_seq owned by public.cuentas_pagar.numero;
create index if not exists cuentas_pagar_proveedor_idx on public.cuentas_pagar (proveedor_id);

create table if not exists public.pagos_proveedor (
  id                uuid primary key default gen_random_uuid(),
  cuenta_pagar_id   uuid not null references public.cuentas_pagar (id) on delete cascade,
  fecha             date not null default current_date,
  valor             numeric(14,2) not null check (valor > 0),
  cuenta_dinero_id  uuid not null references public.cuentas_dinero (id) on delete restrict,
  nota              text,
  created_by        uuid references public.perfiles (id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now()
);
create index if not exists pagos_proveedor_cuenta_idx on public.pagos_proveedor (cuenta_pagar_id, fecha);

-- ---------------------------------------------------------------------
-- 6. Gastos: conceptos editables
-- ---------------------------------------------------------------------
create table if not exists public.conceptos_gasto (
  id          uuid primary key default gen_random_uuid(),
  nombre      text not null,
  activo      boolean not null default true,
  orden       smallint not null default 0,
  created_at  timestamptz not null default now()
);
create unique index if not exists conceptos_gasto_nombre_uq on public.conceptos_gasto (lower(trim(nombre)));
insert into public.conceptos_gasto (nombre, orden) values
  ('Arriendo', 1), ('Servicios', 2), ('Transporte', 3), ('Nómina', 4), ('Otros', 5)
on conflict do nothing;

alter table public.salidas add column if not exists concepto_gasto_id uuid references public.conceptos_gasto (id) on delete restrict;

-- ---------------------------------------------------------------------
-- 7. Movimientos de dinero: la fuente única de los saldos
-- ---------------------------------------------------------------------
create table if not exists public.movimientos_dinero (
  id                  bigint generated always as identity primary key,
  fecha               date not null,
  cuenta_id           uuid not null references public.cuentas_dinero (id) on delete restrict,
  tipo                public.tipo_mov_caja not null,             -- ingreso = entra · egreso = sale
  origen              public.origen_dinero not null,
  valor               numeric(14,2) not null check (valor > 0),
  concepto            text not null,
  referencia          text,                                      -- código del documento (V-1001, C-001, G-01…)
  -- documento de origen (solo uno); al borrar el documento se borra su movimiento
  venta_id            uuid references public.ventas (id) on delete cascade,
  abono_id            uuid references public.abonos (id) on delete cascade,
  compra_id           uuid references public.compras (id) on delete cascade,
  pago_proveedor_id   uuid references public.pagos_proveedor (id) on delete cascade,
  salida_id           uuid references public.salidas (id) on delete cascade,
  movimiento_caja_id  uuid references public.movimientos_caja (id) on delete cascade,
  created_by          uuid references public.perfiles (id) on delete set null default auth.uid(),
  created_at          timestamptz not null default now(),
  constraint movimientos_dinero_un_origen check (
    num_nonnulls(venta_id, abono_id, compra_id, pago_proveedor_id, salida_id, movimiento_caja_id) = case when origen = 'inicial' then 0 else 1 end)
);
create index if not exists movimientos_dinero_cuenta_idx on public.movimientos_dinero (cuenta_id, fecha);
create unique index if not exists movimientos_dinero_inicial_uq on public.movimientos_dinero (cuenta_id) where origen = 'inicial';
create unique index if not exists movimientos_dinero_abono_uq   on public.movimientos_dinero (abono_id) where abono_id is not null;
create unique index if not exists movimientos_dinero_pago_uq    on public.movimientos_dinero (pago_proveedor_id) where pago_proveedor_id is not null;
create unique index if not exists movimientos_dinero_salida_uq  on public.movimientos_dinero (salida_id) where salida_id is not null;
create unique index if not exists movimientos_dinero_mcaja_uq   on public.movimientos_dinero (movimiento_caja_id) where movimiento_caja_id is not null;

-- Abonos, pagos a proveedores, gastos y movimientos de caja generan su movimiento solos
-- (al insertar, editar o borrar el documento). Ventas y compras lo generan en su RPC.
create or replace function app.tg_dinero_abono() returns trigger
language plpgsql security definer set search_path = public as $$
declare cc public.cuentas_cobrar%rowtype;
begin
  delete from public.movimientos_dinero where abono_id = new.id;
  select * into cc from public.cuentas_cobrar where id = new.cuenta_id;
  insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto, referencia, abono_id)
  values (new.fecha, coalesce(new.cuenta_dinero_id, app.cuenta_de_metodo(new.metodo_pago_id)), 'ingreso',
          case when cc.tipo = 'prestamo' then 'recuperado' else 'abono' end::public.origen_dinero, new.valor,
          case when cc.tipo = 'prestamo' then 'Devolución de préstamo' else new.etiqueta end || ' · ' || cc.cliente_nombre,
          (select codigo from public.ventas where id = cc.venta_id), new.id);
  return new;
end $$;

create or replace function app.tg_dinero_pago_proveedor() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.movimientos_dinero where pago_proveedor_id = new.id;
  insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto, referencia, pago_proveedor_id)
  select new.fecha, new.cuenta_dinero_id, 'egreso', 'pago_proveedor', new.valor,
         'Pago a ' || pr.nombre || coalesce(' · factura ' || co.numero_factura, ' · saldo inicial'), co.codigo, new.id
    from public.cuentas_pagar cp
    join public.proveedores pr on pr.id = cp.proveedor_id
    left join public.compras co on co.id = cp.compra_id
   where cp.id = new.cuenta_pagar_id;
  return new;
end $$;

create or replace function app.tg_dinero_salida() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.movimientos_dinero where salida_id = new.id;
  insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto, referencia, salida_id)
  values (new.fecha, coalesce(new.cuenta_dinero_id, app.cuenta_de_metodo(new.metodo_pago_id)), 'egreso',
          case when new.tipo = 'prestamo' then 'prestamo' else 'gasto' end::public.origen_dinero, new.valor,
          coalesce((select nombre || ' · ' from public.conceptos_gasto where id = new.concepto_gasto_id), '') || new.descripcion,
          new.codigo, new.id);
  return new;
end $$;

create or replace function app.tg_dinero_mov_caja() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.movimientos_dinero where movimiento_caja_id = new.id;
  insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto, movimiento_caja_id)
  values (new.fecha, new.cuenta_id, new.tipo, new.origen::text::public.origen_dinero, new.valor, new.concepto, new.id);
  return new;
end $$;

drop trigger if exists tg_abonos_dinero on public.abonos;
drop trigger if exists tg_pagos_proveedor_dinero on public.pagos_proveedor;
drop trigger if exists tg_salidas_dinero on public.salidas;
drop trigger if exists tg_movimientos_caja_dinero on public.movimientos_caja;
create trigger tg_abonos_dinero           after insert or update on public.abonos           for each row execute function app.tg_dinero_abono();
create trigger tg_pagos_proveedor_dinero  after insert or update on public.pagos_proveedor  for each row execute function app.tg_dinero_pago_proveedor();
create trigger tg_salidas_dinero          after insert or update on public.salidas          for each row execute function app.tg_dinero_salida();
create trigger tg_movimientos_caja_dinero after insert or update on public.movimientos_caja for each row execute function app.tg_dinero_mov_caja();

-- Datos que ya existían (no se duplican: cada documento tiene un solo movimiento)
insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto)
select c.fecha_inicial, c.id, 'ingreso', 'inicial', c.saldo_inicial, 'Saldo inicial · ' || c.nombre
  from public.cuentas_dinero c
 where c.saldo_inicial > 0 and not exists (select 1 from public.movimientos_dinero m where m.cuenta_id = c.id and m.origen = 'inicial');
insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto, referencia, venta_id)
select v.fecha, v.cuenta_dinero_id, 'ingreso', 'venta', t.total, 'Venta ' || v.codigo || ' · ' || v.cliente_nombre, v.codigo, v.id
  from public.ventas v
  join lateral (select sum(subtotal) as total from public.venta_items i where i.venta_id = v.id) t on t.total > 0
 where v.forma_pago = 'contado' and not exists (select 1 from public.movimientos_dinero m where m.venta_id = v.id);
update public.abonos set valor = valor where not exists (select 1 from public.movimientos_dinero m where m.abono_id = abonos.id);
update public.salidas set valor = valor where not exists (select 1 from public.movimientos_dinero m where m.salida_id = salidas.id);
update public.movimientos_caja set valor = valor where not exists (select 1 from public.movimientos_dinero m where m.movimiento_caja_id = movimientos_caja.id);

-- ---------------------------------------------------------------------
-- 8. Vistas
-- ---------------------------------------------------------------------
drop view if exists public.v_saldos_caja;
drop view if exists public.v_libro_caja;
drop view if exists public.v_flujo_caja;
drop view if exists public.v_ventas;
drop view if exists public.v_inventario;
drop view if exists public.v_cartera;
drop view if exists public.v_kardex;
drop view if exists public.v_cuentas_pagar;

-- Inventario: una fila por producto (cantidad total, costo promedio, precios y valor)
create view public.v_inventario with (security_invoker = true) as
select
  p.id                     as producto_id,
  app.bodega_principal()   as bodega_id,
  p.codigo,
  p.nombre,
  coalesce(sum(e.stock), 0)::int        as stock,
  coalesce(max(e.stock_minimo), 0)::int as stock_minimo,
  p.costo,
  p.precio                 as precio_contado,
  p.precio_credito,
  p.valor_inventario       as valor_total,
  case when coalesce(sum(e.stock), 0) <= 0 then 'agotado'
       when coalesce(sum(e.stock), 0) < coalesce(max(e.stock_minimo), 0) then 'bajo'
       else 'disponible' end as estado
from public.productos p
left join public.existencias e on e.producto_id = p.id
where p.activo
group by p.id;

-- Kardex por producto con saldo acumulado
create view public.v_kardex with (security_invoker = true) as
select
  m.id, m.producto_id, m.fecha, m.tipo::text as tipo, m.cantidad, m.valor, m.motivo,
  coalesce(v.codigo, c.codigo) as documento,
  case when c.id is not null then pr.nombre || ' · factura ' || c.numero_factura
       when v.id is not null then v.cliente_nombre end as tercero,
  sum(m.cantidad) over w as saldo_cantidad,
  sum(m.valor)    over w as saldo_valor,
  m.created_at
from public.movimientos_inventario m
left join public.ventas v on v.id = m.venta_id
left join public.compras c on c.id = m.compra_id
left join public.proveedores pr on pr.id = c.proveedor_id
window w as (partition by m.producto_id order by m.fecha, m.id);

-- Ventas con totales, costo (del momento de la venta) y utilidad
alter table public.venta_items add column if not exists costo_total numeric(14,2);
comment on column public.venta_items.costo_total is 'Costo de lo vendido en esta línea (costo promedio al vender × cantidad)';

create view public.v_ventas with (security_invoker = true) as
select
  v.*,
  coalesce(sum(i.subtotal), 0)                                                  as total,
  coalesce(sum(i.cantidad * i.precio_base), 0)                                  as total_base,
  coalesce(sum(coalesce(i.costo_total, i.cantidad * i.costo_unitario)), 0)      as costo,
  coalesce(sum(i.subtotal - coalesce(i.costo_total, i.cantidad * i.costo_unitario)), 0) as utilidad,
  coalesce(sum(i.cantidad), 0)                                                  as unidades
from public.ventas v
left join public.venta_items i on i.venta_id = v.id
group by v.id;

-- Cartera (igual que en la migración 4; incluye la columna nueva "inicial")
create view public.v_cartera with (security_invoker = true) as
with rec as (
  select cuenta_id, sum(valor) as mora from public.recargos_cartera group by cuenta_id
), tot as (
  select cc.id,
         coalesce(cc.valor_total, (select sum(i.subtotal) from public.venta_items i where i.venta_id = cc.venta_id), 0)
           + coalesce(r.mora, 0) as total,
         coalesce(r.mora, 0) as mora
    from public.cuentas_cobrar cc
    left join rec r on r.cuenta_id = cc.id
), pag as (
  select cuenta_id, sum(valor) as pagado, max(fecha) as ultimo_abono
    from public.abonos group by cuenta_id
), prox as (
  select distinct on (pp.cuenta_id) pp.cuenta_id, cu.fecha_vencimiento
    from public.planes_pago pp
    join public.cuotas cu on cu.plan_id = pp.id
    left join lateral (select coalesce(sum(aa.valor), 0) as aplicado
                         from public.abono_aplicaciones aa where aa.cuota_id = cu.id) ap on true
    left join lateral (select coalesce(sum(rc.valor), 0) as extra
                         from public.recargos_cartera rc where rc.cuota_id = cu.id) rx on true
   where pp.vigente and ap.aplicado < cu.valor + rx.extra
   order by pp.cuenta_id, cu.numero
)
select
  cc.*,
  t.total,
  coalesce(p.pagado, 0)                                    as pagado,
  greatest(t.total - coalesce(p.pagado, 0), 0)             as saldo,
  p.ultimo_abono,
  coalesce(px.fecha_vencimiento, cc.fecha_vencimiento)     as vence_ref,
  coalesce(px.fecha_vencimiento, cc.fecha_vencimiento) - current_date as dias,
  case
    when t.total - coalesce(p.pagado, 0) <= 0 then 'pagada'
    when coalesce(px.fecha_vencimiento, cc.fecha_vencimiento) < current_date then 'vencida'
    when coalesce(px.fecha_vencimiento, cc.fecha_vencimiento) - current_date <= 3 then 'vence_pronto'
    else 'al_dia'
  end                                                      as estado,
  case when t.total > 0 then least(100, round(coalesce(p.pagado, 0) * 100 / t.total)) else 0 end as pct_pagado,
  t.mora
from public.cuentas_cobrar cc
join tot t on t.id = cc.id
left join pag p  on p.cuenta_id  = cc.id
left join prox px on px.cuenta_id = cc.id;

-- Cuentas por pagar con lo pagado y el saldo
create view public.v_cuentas_pagar with (security_invoker = true) as
select
  cp.*,
  pr.nombre                                     as proveedor,
  co.codigo                                     as compra_codigo,
  co.numero_factura,
  coalesce(pg.pagado, 0)                        as pagado,
  cp.valor - coalesce(pg.pagado, 0)             as saldo,
  pg.ultimo_pago,
  case when cp.valor - coalesce(pg.pagado, 0) <= 0 then 'pagada'
       when cp.fecha_vencimiento < current_date then 'vencida'
       else 'pendiente' end                     as estado
from public.cuentas_pagar cp
join public.proveedores pr on pr.id = cp.proveedor_id
left join public.compras co on co.id = cp.compra_id
left join lateral (select sum(valor) as pagado, max(fecha) as ultimo_pago
                     from public.pagos_proveedor p where p.cuenta_pagar_id = cp.id) pg on true;

-- Libro de caja: sale SOLO de movimientos_dinero
create view public.v_libro_caja with (security_invoker = true) as
select m.fecha, m.cuenta_id, c.nombre as cuenta, m.tipo::text as tipo, m.origen::text as origen, m.concepto, m.valor,
       case when m.tipo = 'ingreso' then m.valor else 0 end as entrada,
       case when m.tipo = 'egreso'  then m.valor else 0 end as salida,
       sum(case when m.tipo = 'ingreso' then m.valor else -m.valor end)
         over (partition by m.cuenta_id order by m.fecha, case when m.origen = 'inicial' then 0 else 1 end, m.id) as saldo_cuenta,
       coalesce(m.venta_id, m.abono_id, m.compra_id, m.pago_proveedor_id, m.salida_id, m.movimiento_caja_id) as ref_id,
       m.referencia, m.id
  from public.movimientos_dinero m
  join public.cuentas_dinero c on c.id = m.cuenta_id;

create view public.v_saldos_caja with (security_invoker = true) as
select c.id as cuenta_id, c.nombre, c.tipo, c.saldo_inicial, c.fecha_inicial,
       coalesce(sum(m.valor) filter (where m.tipo = 'ingreso' and m.origen <> 'inicial'), 0) as entradas,
       coalesce(sum(m.valor) filter (where m.tipo = 'egreso'), 0) as salidas,
       coalesce(sum(case when m.tipo = 'ingreso' then m.valor else -m.valor end), 0) as saldo,
       coalesce(sum(m.valor) filter (where m.tipo = 'ingreso' and m.origen <> 'inicial' and m.fecha = current_date), 0) as entradas_hoy,
       coalesce(sum(m.valor) filter (where m.tipo = 'egreso' and m.fecha = current_date), 0) as salidas_hoy
  from public.cuentas_dinero c
  left join public.movimientos_dinero m on m.cuenta_id = c.id
 where c.activa
 group by c.id;

create view public.v_flujo_caja with (security_invoker = true) as
select fecha, case when tipo = 'ingreso' then 'ingreso' else 'egreso' end as sentido, origen::text as concepto, valor, id as origen_id
  from public.movimientos_dinero where origen not in ('inicial', 'traslado');

-- ---------------------------------------------------------------------
-- 9. Reglas comunes de las RPC
-- ---------------------------------------------------------------------
-- Pesos colombianos sin decimales: 1234567 → $1.234.567
create or replace function app.cop(v numeric) returns text
language sql immutable as $$
  select case when v < 0 then '-' else '' end || '$' || replace(to_char(abs(round(coalesce(v, 0))), 'FM999,999,999,999'), ',', '.')
$$;

-- Las operaciones exigen saldos iniciales cargados y fecha desde la apertura
create or replace function app.exigir_apertura(p_fecha date) returns void
language plpgsql stable security definer set search_path = public as $$
declare v date;
begin
  select fecha into v from public.apertura;
  if v is null then raise exception 'Primero carga los saldos iniciales (menú Saldos iniciales)'; end if;
  if p_fecha < v then raise exception 'La fecha no puede ser anterior a la apertura (%)', to_char(v, 'DD/MM/YYYY'); end if;
end $$;

-- Cuenta de dinero válida (Caja, Nequi o Bancolombia)
create or replace function app.cuenta_valida(p_cuenta uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if p_cuenta is null or not exists (select 1 from public.cuentas_dinero where id = p_cuenta and activa) then
    raise exception 'Elige el medio de pago (Caja, Nequi o Bancolombia)';
  end if;
  return p_cuenta;
end $$;

-- Proveedor por id o por nombre (lo crea si no existe)
create or replace function app.proveedor_por_nombre(p_id uuid, p_nombre text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid := p_id;
begin
  if v is not null then return v; end if;
  if coalesce(trim(p_nombre), '') = '' then raise exception 'Escribe el proveedor'; end if;
  select id into v from public.proveedores where lower(trim(nombre)) = lower(trim(p_nombre));
  if v is null then insert into public.proveedores (nombre) values (trim(p_nombre)) returning id into v; end if;
  return v;
end $$;

-- Cliente por id o por nombre (lo crea si no existe)
create or replace function app.cliente_por_nombre(p_id uuid, p_nombre text, p_telefono text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid := p_id;
begin
  if v is not null then return v; end if;
  if coalesce(trim(p_nombre), '') = '' then raise exception 'Escribe el cliente'; end if;
  select id into v from public.clientes where lower(trim(nombre)) = lower(trim(p_nombre));
  if v is null then insert into public.clientes (nombre, telefono) values (trim(p_nombre), nullif(trim(p_telefono), '')) returning id into v; end if;
  return v;
end $$;

-- Producto por id o por nombre (lo crea si no existe, con sus precios)
create or replace function app.producto_por_nombre(p_id uuid, p_nombre text, p_precio numeric, p_precio_credito numeric) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid := p_id;
begin
  if v is not null then
    if not exists (select 1 from public.productos where id = v) then raise exception 'Producto no encontrado'; end if;
    return v;
  end if;
  if coalesce(trim(p_nombre), '') = '' then raise exception 'Escribe el nombre del producto'; end if;
  select id into v from public.productos where lower(trim(nombre)) = lower(trim(p_nombre));
  if v is null then
    if coalesce(p_precio, 0) <= 0 then raise exception 'Escribe el precio de contado de %', trim(p_nombre); end if;
    insert into public.productos (nombre, precio, precio_credito, costo)
    values (trim(p_nombre), p_precio, coalesce(nullif(p_precio_credito, 0), p_precio), 0)
    returning id into v;
    insert into public.existencias (producto_id, bodega_id) values (v, app.bodega_principal());
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------------
-- 10. RPC: saldos iniciales
-- ---------------------------------------------------------------------
/*
  cargar_saldos_iniciales(p) — una sola vez, antes de cualquier operación
  p = {
    "fecha": "2026-11-01",
    "cuentas":    [{"cuenta_id": uuid, "valor": 500000}],
    "inventario": [{"nombre": "Jean clásico", "cantidad": 10, "costo": 40000, "precio_contado": 90000, "precio_credito": 100000}],
    "cartera":    [{"cliente_id": uuid|null, "cliente_nombre": "Ana", "telefono": "", "valor": 120000, "fecha_vencimiento": date|null}],
    "pagar":      [{"proveedor_id": uuid|null, "proveedor_nombre": "Textiles SAS", "valor": 300000, "fecha_vencimiento": date|null}]
  }
*/
create or replace function public.cargar_saldos_iniciales(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_fecha date := coalesce((p ->> 'fecha')::date, current_date);
  v_bodega uuid := app.bodega_principal();
  x jsonb; v_id uuid; v_cli uuid; v_prov uuid;
  v_caja numeric := 0; v_inv numeric := 0; v_car numeric := 0; v_pag numeric := 0;
begin
  perform app.exigir('configuracion.editar');
  if exists (select 1 from public.apertura) then raise exception 'Los saldos iniciales ya se cargaron'; end if;
  if exists (select 1 from public.ventas) or exists (select 1 from public.compras) or exists (select 1 from public.movimientos_dinero)
     or exists (select 1 from public.movimientos_inventario) or exists (select 1 from public.cuentas_cobrar) then
    raise exception 'Ya hay operaciones registradas. Los saldos iniciales se cargan antes de empezar (corre limpieza.sql para empezar de cero).';
  end if;

  -- Dinero
  for x in select * from jsonb_array_elements(coalesce(p -> 'cuentas', '[]')) loop
    if coalesce((x ->> 'valor')::numeric, 0) < 0 then raise exception 'El saldo de una cuenta no puede ser negativo'; end if;
    update public.cuentas_dinero set saldo_inicial = (x ->> 'valor')::numeric, fecha_inicial = v_fecha
     where id = app.cuenta_valida((x ->> 'cuenta_id')::uuid);
    if (x ->> 'valor')::numeric > 0 then
      insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto)
      select v_fecha, c.id, 'ingreso', 'inicial', (x ->> 'valor')::numeric, 'Saldo inicial · ' || c.nombre
        from public.cuentas_dinero c where c.id = (x ->> 'cuenta_id')::uuid;
      v_caja := v_caja + (x ->> 'valor')::numeric;
    end if;
  end loop;
  update public.cuentas_dinero set fecha_inicial = v_fecha where activa;

  -- Inventario
  for x in select * from jsonb_array_elements(coalesce(p -> 'inventario', '[]')) loop
    if coalesce((x ->> 'cantidad')::int, 0) <= 0 then raise exception 'La cantidad de % debe ser mayor a cero', x ->> 'nombre'; end if;
    if coalesce((x ->> 'costo')::numeric, -1) < 0 then raise exception 'Escribe el costo de %', x ->> 'nombre'; end if;
    if coalesce((x ->> 'precio_contado')::numeric, 0) <= 0 or coalesce((x ->> 'precio_credito')::numeric, 0) <= 0 then
      raise exception 'Escribe los precios de contado y crédito de %', x ->> 'nombre';
    end if;
    if exists (select 1 from public.productos where lower(trim(nombre)) = lower(trim(x ->> 'nombre'))) then
      raise exception 'El producto % está repetido', x ->> 'nombre';
    end if;
    v_id := app.producto_por_nombre(null, x ->> 'nombre', (x ->> 'precio_contado')::numeric, (x ->> 'precio_credito')::numeric);
    insert into public.movimientos_inventario (producto_id, bodega_id, tipo, cantidad, valor, fecha, motivo)
    values (v_id, v_bodega, 'inicial', (x ->> 'cantidad')::int, (x ->> 'cantidad')::int * (x ->> 'costo')::numeric, v_fecha, 'Inventario inicial');
    v_inv := v_inv + (x ->> 'cantidad')::int * (x ->> 'costo')::numeric;
  end loop;

  -- Cartera de clientes
  for x in select * from jsonb_array_elements(coalesce(p -> 'cartera', '[]')) loop
    if coalesce((x ->> 'valor')::numeric, 0) <= 0 then raise exception 'El valor que debe % debe ser mayor a cero', x ->> 'cliente_nombre'; end if;
    v_cli := app.cliente_por_nombre((x ->> 'cliente_id')::uuid, x ->> 'cliente_nombre', x ->> 'telefono');
    insert into public.cuentas_cobrar (tipo, inicial, cliente_id, cliente_nombre, telefono, fecha_creacion, fecha_vencimiento, valor_total, concepto)
    select 'manual', true, c.id, c.nombre, c.telefono, v_fecha, coalesce((x ->> 'fecha_vencimiento')::date, v_fecha + 30),
           (x ->> 'valor')::numeric, 'Saldo inicial'
      from public.clientes c where c.id = v_cli
    returning id into v_id;
    insert into public.gestiones_cobro (cuenta_id, fecha, tipo, nota) values (v_id, v_fecha, 'Registro', 'Saldo inicial de cartera');
    v_car := v_car + (x ->> 'valor')::numeric;
  end loop;

  -- Cuentas por pagar a proveedores
  for x in select * from jsonb_array_elements(coalesce(p -> 'pagar', '[]')) loop
    if coalesce((x ->> 'valor')::numeric, 0) <= 0 then raise exception 'El valor que se le debe a % debe ser mayor a cero', x ->> 'proveedor_nombre'; end if;
    v_prov := app.proveedor_por_nombre((x ->> 'proveedor_id')::uuid, x ->> 'proveedor_nombre');
    insert into public.cuentas_pagar (proveedor_id, inicial, fecha, fecha_vencimiento, valor, concepto)
    values (v_prov, true, v_fecha, (x ->> 'fecha_vencimiento')::date, (x ->> 'valor')::numeric, 'Saldo inicial');
    v_pag := v_pag + (x ->> 'valor')::numeric;
  end loop;

  insert into public.apertura (fecha, patrimonio) values (v_fecha, v_caja + v_inv + v_car - v_pag);
  return jsonb_build_object('caja', v_caja, 'inventario', v_inv, 'cartera', v_car, 'pagar', v_pag,
                            'patrimonio', v_caja + v_inv + v_car - v_pag);
end $$;

-- ---------------------------------------------------------------------
-- 11. RPC: compras y pagos a proveedores
-- ---------------------------------------------------------------------
/*
  registrar_compra(p)
  p = {
    "proveedor_id": uuid|null, "proveedor_nombre": text, "numero_factura": text, "fecha": date,
    "forma_pago": "contado"|"credito", "cuenta_dinero_id": uuid (solo contado), "fecha_vencimiento": date|null, "nota": text,
    "items": [{"producto_id": uuid|null, "nombre": text (si es nuevo), "cantidad": int, "costo_unitario": n,
               "precio_contado": n, "precio_credito": n}]
  }
  · suma la cantidad y el valor al inventario (costo promedio) y actualiza los precios del producto
  · contado: sale el dinero de la cuenta · crédito: queda la cuenta por pagar
*/
create or replace function public.registrar_compra(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_prod uuid; v_total numeric; x jsonb; v_codigo text; v_prov uuid; v_prov_nombre text;
  v_fecha date := coalesce((p ->> 'fecha')::date, current_date);
  v_pago public.forma_pago := coalesce(nullif(p ->> 'forma_pago', ''), 'contado')::public.forma_pago;
  v_cuenta uuid := nullif(p ->> 'cuenta_dinero_id', '')::uuid;
begin
  perform app.exigir('compras.crear');
  perform app.exigir_apertura(v_fecha);
  if jsonb_array_length(coalesce(p -> 'items', '[]')) = 0 then raise exception 'Agrega al menos un producto'; end if;
  if coalesce(trim(p ->> 'numero_factura'), '') = '' then raise exception 'Escribe el número de factura'; end if;
  if v_pago = 'contado' then perform app.cuenta_valida(v_cuenta); else v_cuenta := null; end if;

  v_prov := app.proveedor_por_nombre(nullif(p ->> 'proveedor_id', '')::uuid, p ->> 'proveedor_nombre');
  select nombre into v_prov_nombre from public.proveedores where id = v_prov;
  if exists (select 1 from public.compras where proveedor_id = v_prov and lower(trim(numero_factura)) = lower(trim(p ->> 'numero_factura'))) then
    raise exception 'La factura % de % ya está registrada', trim(p ->> 'numero_factura'), v_prov_nombre;
  end if;

  insert into public.compras (proveedor_id, numero_factura, fecha, forma_pago, cuenta_dinero_id, nota)
  values (v_prov, trim(p ->> 'numero_factura'), v_fecha, v_pago, v_cuenta, nullif(trim(p ->> 'nota'), ''))
  returning id, codigo into v_id, v_codigo;

  for x in select * from jsonb_array_elements(p -> 'items') loop
    if coalesce((x ->> 'cantidad')::int, 0) <= 0 then raise exception 'La cantidad debe ser mayor a cero'; end if;
    if coalesce((x ->> 'costo_unitario')::numeric, -1) < 0 then raise exception 'Escribe el costo unitario'; end if;
    if coalesce((x ->> 'precio_contado')::numeric, 0) <= 0 or coalesce((x ->> 'precio_credito')::numeric, 0) <= 0 then
      raise exception 'Escribe los precios de venta de contado y a crédito';
    end if;
    v_prod := app.producto_por_nombre(nullif(x ->> 'producto_id', '')::uuid, x ->> 'nombre',
                                      (x ->> 'precio_contado')::numeric, (x ->> 'precio_credito')::numeric);
    perform 1 from public.productos where id = v_prod for update;

    insert into public.compra_items (compra_id, producto_id, cantidad, costo_unitario, precio_contado, precio_credito)
    values (v_id, v_prod, (x ->> 'cantidad')::int, (x ->> 'costo_unitario')::numeric,
            (x ->> 'precio_contado')::numeric, (x ->> 'precio_credito')::numeric);

    -- Entrada al kardex: el trigger suma cantidad y valor, y recalcula el costo promedio
    insert into public.movimientos_inventario (producto_id, bodega_id, tipo, cantidad, valor, fecha, compra_id, motivo)
    values (v_prod, app.bodega_principal(), 'compra', (x ->> 'cantidad')::int,
            (x ->> 'cantidad')::int * (x ->> 'costo_unitario')::numeric, v_fecha, v_id,
            'Compra ' || v_codigo || ' · factura ' || trim(p ->> 'numero_factura'));

    update public.productos set precio = (x ->> 'precio_contado')::numeric, precio_credito = (x ->> 'precio_credito')::numeric, activo = true
     where id = v_prod;
  end loop;

  select sum(subtotal) into v_total from public.compra_items where compra_id = v_id;
  update public.compras set total = v_total where id = v_id;

  if v_pago = 'contado' then
    if v_total > 0 then
      insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto, referencia, compra_id)
      values (v_fecha, v_cuenta, 'egreso', 'compra', v_total,
              'Compra ' || v_codigo || ' · ' || v_prov_nombre || ' · factura ' || trim(p ->> 'numero_factura'), v_codigo, v_id);
    end if;
  elsif v_total > 0 then
    insert into public.cuentas_pagar (proveedor_id, compra_id, fecha, fecha_vencimiento, valor, concepto)
    values (v_prov, v_id, v_fecha, nullif(p ->> 'fecha_vencimiento', '')::date, v_total, 'Factura ' || trim(p ->> 'numero_factura'));
  end if;
  return v_id;
end $$;

create or replace function public.registrar_pago_proveedor(
  p_cuenta_pagar uuid, p_valor numeric, p_cuenta_dinero uuid, p_fecha date default current_date, p_nota text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_saldo numeric; v_id uuid;
begin
  perform app.exigir('compras.crear');
  perform app.exigir_apertura(coalesce(p_fecha, current_date));
  perform app.cuenta_valida(p_cuenta_dinero);
  select saldo into v_saldo from public.v_cuentas_pagar where id = p_cuenta_pagar;
  if v_saldo is null then raise exception 'Cuenta por pagar no encontrada'; end if;
  if coalesce(p_valor, 0) <= 0 then raise exception 'Escribe el valor del pago'; end if;
  if p_valor > v_saldo then raise exception 'El pago supera el saldo de la deuda (%)', app.cop(v_saldo); end if;
  insert into public.pagos_proveedor (cuenta_pagar_id, fecha, valor, cuenta_dinero_id, nota)
  values (p_cuenta_pagar, coalesce(p_fecha, current_date), p_valor, p_cuenta_dinero, nullif(trim(p_nota), ''))
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 12. RPC: ventas (fecha, precio editable, costo promedio del momento)
-- ---------------------------------------------------------------------
/*
  registrar_venta(p_venta)
  p_venta = {
    "fecha": date, "cliente_id": uuid|null, "cliente_nombre": text, "telefono": text, "comercial_id": uuid|null,
    "forma_pago": "contado"|"credito", "cuenta_dinero_id": uuid (contado, o del abono inicial),
    "metodo_pago_id": uuid (compatibilidad: si no viene la cuenta),
    "items": [{"producto_id": uuid, "cantidad": int, "precio_unitario": n (opcional: por defecto el de la forma de pago)}],
    -- solo crédito:
    "fecha_vencimiento": date, "abono_inicial": n, "plan": {"frecuencia": "mensual", "cuotas": [...]} | null
  }
*/
create or replace function public.registrar_venta(p_venta jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id      uuid;
  v_codigo  text;
  v_fecha   date := coalesce((p_venta ->> 'fecha')::date, current_date);
  v_pago    public.forma_pago := (p_venta ->> 'forma_pago')::public.forma_pago;
  v_cuenta  uuid := coalesce(nullif(p_venta ->> 'cuenta_dinero_id', '')::uuid,
                             case when nullif(p_venta ->> 'metodo_pago_id', '') is not null then app.cuenta_de_metodo((p_venta ->> 'metodo_pago_id')::uuid) end);
  v_cc      uuid;
  v_total   numeric;
  v_abono   numeric := coalesce((p_venta ->> 'abono_inicial')::numeric, 0);
  v_cli     uuid := nullif(p_venta ->> 'cliente_id', '')::uuid;
  v_nombre  text := coalesce(nullif(trim(p_venta ->> 'cliente_nombre'), ''), 'Cliente mostrador');
  v_bodega  uuid := app.bodega_principal();
  it        jsonb;
  r         record;
  v_p       public.productos%rowtype;
  v_stock   int;
  v_costo   numeric;
  v_precio  numeric;
begin
  perform app.exigir('ventas.crear');
  perform app.exigir_apertura(v_fecha);
  if jsonb_array_length(coalesce(p_venta -> 'items', '[]')) = 0 then raise exception 'Agrega al menos un producto'; end if;
  if v_pago = 'contado' then perform app.cuenta_valida(v_cuenta); end if;
  if v_pago = 'credito' and v_cli is null then
    if v_nombre = 'Cliente mostrador' then raise exception 'La venta a crédito necesita un cliente'; end if;
    v_cli := app.cliente_por_nombre(null, v_nombre, p_venta ->> 'telefono');
  end if;

  -- Stock suficiente por producto (sumando las líneas repetidas) antes de guardar nada
  for r in select (i ->> 'producto_id')::uuid as producto_id, sum((i ->> 'cantidad')::int) as cantidad
             from jsonb_array_elements(p_venta -> 'items') i group by 1 loop
    if coalesce(r.cantidad, 0) <= 0 then raise exception 'La cantidad debe ser mayor a cero'; end if;
    select * into v_p from public.productos where id = r.producto_id for update;
    if not found then raise exception 'Producto no encontrado'; end if;
    select coalesce(sum(stock), 0) into v_stock from public.existencias where producto_id = r.producto_id;
    if v_stock < r.cantidad then
      raise exception 'No hay stock suficiente de %: hay %, pides %', v_p.nombre, v_stock, r.cantidad;
    end if;
  end loop;

  insert into public.ventas (fecha, cliente_id, cliente_nombre, telefono, comercial_id, forma_pago, recargo_pct, cuenta_dinero_id)
  values (v_fecha, v_cli, v_nombre, nullif(p_venta ->> 'telefono', ''), nullif(p_venta ->> 'comercial_id', '')::uuid, v_pago, 0,
          case when v_pago = 'contado' then v_cuenta end)
  returning id, codigo into v_id, v_codigo;

  for it in select * from jsonb_array_elements(p_venta -> 'items') loop
    select * into v_p from public.productos where id = (it ->> 'producto_id')::uuid;
    select coalesce(sum(stock), 0) into v_stock from public.existencias where producto_id = v_p.id;
    -- Costo de lo vendido = costo promedio × cantidad (la última unidad se lleva el valor que queda)
    v_costo := case when v_stock = (it ->> 'cantidad')::int then v_p.valor_inventario
                    else round(v_p.valor_inventario * (it ->> 'cantidad')::int / v_stock) end;
    v_precio := coalesce(nullif(it ->> 'precio_unitario', '')::numeric,
                         case when v_pago = 'credito' and v_p.precio_credito > 0 then v_p.precio_credito else v_p.precio end);
    if v_precio < 0 then raise exception 'El precio no puede ser negativo'; end if;

    insert into public.venta_items (venta_id, producto_id, bodega_id, cantidad, precio_base, precio_unitario, costo_unitario, costo_total)
    values (v_id, v_p.id, v_bodega, (it ->> 'cantidad')::int,
            case when v_pago = 'credito' and v_p.precio_credito > 0 then v_p.precio_credito else v_p.precio end,
            v_precio, round(v_costo / (it ->> 'cantidad')::int, 2), v_costo);

    insert into public.movimientos_inventario (producto_id, bodega_id, tipo, cantidad, valor, fecha, venta_id, motivo)
    values (v_p.id, v_bodega, 'venta', -(it ->> 'cantidad')::int, -v_costo, v_fecha, v_id, 'Venta ' || v_codigo);
  end loop;

  select sum(subtotal) into v_total from public.venta_items where venta_id = v_id;

  if v_pago = 'contado' then
    if v_total > 0 then
      insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto, referencia, venta_id)
      values (v_fecha, v_cuenta, 'ingreso', 'venta', v_total, 'Venta ' || v_codigo || ' · ' || v_nombre, v_codigo, v_id);
    end if;
  else
    v_abono := least(v_abono, v_total);
    insert into public.cuentas_cobrar (tipo, venta_id, cliente_id, cliente_nombre, telefono, comercial_id, fecha_creacion, fecha_vencimiento)
    select 'venta', v.id, v.cliente_id, v.cliente_nombre, v.telefono, v.comercial_id, v_fecha,
           coalesce(nullif(p_venta ->> 'fecha_vencimiento', '')::date, v_fecha + 30)
      from public.ventas v where v.id = v_id
    returning id into v_cc;

    if v_abono > 0 then
      insert into public.abonos (cuenta_id, fecha, valor, etiqueta, cuenta_dinero_id)
      values (v_cc, v_fecha, v_abono, 'Abono inicial', app.cuenta_valida(v_cuenta));
    end if;

    if jsonb_typeof(p_venta -> 'plan') = 'object' then
      perform app.crear_plan(v_cc, (p_venta -> 'plan' ->> 'frecuencia')::public.frecuencia_pago, p_venta -> 'plan' -> 'cuotas');
    end if;

    insert into public.gestiones_cobro (cuenta_id, fecha, tipo, nota) values (v_cc, v_fecha, 'Venta', 'Venta a crédito ' || v_codigo);
  end if;

  return v_id;
end $$;

-- Anular venta: devuelve cantidad y valor al inventario; el dinero y la cartera se borran en cascada
create or replace function public.anular_venta(p_venta uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_codigo text; v_fecha date;
begin
  perform app.exigir('ventas.eliminar');
  select codigo, fecha into v_codigo, v_fecha from public.ventas where id = p_venta;
  if v_codigo is null then raise exception 'Venta no encontrada'; end if;
  -- Misma fecha de la venta: en cualquier reporte la venta anulada es como si no hubiera existido
  insert into public.movimientos_inventario (producto_id, bodega_id, tipo, cantidad, valor, fecha, motivo)
  select producto_id, bodega_id, 'anulacion_venta', cantidad, coalesce(costo_total, cantidad * costo_unitario), v_fecha,
         'Anulación venta ' || v_codigo
    from public.venta_items where venta_id = p_venta;
  delete from public.ventas where id = p_venta;
end $$;

-- ---------------------------------------------------------------------
-- 13. RPC: abonos de clientes (con fecha y cuenta de dinero)
-- ---------------------------------------------------------------------
drop function if exists public.registrar_abono(uuid, numeric, uuid, jsonb, text);
create or replace function public.registrar_abono(
  p_cuenta uuid, p_valor numeric, p_metodo uuid default null, p_aplicaciones jsonb default '[]'::jsonb,
  p_etiqueta text default 'Abono', p_fecha date default current_date, p_cuenta_dinero uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_abono uuid; v_saldo numeric; v_plan uuid;
  v_cuenta uuid := coalesce(p_cuenta_dinero, case when p_metodo is not null then app.cuenta_de_metodo(p_metodo) end);
begin
  perform app.exigir('cartera.crear');
  perform app.exigir_apertura(coalesce(p_fecha, current_date));
  perform app.cuenta_valida(v_cuenta);
  select saldo into v_saldo from public.v_cartera where id = p_cuenta;
  if v_saldo is null then raise exception 'Cuenta no encontrada'; end if;
  if coalesce(p_valor, 0) <= 0 then raise exception 'Escribe el valor del abono'; end if;
  if p_valor > v_saldo then raise exception 'El abono supera el saldo (%)', app.cop(v_saldo); end if;

  select id into v_plan from public.planes_pago where cuenta_id = p_cuenta and vigente;

  insert into public.abonos (cuenta_id, plan_id, fecha, valor, cuenta_dinero_id, etiqueta)
  values (p_cuenta, v_plan, coalesce(p_fecha, current_date), p_valor, v_cuenta, coalesce(p_etiqueta, 'Abono')) returning id into v_abono;

  insert into public.abono_aplicaciones (abono_id, cuota_id, valor)
  select v_abono, (a ->> 'cuota_id')::uuid, (a ->> 'valor')::numeric
    from jsonb_array_elements(coalesce(p_aplicaciones, '[]')) a
   where (a ->> 'valor')::numeric > 0;

  return v_abono;
end $$;

-- ---------------------------------------------------------------------
-- 14. RPC: gastos
-- ---------------------------------------------------------------------
create or replace function public.registrar_gasto(
  p_concepto uuid, p_valor numeric, p_cuenta_dinero uuid, p_fecha date default current_date, p_descripcion text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_nombre text;
begin
  perform app.exigir('caja.crear');
  perform app.exigir_apertura(coalesce(p_fecha, current_date));
  perform app.cuenta_valida(p_cuenta_dinero);
  select nombre into v_nombre from public.conceptos_gasto where id = p_concepto;
  if v_nombre is null then raise exception 'Elige el concepto del gasto'; end if;
  if coalesce(p_valor, 0) <= 0 then raise exception 'Escribe el valor del gasto'; end if;
  insert into public.salidas (fecha, tipo, descripcion, valor, cuenta_dinero_id, concepto_gasto_id)
  values (coalesce(p_fecha, current_date), 'operativo', coalesce(nullif(trim(p_descripcion), ''), v_nombre), p_valor, p_cuenta_dinero, p_concepto)
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 15. Arqueo: solo registra la diferencia (no crea ajustes)
--     Traslado: exige saldos iniciales y fecha desde la apertura
-- ---------------------------------------------------------------------
create or replace function public.registrar_arqueo(p_cuenta uuid, p_contado numeric, p_conteo jsonb default null, p_nota text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_sis numeric; v_nombre text;
begin
  perform app.exigir('caja.editar');
  select nombre into v_nombre from public.cuentas_dinero where id = p_cuenta;
  if v_nombre is null then raise exception 'Cuenta no encontrada'; end if;
  if exists (select 1 from public.cierres_caja where cuenta_id = p_cuenta and fecha = current_date) then
    raise exception 'Ya hiciste el arqueo de % hoy', v_nombre;
  end if;
  select coalesce(sum(case when tipo = 'ingreso' then valor else -valor end), 0) into v_sis
    from public.movimientos_dinero where cuenta_id = p_cuenta and fecha <= current_date;
  insert into public.cierres_caja (cuenta_id, saldo_sistema, saldo_contado, conteo, nota)
  values (p_cuenta, v_sis, p_contado, p_conteo, nullif(trim(p_nota), ''))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.registrar_traslado(p_desde uuid, p_hasta uuid, p_valor numeric, p_fecha date default current_date, p_concepto text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_t uuid := gen_random_uuid(); v_disp numeric; v_a text; v_b text;
begin
  perform app.exigir('caja.crear');
  perform app.exigir_apertura(coalesce(p_fecha, current_date));
  if p_desde = p_hasta then raise exception 'Las cuentas deben ser distintas'; end if;
  if coalesce(p_valor, 0) <= 0 then raise exception 'Escribe el valor'; end if;
  select nombre into v_a from public.cuentas_dinero where id = p_desde and activa;
  select nombre into v_b from public.cuentas_dinero where id = p_hasta and activa;
  if v_a is null or v_b is null then raise exception 'Cuenta no encontrada'; end if;

  select coalesce(sum(case when tipo = 'ingreso' then valor else -valor end), 0) into v_disp
    from public.movimientos_dinero where cuenta_id = p_desde and fecha <= p_fecha;
  if p_valor > v_disp then raise exception 'En % hay % a esa fecha. No alcanza para el traslado.', v_a, app.cop(v_disp); end if;

  insert into public.movimientos_caja (fecha, cuenta_id, tipo, origen, categoria, concepto, valor, traslado_id) values
    (p_fecha, p_desde, 'egreso',  'traslado', 'Traslado', coalesce(nullif(trim(p_concepto), ''), 'Traslado de ' || v_a || ' a ' || v_b) || ' (sale)',  p_valor, v_t),
    (p_fecha, p_hasta, 'ingreso', 'traslado', 'Traslado', coalesce(nullif(trim(p_concepto), ''), 'Traslado de ' || v_a || ' a ' || v_b) || ' (entra)', p_valor, v_t);
  return v_t;
end $$;

-- ---------------------------------------------------------------------
-- 16. Reporte del ejercicio (todo en un JSON)
--   · Estado de resultados del periodo [desde, hasta]
--   · Balance al cierre (hasta) y al inicio (día anterior a desde; los saldos
--     iniciales cuentan siempre como anteriores al periodo)
--   · Movimiento de cada cuenta, resumen de la operación y cuadre
-- ---------------------------------------------------------------------
create or replace function app.balance_al(p_fecha date) returns jsonb
language sql stable security definer set search_path = public as $$
  with cuentas as (
    select c.id, c.nombre, c.orden,
           coalesce(sum(case when m.tipo = 'ingreso' then m.valor else -m.valor end)
                    filter (where m.fecha <= p_fecha or m.origen = 'inicial'), 0) as saldo
      from public.cuentas_dinero c left join public.movimientos_dinero m on m.cuenta_id = c.id
     where c.activa group by c.id
  ), inv as (
    select coalesce(sum(valor), 0) as v from public.movimientos_inventario where fecha <= p_fecha or tipo = 'inicial'
  ), car as (
    select cc.id, cc.cliente_nombre,
           coalesce(cc.valor_total, (select sum(i.subtotal) from public.venta_items i where i.venta_id = cc.venta_id), 0)
           + coalesce((select sum(r.valor) from public.recargos_cartera r where r.cuenta_id = cc.id and r.fecha <= p_fecha), 0)
           - coalesce((select sum(a.valor) from public.abonos a where a.cuenta_id = cc.id and a.fecha <= p_fecha), 0) as saldo
      from public.cuentas_cobrar cc
     where cc.fecha_creacion <= p_fecha or cc.inicial
  ), pag as (
    select cp.id, cp.proveedor_id,
           cp.valor - coalesce((select sum(x.valor) from public.pagos_proveedor x where x.cuenta_pagar_id = cp.id and x.fecha <= p_fecha), 0) as saldo
      from public.cuentas_pagar cp
     where cp.fecha <= p_fecha or cp.inicial
  )
  select jsonb_build_object(
    'cuentas',    (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'saldo', saldo) order by orden), '[]') from cuentas),
    'caja',       (select coalesce(sum(saldo), 0) from cuentas),
    'inventario', (select v from inv),
    'cartera',    (select coalesce(sum(saldo), 0) from car),
    'pasivos',    (select coalesce(sum(saldo), 0) from pag),
    'activos',    (select coalesce(sum(saldo), 0) from cuentas) + (select v from inv) + (select coalesce(sum(saldo), 0) from car),
    'patrimonio', (select coalesce(sum(saldo), 0) from cuentas) + (select v from inv) + (select coalesce(sum(saldo), 0) from car)
                  - (select coalesce(sum(saldo), 0) from pag),
    'clientes',   (select coalesce(jsonb_agg(jsonb_build_object('nombre', nombre, 'saldo', saldo) order by saldo desc), '[]')
                     from (select cliente_nombre as nombre, sum(saldo) as saldo from car group by 1 having sum(saldo) > 0) s),
    'proveedores',(select coalesce(jsonb_agg(jsonb_build_object('nombre', nombre, 'saldo', saldo) order by saldo desc), '[]')
                     from (select pr.nombre, sum(pag.saldo) as saldo from pag join public.proveedores pr on pr.id = pag.proveedor_id
                            group by 1 having sum(pag.saldo) > 0) s)
  )
$$;

create or replace function public.reporte_ejercicio(p_desde date, p_hasta date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_ap public.apertura%rowtype;
  v_ini jsonb; v_fin jsonb; v_res jsonb; v_cuentas jsonb; v_resumen jsonb;
  v_contado numeric; v_credito numeric; v_costo numeric; v_gastos numeric; v_recargos numeric; v_ventas numeric;
begin
  perform app.exigir('reportes.ver');
  if p_desde is null or p_hasta is null or p_desde > p_hasta then raise exception 'Revisa el rango de fechas'; end if;
  select * into v_ap from public.apertura;

  v_ini := app.balance_al(p_desde - 1);
  v_fin := app.balance_al(p_hasta);

  -- a) Estado de resultados
  select coalesce(sum(total) filter (where forma_pago = 'contado'), 0), coalesce(sum(total) filter (where forma_pago = 'credito'), 0),
         coalesce(sum(costo), 0)
    into v_contado, v_credito, v_costo
    from public.v_ventas where fecha between p_desde and p_hasta;
  v_ventas := v_contado + v_credito;
  select coalesce(sum(valor), 0) into v_gastos from public.salidas where tipo <> 'prestamo' and fecha between p_desde and p_hasta;
  select coalesce(sum(valor), 0) into v_recargos from public.recargos_cartera where fecha between p_desde and p_hasta;

  v_res := jsonb_build_object(
    'ventas_contado', v_contado, 'ventas_credito', v_credito, 'ventas', v_ventas,
    'costo_ventas', v_costo, 'utilidad_bruta', v_ventas - v_costo,
    'margen_bruto', case when v_ventas > 0 then round((v_ventas - v_costo) * 100 / v_ventas, 1) else 0 end,
    'gastos', v_gastos,
    'gastos_detalle', (select coalesce(jsonb_agg(jsonb_build_object('concepto', concepto, 'valor', valor) order by valor desc), '[]')
                         from (select coalesce(cg.nombre, initcap(s.tipo::text)) as concepto, sum(s.valor) as valor
                                 from public.salidas s left join public.conceptos_gasto cg on cg.id = s.concepto_gasto_id
                                where s.tipo <> 'prestamo' and s.fecha between p_desde and p_hasta group by 1) g),
    'otros_ingresos', v_recargos,
    'utilidad_neta', v_ventas - v_costo - v_gastos + v_recargos,
    'margen_neto', case when v_ventas > 0 then round((v_ventas - v_costo - v_gastos + v_recargos) * 100 / v_ventas, 1) else 0 end
  );

  -- c) Movimiento de cada cuenta en el periodo
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'nombre', c.nombre,
           'saldo_inicial', (select coalesce(sum(case when m.tipo = 'ingreso' then m.valor else -m.valor end), 0)
                               from public.movimientos_dinero m where m.cuenta_id = c.id and (m.fecha < p_desde or m.origen = 'inicial')),
           'entradas', (select coalesce(jsonb_object_agg(origen, valor), '{}') from (
                          select m.origen::text as origen, sum(m.valor) as valor from public.movimientos_dinero m
                           where m.cuenta_id = c.id and m.tipo = 'ingreso' and m.origen <> 'inicial' and m.fecha between p_desde and p_hasta group by 1) e),
           'salidas',  (select coalesce(jsonb_object_agg(origen, valor), '{}') from (
                          select m.origen::text as origen, sum(m.valor) as valor from public.movimientos_dinero m
                           where m.cuenta_id = c.id and m.tipo = 'egreso' and m.fecha between p_desde and p_hasta group by 1) s),
           'total_entradas', (select coalesce(sum(m.valor), 0) from public.movimientos_dinero m
                               where m.cuenta_id = c.id and m.tipo = 'ingreso' and m.origen <> 'inicial' and m.fecha between p_desde and p_hasta),
           'total_salidas',  (select coalesce(sum(m.valor), 0) from public.movimientos_dinero m
                               where m.cuenta_id = c.id and m.tipo = 'egreso' and m.fecha between p_desde and p_hasta),
           'saldo_final', (select coalesce(sum(case when m.tipo = 'ingreso' then m.valor else -m.valor end), 0)
                             from public.movimientos_dinero m where m.cuenta_id = c.id and (m.fecha <= p_hasta or m.origen = 'inicial'))
         ) order by c.orden), '[]')
    into v_cuentas
    from public.cuentas_dinero c where c.activa;

  -- d) Resumen de la operación
  v_resumen := jsonb_build_object(
    'total_comprado', (select coalesce(sum(total), 0) from public.compras where fecha between p_desde and p_hasta),
    'compras_contado', (select coalesce(sum(total), 0) from public.compras where forma_pago = 'contado' and fecha between p_desde and p_hasta),
    'compras_credito', (select coalesce(sum(total), 0) from public.compras where forma_pago = 'credito' and fecha between p_desde and p_hasta),
    'total_vendido', v_ventas,
    'total_gastos', v_gastos,
    'num_compras', (select count(*) from public.compras where fecha between p_desde and p_hasta),
    'num_ventas', (select count(*) from public.ventas where fecha between p_desde and p_hasta),
    'top_productos', (select coalesce(jsonb_agg(t order by t.unidades desc, t.valor desc), '[]') from (
                        select p.nombre, sum(i.cantidad)::int as unidades, sum(i.subtotal) as valor
                          from public.venta_items i join public.ventas v on v.id = i.venta_id join public.productos p on p.id = i.producto_id
                         where v.fecha between p_desde and p_hasta
                         group by p.id, p.nombre order by 2 desc, 3 desc limit 10) t)
  );

  return jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta,
    'apertura', case when v_ap.fecha is null then null else jsonb_build_object('fecha', v_ap.fecha, 'patrimonio', v_ap.patrimonio) end,
    'resultados', v_res,
    'balance_inicial', v_ini,
    'balance', v_fin,
    'cuentas', v_cuentas,
    'resumen', v_resumen,
    -- Cuadre: patrimonio al cierre = patrimonio al inicio del periodo + utilidad neta del periodo
    'cuadre', jsonb_build_object(
      'patrimonio_inicial', (v_ini ->> 'patrimonio')::numeric,
      'utilidad_neta', (v_res ->> 'utilidad_neta')::numeric,
      'esperado', (v_ini ->> 'patrimonio')::numeric + (v_res ->> 'utilidad_neta')::numeric,
      'patrimonio_final', (v_fin ->> 'patrimonio')::numeric,
      'diferencia', (v_fin ->> 'patrimonio')::numeric - (v_ini ->> 'patrimonio')::numeric - (v_res ->> 'utilidad_neta')::numeric
    )
  );
end $$;

-- ---------------------------------------------------------------------
-- 17. Seguridad
-- ---------------------------------------------------------------------
-- Nadie mueve el inventario a mano: solo compras y ventas (RPC)
revoke execute on function public.ajustar_stock(uuid, uuid, int, text)   from public, anon, authenticated;
revoke execute on function public.trasladar_stock(uuid, uuid, uuid, int) from public, anon, authenticated;
revoke execute on function public.crear_producto(jsonb, uuid, int, int)  from public, anon, authenticated;
revoke execute on function public.avanzar_pedido(uuid)                   from public, anon, authenticated;
revoke execute on function public.recibir_pedido(uuid, jsonb)            from public, anon, authenticated;

drop policy if exists productos_insert on public.productos;
drop policy if exists productos_update on public.productos;
drop policy if exists productos_delete on public.productos;
drop policy if exists existencias_insert on public.existencias;
drop policy if exists existencias_update on public.existencias;
drop policy if exists existencias_delete on public.existencias;
drop policy if exists movimientos_inventario_insert on public.movimientos_inventario;
drop policy if exists movimientos_inventario_update on public.movimientos_inventario;
drop policy if exists movimientos_inventario_delete on public.movimientos_inventario;

-- Ventas, sus líneas y abonos solo por RPC (que también mueven inventario y dinero)
drop policy if exists ventas_insert on public.ventas;
drop policy if exists venta_items_insert on public.venta_items;
drop policy if exists venta_items_update on public.venta_items;
drop policy if exists venta_items_delete on public.venta_items;
drop policy if exists abonos_insert on public.abonos;
drop policy if exists abonos_update on public.abonos;

-- Gastos: se crean por RPC; editar y borrar siguen con permisos de Caja (el dinero se ajusta solo)
drop policy if exists salidas_insert on public.salidas;

-- Cuentas de dinero: fijas (Caja, Nequi, Bancolombia)
drop policy if exists cuentas_dinero_insert on public.cuentas_dinero;
drop policy if exists cuentas_dinero_delete on public.cuentas_dinero;

-- Tablas nuevas
alter table public.apertura           enable row level security;
alter table public.compras            enable row level security;
alter table public.compra_items       enable row level security;
alter table public.cuentas_pagar      enable row level security;
alter table public.pagos_proveedor    enable row level security;
alter table public.conceptos_gasto    enable row level security;
alter table public.movimientos_dinero enable row level security;

do $$
declare t text;
begin
  foreach t in array array['apertura','compras','compra_items','cuentas_pagar','pagos_proveedor','conceptos_gasto','movimientos_dinero'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
  end loop;
end $$;
create policy apertura_select           on public.apertura           for select to authenticated using (app.es_miembro());
create policy compras_select            on public.compras            for select to authenticated using (app.tiene_permiso('compras.ver', 'reportes.ver', 'inventario.ver'));
create policy compra_items_select       on public.compra_items       for select to authenticated using (app.tiene_permiso('compras.ver', 'reportes.ver', 'inventario.ver'));
create policy cuentas_pagar_select      on public.cuentas_pagar      for select to authenticated using (app.tiene_permiso('compras.ver', 'reportes.ver'));
create policy pagos_proveedor_select    on public.pagos_proveedor    for select to authenticated using (app.tiene_permiso('compras.ver', 'reportes.ver'));
create policy conceptos_gasto_select    on public.conceptos_gasto    for select to authenticated using (app.es_miembro());
create policy movimientos_dinero_select on public.movimientos_dinero for select to authenticated using (app.tiene_permiso('caja.ver', 'reportes.ver'));

-- Conceptos de gasto: lista editable desde Caja
drop policy if exists conceptos_gasto_insert on public.conceptos_gasto;
drop policy if exists conceptos_gasto_update on public.conceptos_gasto;
create policy conceptos_gasto_insert on public.conceptos_gasto for insert to authenticated with check (app.tiene_permiso('caja.crear', 'caja.editar'));
create policy conceptos_gasto_update on public.conceptos_gasto for update to authenticated using (app.tiene_permiso('caja.editar')) with check (app.tiene_permiso('caja.editar'));
-- (compras, cuentas por pagar, pagos y movimientos de dinero: sin escritura directa, solo por RPC)

grant usage on schema app to authenticated;
grant execute on all functions in schema app to authenticated;
revoke all on function public.cargar_saldos_iniciales(jsonb) from public, anon;
revoke all on function public.registrar_compra(jsonb) from public, anon;
revoke all on function public.registrar_pago_proveedor(uuid, numeric, uuid, date, text) from public, anon;
revoke all on function public.registrar_venta(jsonb) from public, anon;
revoke all on function public.registrar_abono(uuid, numeric, uuid, jsonb, text, date, uuid) from public, anon;
revoke all on function public.registrar_gasto(uuid, numeric, uuid, date, text) from public, anon;
revoke all on function public.reporte_ejercicio(date, date) from public, anon;
grant execute on function public.cargar_saldos_iniciales(jsonb), public.registrar_compra(jsonb),
  public.registrar_pago_proveedor(uuid, numeric, uuid, date, text), public.registrar_venta(jsonb),
  public.registrar_abono(uuid, numeric, uuid, jsonb, text, date, uuid), public.registrar_gasto(uuid, numeric, uuid, date, text),
  public.reporte_ejercicio(date, date) to authenticated;

-- Verificación
select 'Cuentas de dinero activas' as chequeo, string_agg(nombre, ', ' order by orden) as resultado from public.cuentas_dinero where activa
union all select 'Medios de pago activos', string_agg(mp.nombre || ' → ' || c.nombre, ', ' order by mp.orden)
  from public.metodos_pago mp join public.cuentas_dinero c on c.id = mp.cuenta_id where mp.activo
union all select 'Conceptos de gasto', string_agg(nombre, ', ' order by orden) from public.conceptos_gasto
union all select 'Permisos de Compras', count(*)::text from public.permisos where modulo = 'compras'
union all select 'Saldos iniciales', coalesce((select 'Cargados el ' || fecha from public.apertura), 'Pendientes');
