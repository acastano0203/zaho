-- =====================================================================
--  ZAHO · Migración 12 · Cuadre estricto
--   El inventario y el estado de resultados cuadran SIEMPRE: nada cambia
--   el patrimonio sin pasar por una operación contable.
--
--   1. Descuento a cliente o deuda incobrable: baja la deuda en Cartera sin mover
--      dinero y queda como gasto en el estado de resultados (antes se podía
--      cambiar el valor de la cuenta a mano).
--   2. Se bloquean en la base de datos los cambios que descuadran:
--      · cambiar el valor, el tipo o la fecha de una cuenta por cobrar, o borrarla
--      · editar o borrar ventas por fuera de anular_venta
--      · editar gastos, crear "otros ingresos", editar cuentas de dinero
--      · crear cuentas por cobrar manuales (la cartera inicial va en los saldos iniciales)
--      Se mantienen las operaciones que cuadran solas: anular venta, borrar un gasto,
--      quitar un recargo, borrar un traslado.
--   3. El reporte del ejercicio también verifica el inventario contra su kardex.
--
--  Ejecutar en Supabase → SQL Editor → Run (después de la 11). Se puede volver a ejecutar.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Ajustes de cartera: un abono que no mueve dinero
-- ---------------------------------------------------------------------
alter table public.abonos add column if not exists ajuste text;
do $$ begin
  alter table public.abonos add constraint abonos_ajuste_ck check (ajuste is null or ajuste in ('descuento', 'incobrable'));
exception when duplicate_object then null;
end $$;
comment on column public.abonos.ajuste is 'descuento | incobrable: baja la deuda sin entrar dinero; es gasto en el estado de resultados';

-- El ajuste no lleva cuenta de dinero
create or replace function app.tg_completar_cuenta() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'abonos' then
    if new.ajuste is not null then
      new.cuenta_dinero_id := null;
      new.metodo_pago_id := null;
      return new;
    end if;
  end if;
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

-- El ajuste no genera movimiento de dinero
create or replace function app.tg_dinero_abono() returns trigger
language plpgsql security definer set search_path = public as $$
declare cc public.cuentas_cobrar%rowtype;
begin
  delete from public.movimientos_dinero where abono_id = new.id;
  if new.ajuste is not null then return new; end if;
  select * into cc from public.cuentas_cobrar where id = new.cuenta_id;
  insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto, referencia, abono_id)
  values (new.fecha, coalesce(new.cuenta_dinero_id, app.cuenta_de_metodo(new.metodo_pago_id)), 'ingreso',
          case when cc.tipo = 'prestamo' then 'recuperado' else 'abono' end::public.origen_dinero, new.valor,
          case when cc.tipo = 'prestamo' then 'Devolución de préstamo' else new.etiqueta end || ' · ' || cc.cliente_nombre,
          (select codigo from public.ventas where id = cc.venta_id), new.id);
  return new;
end $$;

