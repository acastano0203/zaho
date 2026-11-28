-- =====================================================================
--  ZAHO · Migración 13 · Inventario inicial desde archivo
--   Los saldos iniciales ahora guardan, por cada producto del inventario,
--   el código, la categoría, la talla y el stock mínimo (vienen del CSV
--   que se sube en Saldos iniciales). Todos son opcionales: si no llegan,
--   el producto se crea igual que antes (código P-0001…).
--   · La categoría se busca sin distinguir mayúsculas y se crea si no existe.
--   · El código no se puede repetir.
--   La cartera inicial también se puede subir desde un CSV: cada deuda llega con su
--   plan de cuotas (frecuencia semanal / quincenal / mensual y las cuotas con fecha).
--   Sin plan queda como antes: una sola cuota a 30 días.
--   Cada deuda inicial trae su concepto:
--   · mercancia → cuenta por cobrar (tipo manual), como antes
--   · prestamo  → préstamo por recuperar (tipo prestamo): sale en Préstamos y sus abonos
--                 entran a caja como "Devolución de préstamo". Al ser saldo inicial no tiene
--                 salida de dinero registrada (la plata se prestó antes de la apertura).
--   Un mismo cliente puede tener una deuda de cada concepto.
--
--  Ejecutar en Supabase → SQL Editor → Run (después de la 12). Se puede volver a ejecutar.
-- =====================================================================

-- Un préstamo debe venir de una salida de dinero, salvo que sea saldo inicial
alter table public.cuentas_cobrar drop constraint if exists cuentas_prestamo_ck;
alter table public.cuentas_cobrar add constraint cuentas_prestamo_ck
  check (tipo <> 'prestamo' or ((salida_id is not null or inicial) and venta_id is null and valor_total is not null));

