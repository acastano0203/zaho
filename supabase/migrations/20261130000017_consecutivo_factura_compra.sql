-- =====================================================================
--  ZAHO · Migración 17 · Consecutivo automático de facturas de compra
--   Los proveedores no entregan factura (compra informal), así que el número
--   de factura ya no se escribe: se asigna solo al registrar la compra,
--   en orden: FV-000001, FV-000002…
--   · Las compras ya registradas conservan el número que se les escribió.
--   · Si un número FV-xxxxxx ya existe (escrito a mano antes), se salta.
--   · El número de una compra no cambia al editarla.
--
--  Ejecutar en Supabase → SQL Editor → Run (después de la 16). Se puede volver a ejecutar.
-- =====================================================================

create sequence if not exists public.compras_factura_seq start 1;

/* Siguiente número libre: FV-000001, FV-000002… (salta los que ya existan) */
create or replace function app.siguiente_factura_compra() returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  loop
    v := 'FV-' || lpad(nextval('public.compras_factura_seq')::text, 6, '0');
    exit when not exists (select 1 from public.compras where lower(trim(numero_factura)) = lower(v));
  end loop;
  return v;
end $$;

/* Al insertar se asigna siempre el consecutivo; al editar se conserva el que tenía */
create or replace function app.tg_compra_factura() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.numero_factura := app.siguiente_factura_compra();
  else
    new.numero_factura := old.numero_factura;
  end if;
  return new;
end $$;

drop trigger if exists tg_compras_factura on public.compras;
create trigger tg_compras_factura before insert or update of numero_factura on public.compras
  for each row execute function app.tg_compra_factura();

/*
  registrar_compra(p) — igual que en la migración 11, pero sin "numero_factura":
  el número lo asigna el consecutivo.
*/
create or replace function public.registrar_compra(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_prod uuid; v_total numeric; x jsonb; v_codigo text; v_factura text; v_prov uuid; v_prov_nombre text;
  v_fecha date := coalesce((p ->> 'fecha')::date, current_date);
  v_pago public.forma_pago := coalesce(nullif(p ->> 'forma_pago', ''), 'contado')::public.forma_pago;
  v_cuenta uuid := nullif(p ->> 'cuenta_dinero_id', '')::uuid;
begin
  perform app.exigir('compras.crear');
  perform app.exigir_apertura(v_fecha);
  if jsonb_array_length(coalesce(p -> 'items', '[]')) = 0 then raise exception 'Agrega al menos un producto'; end if;
  if v_pago = 'contado' then perform app.cuenta_valida(v_cuenta); else v_cuenta := null; end if;

  v_prov := app.proveedor_por_nombre(nullif(p ->> 'proveedor_id', '')::uuid, p ->> 'proveedor_nombre');
  select nombre into v_prov_nombre from public.proveedores where id = v_prov;

  -- numero_factura lo reemplaza el trigger por el consecutivo
  insert into public.compras (proveedor_id, numero_factura, fecha, forma_pago, cuenta_dinero_id, nota)
  values (v_prov, 'auto', v_fecha, v_pago, v_cuenta, nullif(trim(p ->> 'nota'), ''))
  returning id, codigo, numero_factura into v_id, v_codigo, v_factura;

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
            'Compra ' || v_codigo || ' · factura ' || v_factura);

    update public.productos set precio = (x ->> 'precio_contado')::numeric, precio_credito = (x ->> 'precio_credito')::numeric, activo = true
     where id = v_prod;
  end loop;

  select sum(subtotal) into v_total from public.compra_items where compra_id = v_id;
  update public.compras set total = v_total where id = v_id;

  if v_pago = 'contado' then
    if v_total > 0 then
      insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto, referencia, compra_id)
      values (v_fecha, v_cuenta, 'egreso', 'compra', v_total,
              'Compra ' || v_codigo || ' · ' || v_prov_nombre || ' · factura ' || v_factura, v_codigo, v_id);
    end if;
  elsif v_total > 0 then
    insert into public.cuentas_pagar (proveedor_id, compra_id, fecha, fecha_vencimiento, valor, concepto)
    values (v_prov, v_id, v_fecha, nullif(p ->> 'fecha_vencimiento', '')::date, v_total, 'Factura ' || v_factura);
  end if;
  return v_id;
end $$;

revoke all on function public.registrar_compra(jsonb) from public, anon;
grant execute on function public.registrar_compra(jsonb) to authenticated;
grant execute on function app.siguiente_factura_compra() to authenticated;