/*
  registrar_ajuste_cartera: descuento al cliente o deuda incobrable.
  Baja el saldo (se reparte entre cuotas como un abono), no mueve dinero
  y queda como gasto del periodo. p_motivo: 'descuento' | 'incobrable'
*/
create or replace function public.registrar_ajuste_cartera(
  p_cuenta uuid, p_valor numeric, p_motivo text, p_fecha date default current_date, p_nota text default null,
  p_aplicaciones jsonb default '[]'::jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_saldo numeric; v_plan uuid; v_etq text;
begin
  perform app.exigir('cartera.editar');
  perform app.exigir_apertura(coalesce(p_fecha, current_date));
  if p_motivo is null or p_motivo not in ('descuento', 'incobrable') then raise exception 'Elige si es un descuento o una deuda incobrable'; end if;
  select saldo into v_saldo from public.v_cartera where id = p_cuenta;
  if v_saldo is null then raise exception 'Cuenta no encontrada'; end if;
  if coalesce(p_valor, 0) <= 0 then raise exception 'Escribe el valor'; end if;
  if p_valor > v_saldo then raise exception 'El valor supera el saldo de la cuenta (%)', app.cop(v_saldo); end if;
  v_etq := case p_motivo when 'descuento' then 'Descuento al cliente' else 'Deuda incobrable' end;

  select id into v_plan from public.planes_pago where cuenta_id = p_cuenta and vigente;
  insert into public.abonos (cuenta_id, plan_id, fecha, valor, etiqueta, ajuste)
  values (p_cuenta, v_plan, coalesce(p_fecha, current_date), p_valor, v_etq, p_motivo)
  returning id into v_id;

  insert into public.abono_aplicaciones (abono_id, cuota_id, valor)
  select v_id, (a ->> 'cuota_id')::uuid, (a ->> 'valor')::numeric
    from jsonb_array_elements(coalesce(p_aplicaciones, '[]')) a where (a ->> 'valor')::numeric > 0;

  insert into public.gestiones_cobro (cuenta_id, fecha, tipo, nota)
  values (p_cuenta, coalesce(p_fecha, current_date), v_etq, v_etq || ' por ' || app.cop(p_valor) || coalesce(' · ' || nullif(trim(p_nota), ''), ''));
  return v_id;
end $$;

-- Gastos del periodo: gastos de Caja + descuentos y deudas incobrables de Cartera
create or replace function app.gastos_periodo(p_desde date, p_hasta date)
returns table (concepto text, valor numeric) language sql stable security definer set search_path = public as $$
  select coalesce(cg.nombre, initcap(s.tipo::text)), s.valor
    from public.salidas s left join public.conceptos_gasto cg on cg.id = s.concepto_gasto_id
   where s.tipo <> 'prestamo' and s.fecha between p_desde and p_hasta
  union all
  select case a.ajuste when 'descuento' then 'Descuentos a clientes' else 'Cartera incobrable' end, a.valor
    from public.abonos a
   where a.ajuste is not null and a.fecha between p_desde and p_hasta
$$;

-- ---------------------------------------------------------------------
-- 2. Reporte del ejercicio: gastos con ajustes de cartera y cuadre del inventario
-- ---------------------------------------------------------------------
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
  select coalesce(sum(valor), 0) into v_gastos from app.gastos_periodo(p_desde, p_hasta);
  select coalesce(sum(valor), 0) into v_recargos from public.recargos_cartera where fecha between p_desde and p_hasta;

  v_res := jsonb_build_object(
    'ventas_contado', v_contado, 'ventas_credito', v_credito, 'ventas', v_ventas,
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
-- 3. Bloqueos: nada cambia el patrimonio sin una operación contable
-- ---------------------------------------------------------------------
-- Cuentas por cobrar: se crean con ventas a crédito, saldos iniciales y préstamos (RPC).
-- Solo se editan sus datos de contacto, nota y vencimiento; no se borran (se anula la venta).
drop policy if exists cuentas_cobrar_insert on public.cuentas_cobrar;
drop policy if exists cuentas_cobrar_delete on public.cuentas_cobrar;
revoke update on public.cuentas_cobrar from authenticated, anon;
grant update (cliente_nombre, telefono, nota, concepto, fecha_vencimiento, comercial_id, cliente_id) on public.cuentas_cobrar to authenticated;
revoke execute on function public.registrar_cuenta_manual(jsonb) from public, anon, authenticated;

-- Ventas: solo por registrar_venta y anular_venta
drop policy if exists ventas_update on public.ventas;
drop policy if exists ventas_delete on public.ventas;

-- Gastos: se crean por registrar_gasto; se pueden borrar (el dinero vuelve solo) pero no editar
drop policy if exists salidas_update on public.salidas;

-- Caja: los traslados van por registrar_traslado; no hay "otros ingresos" ni ediciones
drop policy if exists movimientos_caja_insert on public.movimientos_caja;
drop policy if exists movimientos_caja_update on public.movimientos_caja;

-- Cuentas de dinero fijas: Caja, Nequi y Bancolombia
drop policy if exists cuentas_dinero_update on public.cuentas_dinero;

-- Abonos: por registrar_abono o registrar_ajuste_cartera (borrar uno cuadra solo)
drop policy if exists abonos_insert on public.abonos;
drop policy if exists abonos_update on public.abonos;

grant execute on all functions in schema app to authenticated;
revoke all on function public.registrar_ajuste_cartera(uuid, numeric, text, date, text, jsonb) from public, anon;
grant execute on function public.registrar_ajuste_cartera(uuid, numeric, text, date, text, jsonb) to authenticated;

-- Verificación
select 'Columna de ajuste en abonos' as chequeo, count(*)::text as resultado
  from information_schema.columns where table_name = 'abonos' and column_name = 'ajuste'
union all select 'Políticas que crean o borran cuentas por cobrar', coalesce(string_agg(policyname, ', '), 'ninguna')
  from pg_policies where tablename = 'cuentas_cobrar' and cmd in ('INSERT', 'DELETE')
union all select 'Cuentas manuales habilitadas para la app', has_function_privilege('authenticated', 'public.registrar_cuenta_manual(jsonb)', 'execute')::text;
