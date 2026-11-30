-- =====================================================================
--  ZAHO · Migración 16 · Notas crédito de ventas
--   Una venta registrada no se modifica: se corrige con una NOTA CRÉDITO
--   (NC-001, NC-002…) ligada a la venta y con su propia fecha.
--   Una nota puede devolver productos (total o parcial) y/o rebajar el valor
--   (descuento o corrección de precio). Para un cambio de producto se hace
--   la nota crédito y luego una venta nueva.
--
--   · Inventario: lo devuelto entra al kardex con el MISMO costo de la venta.
--   · Venta de contado: se le devuelve el dinero al cliente (sale de Caja,
--     Nequi o Bancolombia).
--   · Venta a crédito: baja el saldo de la cuenta por cobrar (repartido desde
--     la última cuota). Si el cliente ya pagó más de lo que queda, el
--     excedente se le devuelve en dinero.
--   · Reportes: la nota resta ventas y costo de ventas en la fecha de la nota.
--   · Anular venta sigue igual: borra la venta con sus notas crédito.
--   Requiere el permiso ventas.editar.
--
--  Ejecutar en Supabase → SQL Editor → Run (después de la 15). Se puede volver a ejecutar.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Tipos
-- ---------------------------------------------------------------------
alter type public.tipo_movimiento add value if not exists 'devolucion_venta';
alter type public.origen_dinero add value if not exists 'devolucion';

-- ---------------------------------------------------------------------
-- 1. Tablas
-- ---------------------------------------------------------------------
create sequence if not exists public.notas_credito_numero_seq start 1;