-- Categoría por nombre (la crea si no existe). Vacío → null.
create or replace function app.categoria_por_nombre(p_nombre text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid; v_nombre text := nullif(regexp_replace(trim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), '');
begin
  if v_nombre is null then return null; end if;
  select id into v from public.categorias where lower(nombre) = lower(v_nombre) order by activo desc limit 1;
  if v is null then
    insert into public.categorias (nombre) values (v_nombre) returning id into v;
  else
    update public.categorias set activo = true where id = v and not activo;
  end if;
  return v;
end $$;

/*
  cargar_saldos_iniciales(p) — una sola vez, antes de cualquier operación
  p = {
    "fecha": "2026-11-01",
    "cuentas":    [{"cuenta_id": uuid, "valor": 500000}],
    "inventario": [{"nombre": "Jean clásico", "cantidad": 10, "costo": 40000, "precio_contado": 90000, "precio_credito": 100000,
                    "codigo": "JEA1"|null, "categoria": "Jean"|null, "talla": "10"|null, "stock_minimo": 2|null}],
    "cartera":    [{"cliente_id": uuid|null, "cliente_nombre": "Ana", "telefono": "", "valor": 120000, "fecha_vencimiento": date|null,
                    "concepto": "mercancia"|"prestamo" (por defecto mercancia),
                    "plan": {"frecuencia": "quincenal", "cuotas": [{"numero": 1, "fecha_vencimiento": date, "valor": 60000}, …]} | null}],
    "pagar":      [{"proveedor_id": uuid|null, "proveedor_nombre": "Textiles SAS", "valor": 300000, "fecha_vencimiento": date|null}]
  }
*/
create or replace function public.cargar_saldos_iniciales(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_fecha date := coalesce((p ->> 'fecha')::date, current_date);
  v_bodega uuid := app.bodega_principal();
  x jsonb; v_id uuid; v_cli uuid; v_prov uuid; v_codigo text; v_prestamo boolean;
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
    v_codigo := nullif(upper(trim(coalesce(x ->> 'codigo', ''))), '');
    if v_codigo is not null and exists (select 1 from public.productos where upper(codigo) = v_codigo) then
      raise exception 'El código % está repetido (producto %)', v_codigo, x ->> 'nombre';
    end if;
    v_id := app.producto_por_nombre(null, x ->> 'nombre', (x ->> 'precio_contado')::numeric, (x ->> 'precio_credito')::numeric);
    update public.productos
       set codigo       = coalesce(v_codigo, codigo),
           categoria_id = coalesce(app.categoria_por_nombre(x ->> 'categoria'), categoria_id),
           talla        = coalesce(nullif(trim(coalesce(x ->> 'talla', '')), ''), talla)
     where id = v_id;
    update public.existencias set stock_minimo = greatest(coalesce((x ->> 'stock_minimo')::int, stock_minimo), 0)
     where producto_id = v_id and bodega_id = v_bodega;
    insert into public.movimientos_inventario (producto_id, bodega_id, tipo, cantidad, valor, fecha, motivo)
    values (v_id, v_bodega, 'inicial', (x ->> 'cantidad')::int, (x ->> 'cantidad')::int * (x ->> 'costo')::numeric, v_fecha, 'Inventario inicial');
    v_inv := v_inv + (x ->> 'cantidad')::int * (x ->> 'costo')::numeric;
  end loop;

  -- Cartera de clientes
  for x in select * from jsonb_array_elements(coalesce(p -> 'cartera', '[]')) loop
    if coalesce((x ->> 'valor')::numeric, 0) <= 0 then raise exception 'El valor que debe % debe ser mayor a cero', x ->> 'cliente_nombre'; end if;
    if coalesce(nullif(x ->> 'concepto', ''), 'mercancia') not in ('mercancia', 'prestamo') then
      raise exception 'El concepto de % debe ser mercancía o préstamo', x ->> 'cliente_nombre';
    end if;
    v_prestamo := (x ->> 'concepto') = 'prestamo';
    v_cli := app.cliente_por_nombre((x ->> 'cliente_id')::uuid, x ->> 'cliente_nombre', x ->> 'telefono');
    insert into public.cuentas_cobrar (tipo, inicial, cliente_id, cliente_nombre, telefono, fecha_creacion, fecha_vencimiento, valor_total, concepto)
    select case when v_prestamo then 'prestamo' else 'manual' end::public.tipo_cuenta, true, c.id, c.nombre, c.telefono, v_fecha,
           coalesce((x ->> 'fecha_vencimiento')::date, v_fecha + 30), (x ->> 'valor')::numeric,
           case when v_prestamo then 'Saldo inicial · préstamo' else 'Saldo inicial · mercancía' end
      from public.clientes c where c.id = v_cli
    returning id into v_id;
    insert into public.gestiones_cobro (cuenta_id, fecha, tipo, nota)
    values (v_id, v_fecha, 'Registro', case when v_prestamo then 'Saldo inicial de préstamo' else 'Saldo inicial de cartera (mercancía)' end);
    -- Plan de cuotas: las cuotas deben sumar el saldo y vencer después de la apertura
    if jsonb_typeof(x -> 'plan') = 'object' and jsonb_array_length(coalesce(x -> 'plan' -> 'cuotas', '[]')) > 0 then
      if (select coalesce(sum((q ->> 'valor')::numeric), 0) from jsonb_array_elements(x -> 'plan' -> 'cuotas') q) <> (x ->> 'valor')::numeric then
        raise exception 'Las cuotas de % no suman su saldo', x ->> 'cliente_nombre';
      end if;
      if exists (select 1 from jsonb_array_elements(x -> 'plan' -> 'cuotas') q
                  where coalesce((q ->> 'valor')::numeric, 0) <= 0 or (q ->> 'fecha_vencimiento')::date < v_fecha) then
        raise exception 'Revisa las cuotas de %: cada una debe tener valor y vencer desde la fecha de apertura', x ->> 'cliente_nombre';
      end if;
      perform app.crear_plan(v_id, (x -> 'plan' ->> 'frecuencia')::public.frecuencia_pago, x -> 'plan' -> 'cuotas');
    end if;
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

revoke all on function app.categoria_por_nombre(text) from public, anon;
grant execute on function app.categoria_por_nombre(text) to authenticated;
