-- =====================================================================
--  ZAHO · Migración 15 · Editar compras
--   Corrige una factura de compra ya registrada (proveedor, factura, fecha,
--   forma de pago, medio de pago, vencimiento, nota y productos) sin descuadrar nada:
--   · Inventario: se reemplazan las entradas de la compra en el kardex y se
--     ajustan la cantidad, el valor y el costo promedio de cada producto.
--     No se permite si el inventario de un producto quedaría negativo
--     (unidades de la compra que ya se vendieron).
--   · Dinero (contado): se rehace el egreso en el libro de dinero.
--   · Crédito: se ajusta la cuenta por pagar. No se permite bajar el total por
--     debajo de lo ya pagado, ni pasar a contado una compra con pagos.
--   · Los precios de venta de los productos quedan con los de la compra editada.
--   Requiere el permiso compras.editar.
--
--  Ejecutar en Supabase → SQL Editor → Run (después de la 14). Se puede volver a ejecutar.
-- =====================================================================

/*
  editar_compra(p_compra, p) — p con la misma forma que registrar_compra(p)
  Devuelve el código de la compra (C-001).
*/
create or replace function public.editar_compra(p_compra uuid, p jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_c public.compras%rowtype;
  v_cp public.cuentas_pagar%rowtype;
  v_pagado numeric := 0;
  v_fecha date := coalesce((p ->> 'fecha')::date, current_date);
  v_pago public.forma_pago := coalesce(nullif(p ->> 'forma_pago', ''), 'contado')::public.forma_pago;
  v_cuenta uuid := nullif(p ->> 'cuenta_dinero_id', '')::uuid;
  v_factura text := trim(coalesce(p ->> 'numero_factura', ''));
  v_prov uuid; v_prov_nombre text; v_total numeric;
  v_old_ids bigint[];
  v_bodega uuid := app.bodega_principal();
  x jsonb; v_prod uuid; v_nombre text; r record; v_stock int;
begin
  perform app.exigir('compras.editar');
  select * into v_c from public.compras where id = p_compra for update;
  if not found then raise exception 'Compra no encontrada'; end if;

  perform app.exigir_apertura(v_fecha);
  if jsonb_array_length(coalesce(p -> 'items', '[]')) = 0 then raise exception 'Agrega al menos un producto'; end if;
  if v_factura = '' then raise exception 'Escribe el número de factura'; end if;
  if v_pago = 'contado' then perform app.cuenta_valida(v_cuenta); else v_cuenta := null; end if;

  v_prov := app.proveedor_por_nombre(nullif(p ->> 'proveedor_id', '')::uuid, p ->> 'proveedor_nombre');
  select nombre into v_prov_nombre from public.proveedores where id = v_prov;
  if exists (select 1 from public.compras where id <> p_compra and proveedor_id = v_prov
               and lower(trim(numero_factura)) = lower(v_factura)) then
    raise exception 'La factura % de % ya está registrada', v_factura, v_prov_nombre;
  end if;

  -- Cuenta por pagar actual (si era a crédito) y lo que ya se le pagó
  select * into v_cp from public.cuentas_pagar where compra_id = p_compra for update;
  if v_cp.id is not null then
    select coalesce(sum(valor), 0) into v_pagado from public.pagos_proveedor where cuenta_pagar_id = v_cp.id;
  end if;
  if v_pago = 'contado' and v_pagado > 0 then
    raise exception 'Esta compra a crédito ya tiene pagos por %: no se puede pasar a contado', app.cop(v_pagado);
  end if;

  -- 1. Líneas nuevas (en una tabla temporal, agrupadas por producto)
  create temp table if not exists tmp_compra_items (
    producto_id uuid, cantidad int, costo_unitario numeric, precio_contado numeric, precio_credito numeric
  ) on commit drop;
  truncate tmp_compra_items;

  for x in select * from jsonb_array_elements(p -> 'items') loop
    v_nombre := coalesce(nullif(trim(x ->> 'nombre'), ''), 'el producto');
    if coalesce((x ->> 'cantidad')::int, 0) <= 0 then raise exception 'La cantidad de % debe ser mayor a cero', v_nombre; end if;
    if coalesce((x ->> 'costo_unitario')::numeric, -1) < 0 then raise exception 'Escribe el costo unitario de %', v_nombre; end if;
    if coalesce((x ->> 'precio_contado')::numeric, 0) <= 0 or coalesce((x ->> 'precio_credito')::numeric, 0) <= 0 then
      raise exception 'Escribe los precios de venta de contado y a crédito de %', v_nombre;
    end if;
    v_prod := app.producto_por_nombre(nullif(x ->> 'producto_id', '')::uuid, x ->> 'nombre',
                                      (x ->> 'precio_contado')::numeric, (x ->> 'precio_credito')::numeric);
    if exists (select 1 from tmp_compra_items where producto_id = v_prod) then
      raise exception 'El producto % está repetido: súmalo en una sola línea', v_nombre;
    end if;
    insert into tmp_compra_items values (v_prod, (x ->> 'cantidad')::int, (x ->> 'costo_unitario')::numeric,
                                         (x ->> 'precio_contado')::numeric, (x ->> 'precio_credito')::numeric);
  end loop;

  -- Bloquea los productos involucrados (los de antes y los de ahora)
  perform 1 from public.productos
   where id in (select producto_id from tmp_compra_items
                union select producto_id from public.compra_items where compra_id = p_compra)
   order by id for update;

  -- 2. Validación de inventario: lo que hay hoy - lo que sumó la compra + lo que sumará ahora >= 0
  for r in
    select pr.id, pr.nombre,
           coalesce((select sum(stock) from public.existencias e where e.producto_id = pr.id), 0) as stock,
           coalesce((select sum(cantidad) from public.movimientos_inventario m where m.compra_id = p_compra and m.producto_id = pr.id), 0) as antes,
           coalesce((select sum(cantidad) from tmp_compra_items t where t.producto_id = pr.id), 0) as ahora
      from public.productos pr
     where pr.id in (select producto_id from tmp_compra_items
                     union select producto_id from public.movimientos_inventario where compra_id = p_compra)
  loop
    if r.stock - r.antes + r.ahora < 0 then
      raise exception 'No se puede: de % ya se vendieron unidades de esta compra (hay %, la compra sumó %, quedarían %)',
        r.nombre, r.stock, r.antes, r.stock - r.antes + r.ahora;
    end if;
  end loop;

  -- 3. Encabezado
  update public.compras
     set proveedor_id = v_prov, numero_factura = v_factura, fecha = v_fecha, forma_pago = v_pago,
         cuenta_dinero_id = v_cuenta, nota = nullif(trim(p ->> 'nota'), '')
   where id = p_compra;

  -- 4. Kardex: primero entran las líneas nuevas (el trigger suma cantidad y valor)…
  v_old_ids := array(select id from public.movimientos_inventario where compra_id = p_compra);

  delete from public.compra_items where compra_id = p_compra;
  insert into public.compra_items (compra_id, producto_id, cantidad, costo_unitario, precio_contado, precio_credito)
  select p_compra, producto_id, cantidad, costo_unitario, precio_contado, precio_credito from tmp_compra_items;

  insert into public.movimientos_inventario (producto_id, bodega_id, tipo, cantidad, valor, fecha, compra_id, motivo)
  select producto_id, v_bodega, 'compra', cantidad, cantidad * costo_unitario, v_fecha, p_compra,
         'Compra ' || v_c.codigo || ' · factura ' || v_factura
    from tmp_compra_items;

  -- …y después salen las entradas anteriores (se restan a mano: el trigger solo actúa al insertar)
  for r in select * from public.movimientos_inventario where id = any(v_old_ids) loop
    update public.existencias set stock = stock - r.cantidad
     where producto_id = r.producto_id and bodega_id = r.bodega_id;
    select coalesce(sum(stock), 0) into v_stock from public.existencias where producto_id = r.producto_id;
    update public.productos
       set valor_inventario = valor_inventario - r.valor,
           costo = case when v_stock > 0 then round((valor_inventario - r.valor) / v_stock, 2) else costo end
     where id = r.producto_id;
  end loop;
  delete from public.movimientos_inventario where id = any(v_old_ids);

  -- Precios de venta: los de la compra editada
  update public.productos pr set precio = t.precio_contado, precio_credito = t.precio_credito, activo = true
    from tmp_compra_items t where t.producto_id = pr.id;

  select coalesce(sum(subtotal), 0) into v_total from public.compra_items where compra_id = p_compra;
  update public.compras set total = v_total where id = p_compra;

  -- 5. Dinero (contado): se rehace el egreso
  delete from public.movimientos_dinero where compra_id = p_compra;
  if v_pago = 'contado' and v_total > 0 then
    insert into public.movimientos_dinero (fecha, cuenta_id, tipo, origen, valor, concepto, referencia, compra_id)
    values (v_fecha, v_cuenta, 'egreso', 'compra', v_total,
            'Compra ' || v_c.codigo || ' · ' || v_prov_nombre || ' · factura ' || v_factura, v_c.codigo, p_compra);
  end if;

  -- 6. Cuenta por pagar (crédito)
  if v_pago = 'credito' then
    if v_total < v_pagado then
      raise exception 'Ya se le pagaron % a % por esta compra: el nuevo total (%) no puede ser menor', app.cop(v_pagado), v_prov_nombre, app.cop(v_total);
    end if;
    if v_cp.id is not null then
      if v_total > 0 then
        update public.cuentas_pagar
           set proveedor_id = v_prov, fecha = v_fecha, fecha_vencimiento = nullif(p ->> 'fecha_vencimiento', '')::date,
               valor = v_total, concepto = 'Factura ' || v_factura
         where id = v_cp.id;
      else
        delete from public.cuentas_pagar where id = v_cp.id;
      end if;
    elsif v_total > 0 then
      insert into public.cuentas_pagar (proveedor_id, compra_id, fecha, fecha_vencimiento, valor, concepto)
      values (v_prov, p_compra, v_fecha, nullif(p ->> 'fecha_vencimiento', '')::date, v_total, 'Factura ' || v_factura);
    end if;
  elsif v_cp.id is not null then
    delete from public.cuentas_pagar where id = v_cp.id;
  end if;

  return v_c.codigo;
end $$;

revoke all on function public.editar_compra(uuid, jsonb) from public, anon;
grant execute on function public.editar_compra(uuid, jsonb) to authenticated;

-- El permiso compras.editar ya existe (migración 11). Los roles con compras.crear lo reciben la primera vez.
insert into public.rol_permisos (rol_id, permiso)
select rp.rol_id, 'compras.editar' from public.rol_permisos rp
 where rp.permiso = 'compras.crear'
   and not exists (select 1 from public.rol_permisos x where x.permiso = 'compras.editar')
on conflict do nothing;
update public.permisos set descripcion = 'Editar · Corregir facturas de compra' where clave = 'compras.editar';