create table if not exists public.notas_credito (
  id                uuid primary key default gen_random_uuid(),
  numero            bigint not null unique default nextval('public.notas_credito_numero_seq'),
  codigo            text generated always as ('NC-' || lpad(numero::text, 3, '0')) stored,
  venta_id          uuid not null references public.ventas (id) on delete cascade,
  fecha             date not null default current_date,
  motivo            text not null check (length(trim(motivo)) > 0),
  total             numeric(14,2) not null,
  costo             numeric(14,2) not null default 0,              -- costo de lo devuelto (vuelve al inventario)
  rebaja_cartera    numeric(14,2) not null default 0 check (rebaja_cartera >= 0),
  reembolso         numeric(14,2) not null default 0 check (reembolso >= 0),
  cuenta_dinero_id  uuid references public.cuentas_dinero (id) on delete restrict,
  created_by        uuid references public.perfiles (id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  constraint notas_credito_cuadre_ck check (rebaja_cartera + reembolso = total)
);
alter sequence public.notas_credito_numero_seq owned by public.notas_credito.numero;
-- Total 0 permitido: devolución de un producto que se vendió en $0 (por ejemplo, para corregir el precio con una venta nueva)
alter table public.notas_credito drop constraint if exists notas_credito_total_check;
alter table public.notas_credito drop constraint if exists notas_credito_total_ck;
alter table public.notas_credito add constraint notas_credito_total_ck check (total >= 0);
create index if not exists notas_credito_venta_idx on public.notas_credito (venta_id);
create index if not exists notas_credito_fecha_idx on public.notas_credito (fecha);
comment on table public.notas_credito is 'Correcciones de ventas: devoluciones y rebajas de valor. total = rebaja_cartera + reembolso';

create table if not exists public.nota_credito_items (
  id               uuid primary key default gen_random_uuid(),
  nota_credito_id  uuid not null references public.notas_credito (id) on delete cascade,
  venta_item_id    uuid not null references public.venta_items (id) on delete cascade,
  producto_id      uuid not null references public.productos (id) on delete restrict,
  cantidad         integer not null default 0 check (cantidad >= 0),   -- unidades devueltas
  valor            numeric(14,2) not null check (valor >= 0),          -- valor que se le acredita al cliente
  costo            numeric(14,2) not null default 0,                   -- costo de las unidades devueltas
  constraint nota_credito_items_algo_ck check (cantidad > 0 or valor > 0)
);
create index if not exists nota_credito_items_nota_idx on public.nota_credito_items (nota_credito_id);
create index if not exists nota_credito_items_item_idx on public.nota_credito_items (venta_item_id);

-- Documento de origen en inventario, dinero y cartera
alter table public.movimientos_inventario add column if not exists nota_credito_id uuid;
alter table public.movimientos_dinero add column if not exists nota_credito_id uuid;
alter table public.abonos add column if not exists nota_credito_id uuid;
do $$ begin
  alter table public.movimientos_inventario add constraint movimientos_nota_credito_fk
    foreign key (nota_credito_id) references public.notas_credito (id) on delete set null;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter table public.movimientos_dinero add constraint movimientos_dinero_nota_credito_fk
    foreign key (nota_credito_id) references public.notas_credito (id) on delete cascade;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter table public.abonos add constraint abonos_nota_credito_fk
    foreign key (nota_credito_id) references public.notas_credito (id) on delete cascade;
exception when duplicate_object then null;
end $$;
create unique index if not exists movimientos_dinero_nc_uq on public.movimientos_dinero (nota_credito_id) where nota_credito_id is not null;

alter table public.movimientos_dinero drop constraint if exists movimientos_dinero_un_origen;
alter table public.movimientos_dinero add constraint movimientos_dinero_un_origen check (
  num_nonnulls(venta_id, abono_id, compra_id, pago_proveedor_id, salida_id, movimiento_caja_id, nota_credito_id)
    = case when origen = 'inicial' then 0 else 1 end);

-- La nota crédito en cartera es un ajuste: baja la deuda sin entrar dinero (no es gasto: resta ventas)
alter table public.abonos drop constraint if exists abonos_ajuste_ck;
alter table public.abonos add constraint abonos_ajuste_ck check (ajuste is null or ajuste in ('descuento', 'incobrable', 'nota_credito'));
comment on column public.abonos.ajuste is 'descuento | incobrable: baja la deuda sin entrar dinero y es gasto · nota_credito: baja la deuda y resta ventas';

-- ---------------------------------------------------------------------
-- 2. Vistas con el documento NC
-- ---------------------------------------------------------------------
create or replace view public.v_kardex with (security_invoker = true) as
select
  m.id, m.producto_id, m.fecha, m.tipo::text as tipo, m.cantidad, m.valor, m.motivo,
  coalesce(nc.codigo, v.codigo, c.codigo) as documento,
  case when c.id is not null then pr.nombre || ' · factura ' || c.numero_factura
       when v.id is not null then v.cliente_nombre end as tercero,
  sum(m.cantidad) over w as saldo_cantidad,
  sum(m.valor)    over w as saldo_valor,
  m.created_at
from public.movimientos_inventario m
left join public.ventas v on v.id = m.venta_id
left join public.compras c on c.id = m.compra_id
left join public.proveedores pr on pr.id = c.proveedor_id
left join public.notas_credito nc on nc.id = m.nota_credito_id
window w as (partition by m.producto_id order by m.fecha, m.id);

create or replace view public.v_libro_caja with (security_invoker = true) as
select m.fecha, m.cuenta_id, c.nombre as cuenta, m.tipo::text as tipo, m.origen::text as origen, m.concepto, m.valor,
       case when m.tipo = 'ingreso' then m.valor else 0 end as entrada,
       case when m.tipo = 'egreso'  then m.valor else 0 end as salida,
       sum(case when m.tipo = 'ingreso' then m.valor else -m.valor end)
         over (partition by m.cuenta_id order by m.fecha, case when m.origen = 'inicial' then 0 else 1 end, m.id) as saldo_cuenta,
       coalesce(m.venta_id, m.abono_id, m.compra_id, m.pago_proveedor_id, m.salida_id, m.movimiento_caja_id, m.nota_credito_id) as ref_id,
       m.referencia, m.id
  from public.movimientos_dinero m
  join public.cuentas_dinero c on c.id = m.cuenta_id;

-- ---------------------------------------------------------------------
-- 3. RPC: registrar nota crédito
-- ---------------------------------------------------------------------
/*
  registrar_nota_credito(p)
  p = {
    "venta_id": uuid, "fecha": date, "motivo": text,
    "cuenta_dinero_id": uuid (de dónde sale el dinero que se le devuelve al cliente; si hay reembolso),
    "items": [{"venta_item_id": uuid, "cantidad": int (unidades devueltas, 0 = solo rebaja), "valor": n (valor a acreditar)}]
  }
  Devuelve { "codigo": "NC-001", "total": n, "reembolso": n, "rebaja_cartera": n }
*/
create or replace function public.registrar_nota_credito(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.ventas%rowtype;
  v_fecha date := coalesce((p ->> 'fecha')::date, current_date);
  v_motivo text := nullif(trim(coalesce(p ->> 'motivo', '')), '');
  v_cuenta uuid := nullif(p ->> 'cuenta_dinero_id', '')::uuid;
  v_bodega uuid := app.bodega_principal();
  x jsonb; r record; q record;
  v_cant int; v_valor numeric; v_costo numeric;
  v_total numeric; v_costo_total numeric;
  v_cc uuid; v_saldo numeric := 0; v_rebaja numeric := 0; v_reembolso numeric := 0;
  v_nc uuid; v_codigo text; v_plan uuid; v_abono uuid; v_resto numeric; v_aplica numeric;
begin
  perform app.exigir('ventas.editar');
  select * into v from public.ventas where id = nullif(p ->> 'venta_id', '')::uuid for update;
  if not found then raise exception 'Venta no encontrada'; end if;
  if v_motivo is null then raise exception 'Escribe el motivo de la nota crédito'; end if;
  if v_fecha < v.fecha then raise exception 'La fecha de la nota no puede ser anterior a la venta (%)', to_char(v.fecha, 'DD/MM/YYYY'); end if;
  perform app.exigir_apertura(v_fecha);

  create temp table if not exists tmp_nc_items (
    venta_item_id uuid, producto_id uuid, bodega_id uuid, cantidad int, valor numeric, costo numeric
  ) on commit drop;
  truncate tmp_nc_items;

  -- Validación de cada línea contra lo que queda de la venta (descontando notas anteriores)
  for x in select * from jsonb_array_elements(coalesce(p -> 'items', '[]')) loop
    v_cant := coalesce(nullif(x ->> 'cantidad', '')::int, 0);
    v_valor := coalesce(nullif(x ->> 'valor', '')::numeric, 0);
    if v_cant < 0 or v_valor < 0 then raise exception 'Las unidades y los valores no pueden ser negativos'; end if;
    if v_cant = 0 and v_valor = 0 then continue; end if;

    select vi.id, vi.producto_id, vi.bodega_id, vi.cantidad, vi.subtotal, pr.nombre,
           coalesce(vi.costo_total, vi.cantidad * vi.costo_unitario) as costo_total,
           coalesce(prev.cant, 0) as cant_prev, coalesce(prev.valor, 0) as valor_prev, coalesce(prev.costo, 0) as costo_prev
      into r
      from public.venta_items vi
      join public.productos pr on pr.id = vi.producto_id
      left join lateral (select sum(ni.cantidad) as cant, sum(ni.valor) as valor, sum(ni.costo) as costo
                           from public.nota_credito_items ni where ni.venta_item_id = vi.id) prev on true
     where vi.id = nullif(x ->> 'venta_item_id', '')::uuid and vi.venta_id = v.id;
    if not found then raise exception 'El producto no pertenece a la venta %', v.codigo; end if;
    if exists (select 1 from tmp_nc_items where venta_item_id = r.id) then raise exception 'El producto % está repetido en la nota', r.nombre; end if;

    if v_cant > r.cantidad - r.cant_prev then
      raise exception 'De % solo quedan % unidades por devolver', r.nombre, r.cantidad - r.cant_prev;
    end if;
    if v_valor > r.subtotal - r.valor_prev then
      raise exception 'El valor de % (%) supera lo que queda por acreditar de esa línea (%)', r.nombre, app.cop(v_valor), app.cop(r.subtotal - r.valor_prev);
    end if;
    -- Costo de lo devuelto: el de la venta (la última unidad se lleva lo que queda, sin redondeos)
    v_costo := case when v_cant = 0 then 0
                    when v_cant = r.cantidad - r.cant_prev then r.costo_total - r.costo_prev
                    else round(r.costo_total * v_cant / r.cantidad, 2) end;
    insert into tmp_nc_items values (r.id, r.producto_id, r.bodega_id, v_cant, v_valor, v_costo);
  end loop;

  select coalesce(sum(valor), 0), coalesce(sum(costo), 0) into v_total, v_costo_total from tmp_nc_items;
  if not exists (select 1 from tmp_nc_items) then raise exception 'Escribe las unidades devueltas o el valor a rebajar'; end if;

  -- ¿Cuánto baja la deuda y cuánto se le devuelve en dinero?
  if v.forma_pago = 'credito' then
    select id, saldo into v_cc, v_saldo from public.v_cartera where venta_id = v.id;
    v_rebaja := least(v_total, greatest(coalesce(v_saldo, 0), 0));
  end if;
  v_reembolso := v_total - v_rebaja;
  if v_reembolso > 0 then perform app.cuenta_valida(v_cuenta); else v_cuenta := null; end if;

  insert into public.notas_credito (venta_id, fecha, motivo, total, costo, rebaja_cartera, reembolso, cuenta_dinero_id)
  values (v.id, v_fecha, v_motivo, v_total, v_costo_total, v_rebaja, v_reembolso, v_cuenta)
  returning id, codigo into v_nc, v_codigo;

  insert into public.nota_credito_items (nota_credito_id, venta_item_id, producto_id, cantidad, valor, costo)
  select v_nc, venta_item_id, producto_id, cantidad, valor, costo from tmp_nc_items;

  -- Inventario: lo devuelto entra con el costo de la venta (el trigger suma cantidad y valor)
  insert into public.movimientos_inventario (producto_id, bodega_id, tipo, cantidad, valor, fecha, venta_id, nota_credito_id, motivo)
  select producto_id, coalesce(bodega_id, v_bodega), 'devolucion_venta', cantidad, costo, v_fecha, v.id, v_nc,
         'Devolución ' || v_codigo || ' · venta ' || v.codigo
    from tmp_nc_items where cantidad > 0;

  -- Dinero que se le devuelve al cliente
  if v_reembolso > 0 then
    insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto, referencia, nota_credito_id)
    values (v_fecha, v_cuenta, 'egreso', 'devolucion', v_reembolso,
            'Nota crédito ' || v_codigo || ' · venta ' || v.codigo || ' · ' || v.cliente_nombre, v_codigo, v_nc);
  end if;

  -- Cartera: baja la deuda (ajuste sin dinero), repartido desde la última cuota pendiente
  if v_rebaja > 0 then
    select id into v_plan from public.planes_pago where cuenta_id = v_cc and vigente;
    insert into public.abonos (cuenta_id, plan_id, fecha, valor, etiqueta, ajuste, nota_credito_id)
    values (v_cc, v_plan, v_fecha, v_rebaja, 'Nota crédito ' || v_codigo, 'nota_credito', v_nc)
    returning id into v_abono;

    if v_plan is not null then
      v_resto := v_rebaja;
      for q in
        select cu.id, cu.valor
               + coalesce((select sum(rc.valor) from public.recargos_cartera rc where rc.cuota_id = cu.id), 0)
               - coalesce((select sum(aa.valor) from public.abono_aplicaciones aa where aa.cuota_id = cu.id), 0) as pendiente
          from public.cuotas cu where cu.plan_id = v_plan order by cu.numero desc
      loop
        exit when v_resto <= 0;
        v_aplica := least(v_resto, greatest(q.pendiente, 0));
        if v_aplica > 0 then
          insert into public.abono_aplicaciones (abono_id, cuota_id, valor) values (v_abono, q.id, v_aplica);
          v_resto := v_resto - v_aplica;
        end if;
      end loop;
    end if;

    insert into public.gestiones_cobro (cuenta_id, fecha, tipo, nota)
    values (v_cc, v_fecha, 'Nota crédito', 'Nota crédito ' || v_codigo || ' por ' || app.cop(v_total) || ' · ' || v_motivo
            || case when v_reembolso > 0 then ' · se le devolvieron ' || app.cop(v_reembolso) else '' end);
  end if;

  return jsonb_build_object('codigo', v_codigo, 'total', v_total, 'reembolso', v_reembolso, 'rebaja_cartera', v_rebaja);
end $$;

-- ---------------------------------------------------------------------
-- 4. Anular venta: igual que antes, pero no devuelve dos veces lo que ya
--    entró por notas crédito (sus devoluciones quedan en el kardex y la
--    anulación devuelve solo lo que faltaba). Las notas se borran con la venta.
-- ---------------------------------------------------------------------
create or replace function public.anular_venta(p_venta uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_codigo text; v_fecha date;
begin
  perform app.exigir('ventas.eliminar');
  select codigo, fecha into v_codigo, v_fecha from public.ventas where id = p_venta;
  if v_codigo is null then raise exception 'Venta no encontrada'; end if;
  insert into public.movimientos_inventario (producto_id, bodega_id, tipo, cantidad, valor, fecha, motivo)
  select vi.producto_id, vi.bodega_id, 'anulacion_venta', vi.cantidad - coalesce(d.cant, 0),
         coalesce(vi.costo_total, vi.cantidad * vi.costo_unitario) - coalesce(d.costo, 0), v_fecha,
         'Anulación venta ' || v_codigo
    from public.venta_items vi
    left join lateral (select sum(ni.cantidad) as cant, sum(ni.costo) as costo
                         from public.nota_credito_items ni where ni.venta_item_id = vi.id) d on true
   where vi.venta_id = p_venta and vi.cantidad - coalesce(d.cant, 0) > 0;
  delete from public.ventas where id = p_venta;
end $$;

-- ---------------------------------------------------------------------
-- 5. Reportes: las notas crédito no son gasto (restan ventas)
-- ---------------------------------------------------------------------
create or replace function app.gastos_periodo(p_desde date, p_hasta date)
returns table (concepto text, valor numeric) language sql stable security definer set search_path = public as $$
  select coalesce(cg.nombre, initcap(s.tipo::text)), s.valor
    from public.salidas s left join public.conceptos_gasto cg on cg.id = s.concepto_gasto_id
   where s.tipo <> 'prestamo' and s.fecha between p_desde and p_hasta
  union all
  select case a.ajuste when 'descuento' then 'Descuentos a clientes' else 'Cartera incobrable' end, a.valor
    from public.abonos a
   where a.ajuste in ('descuento', 'incobrable') and a.fecha between p_desde and p_hasta
$$;

-- Reporte del ejercicio (igual que en la 12, con las notas crédito)
create or replace function public.reporte_ejercicio(p_desde date, p_hasta date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_ap public.apertura%rowtype;
  v_ini jsonb; v_fin jsonb; v_res jsonb; v_cuentas jsonb; v_resumen jsonb;
  v_contado numeric; v_credito numeric; v_costo numeric; v_gastos numeric; v_recargos numeric; v_ventas numeric;
  v_nc numeric; v_nc_costo numeric;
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
  -- Notas crédito del periodo (por su fecha): restan ventas y costo de lo vendido
  select coalesce(sum(total), 0), coalesce(sum(costo), 0) into v_nc, v_nc_costo
    from public.notas_credito where fecha between p_desde and p_hasta;
  v_costo := v_costo - v_nc_costo;
  v_ventas := v_contado + v_credito - v_nc;
  select coalesce(sum(valor), 0) into v_gastos from app.gastos_periodo(p_desde, p_hasta);
  select coalesce(sum(valor), 0) into v_recargos from public.recargos_cartera where fecha between p_desde and p_hasta;

  v_res := jsonb_build_object(
    'ventas_contado', v_contado, 'ventas_credito', v_credito, 'notas_credito', v_nc, 'ventas', v_ventas,
    'costo_ventas', v_costo, 'utilidad_bruta', v_ventas - v_costo,
    'margen_bruto', case when v_ventas > 0 then round((v_ventas - v_costo) * 100 / v_ventas, 1) else 0 end,
    'gastos', v_gastos,
    'gastos_detalle', (select coalesce(jsonb_agg(jsonb_build_object('concepto', concepto, 'valor', valor) order by valor desc), '[]')
                         from (select concepto, sum(valor) as valor from app.gastos_periodo(p_desde, p_hasta) group by 1) g),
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
    'num_notas_credito', (select count(*) from public.notas_credito where fecha between p_desde and p_hasta),
    'total_notas_credito', v_nc,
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
      'diferencia', (v_fin ->> 'patrimonio')::numeric - (v_ini ->> 'patrimonio')::numeric - (v_res ->> 'utilidad_neta')::numeric,
      -- Inventario: el valor de cada producto = suma de su kardex, y su cantidad = suma de sus movimientos
      'inventario_diferencia', (select coalesce(sum(p.valor_inventario), 0) from public.productos p)
                               - (select coalesce(sum(m.valor), 0) from public.movimientos_inventario m),
      'productos_descuadrados', (select count(*) from public.productos p
                                  where (select coalesce(sum(stock), 0) from public.existencias e where e.producto_id = p.id)
                                     <> (select coalesce(sum(cantidad), 0) from public.movimientos_inventario m where m.producto_id = p.id))
    )
  );
end $$;


-- ---------------------------------------------------------------------
-- 6. Permisos
-- ---------------------------------------------------------------------
alter table public.notas_credito      enable row level security;
alter table public.nota_credito_items enable row level security;
drop policy if exists notas_credito_select on public.notas_credito;
drop policy if exists nota_credito_items_select on public.nota_credito_items;
create policy notas_credito_select      on public.notas_credito      for select to authenticated using (app.es_miembro());
create policy nota_credito_items_select on public.nota_credito_items for select to authenticated using (app.es_miembro());
-- (sin escritura directa: solo por registrar_nota_credito)

update public.permisos set descripcion = 'Editar · Notas crédito de ventas (devoluciones y rebajas)' where clave = 'ventas.editar';

grant execute on all functions in schema app to authenticated;
revoke all on function public.registrar_nota_credito(jsonb) from public, anon;
grant execute on function public.registrar_nota_credito(jsonb) to authenticated;
