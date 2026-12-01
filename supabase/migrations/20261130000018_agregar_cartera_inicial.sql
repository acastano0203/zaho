-- =====================================================================
--  ZAHO · Migración 18 · Agregar cartera inicial olvidada (solo administrador)
--   Después de cargar los saldos iniciales, el administrador puede agregar
--   deudas de clientes que faltaron (mercancía o préstamo), con su plan de cuotas:
--   · se crean como saldo inicial (con la fecha de apertura), igual que en la carga
--   · el patrimonio inicial (apertura) sube en el valor agregado
--   · cada deuda queda con una gestión "Registro" que dice quién la agregó y por qué
--
--  Ejecutar en Supabase → SQL Editor → Run (después de la 17). Se puede volver a ejecutar.
-- =====================================================================

/*
  agregar_cartera_inicial(p)
  p = { "motivo": text, "cartera": [ mismo formato que en cargar_saldos_iniciales ] }
  Devuelve { agregadas, valor, patrimonio }.
*/
create or replace function public.agregar_cartera_inicial(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ap public.apertura%rowtype;
  v_motivo text := nullif(trim(coalesce(p ->> 'motivo', '')), '');
  x jsonb; v_id uuid; v_cli uuid; v_prestamo boolean;
  v_total numeric := 0; v_n int := 0;
begin
  if not app.es_admin() then
    raise exception 'Solo el administrador puede agregar cartera inicial' using errcode = '42501';
  end if;
  select * into v_ap from public.apertura for update;
  if v_ap.fecha is null then raise exception 'Los saldos iniciales aún no se han cargado'; end if;
  if v_motivo is null then raise exception 'Escribe el motivo'; end if;
  if jsonb_array_length(coalesce(p -> 'cartera', '[]')) = 0 then raise exception 'Agrega al menos una deuda'; end if;

  for x in select * from jsonb_array_elements(p -> 'cartera') loop
    if coalesce(trim(x ->> 'cliente_nombre'), '') = '' then raise exception 'Escribe el nombre del cliente'; end if;
    if coalesce((x ->> 'valor')::numeric, 0) <= 0 then raise exception 'El valor que debe % debe ser mayor a cero', x ->> 'cliente_nombre'; end if;
    if coalesce(nullif(x ->> 'concepto', ''), 'mercancia') not in ('mercancia', 'prestamo') then
      raise exception 'El concepto de % debe ser mercancía o préstamo', x ->> 'cliente_nombre';
    end if;
    v_prestamo := (x ->> 'concepto') = 'prestamo';
    v_cli := app.cliente_por_nombre(nullif(x ->> 'cliente_id', '')::uuid, x ->> 'cliente_nombre', x ->> 'telefono');

    insert into public.cuentas_cobrar (tipo, inicial, cliente_id, cliente_nombre, telefono, fecha_creacion, fecha_vencimiento, valor_total, concepto)
    select case when v_prestamo then 'prestamo' else 'manual' end::public.tipo_cuenta, true, c.id, c.nombre, c.telefono, v_ap.fecha,
           coalesce((x ->> 'fecha_vencimiento')::date, v_ap.fecha + 30), (x ->> 'valor')::numeric,
           case when v_prestamo then 'Saldo inicial · préstamo' else 'Saldo inicial · mercancía' end
      from public.clientes c where c.id = v_cli
    returning id into v_id;

    insert into public.gestiones_cobro (cuenta_id, fecha, tipo, nota)
    values (v_id, current_date, 'Registro',
            (case when v_prestamo then 'Saldo inicial de préstamo' else 'Saldo inicial de cartera (mercancía)' end)
            || ' agregado después de la apertura por '
            || coalesce((select nombre from public.perfiles where id = auth.uid()), 'el administrador') || ' · ' || v_motivo);

    -- Plan de cuotas: las cuotas deben sumar el saldo y vencer desde la fecha de apertura
    if jsonb_typeof(x -> 'plan') = 'object' and jsonb_array_length(coalesce(x -> 'plan' -> 'cuotas', '[]')) > 0 then
      if (select coalesce(sum((q ->> 'valor')::numeric), 0) from jsonb_array_elements(x -> 'plan' -> 'cuotas') q) <> (x ->> 'valor')::numeric then
        raise exception 'Las cuotas de % no suman su saldo', x ->> 'cliente_nombre';
      end if;
      if exists (select 1 from jsonb_array_elements(x -> 'plan' -> 'cuotas') q
                  where coalesce((q ->> 'valor')::numeric, 0) <= 0 or (q ->> 'fecha_vencimiento')::date < v_ap.fecha) then
        raise exception 'Revisa las cuotas de %: cada una debe tener valor y vencer desde la fecha de apertura', x ->> 'cliente_nombre';
      end if;
      perform app.crear_plan(v_id, (x -> 'plan' ->> 'frecuencia')::public.frecuencia_pago, x -> 'plan' -> 'cuotas');
    end if;

    v_total := v_total + (x ->> 'valor')::numeric;
    v_n := v_n + 1;
  end loop;

  update public.apertura set patrimonio = patrimonio + v_total where fecha = v_ap.fecha;
  return jsonb_build_object('agregadas', v_n, 'valor', v_total, 'patrimonio', v_ap.patrimonio + v_total);
end $$;

revoke all on function public.agregar_cartera_inicial(jsonb) from public, anon;
grant execute on function public.agregar_cartera_inicial(jsonb) to authenticated;
